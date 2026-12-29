'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import { modelFrameId } from '@/utils/models/protocol';
import { speedAndDirection, fieldFloor, getModelField, heightContourFieldForModel, isVectorField, isPackedTypeField, describePtypeRate, PTYPE_CODES, type ModelFieldDef, getDataset, type EnsembleProduct, type ModelId, memberLabel } from '@edgewarn/web-utils/models';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { getModelPipeline, isModelPipelineSupported } from '../layers/models/modelPipelineSingleton';
import { modelLoadingStatus } from '../layers/models/modelLoadingStatus';
import type { ModelFrameRef } from '../layers/models/ModelTilePipeline';
import { modelDisplayUnits, modelDisplayValue, resolveModelColormap } from '../layers/models/modelColormap';
import { mapValueToRgba } from '@edgewarn/web-utils/colormap';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from './layerOrder';
import { subscribeStyleRecovery } from './styleRecovery';
import { ModelMapLibreLayer, type ModelLayerStatus } from './ModelMapLibreLayer';
import { useModelBarbs } from './useModelBarbs';
import { useModelContours, type ContourLook } from './useModelContours';
import { supportsRelief } from '../layers/models/modelRelief';

/** A value under the cursor, for the map tooltip. */
export interface ModelSample {
    kind: 'scalar' | 'vector';
    productName: string;
    value: number;
    units: string;
    color: string | null;
    directionDegrees?: number;
    /** Shown instead of the number, for categories (precipitation type). */
    text?: string;
}

const PTYPE_NAMES: Record<number, string> = {
    [PTYPE_CODES.rain]: 'Rain', [PTYPE_CODES.snow]: 'Snow', [PTYPE_CODES.sleet]: 'Sleet', [PTYPE_CODES.freezingRain]: 'Freezing rain',
};

/**
 * The frame that draws a dataset's isobars at a run and step: the pressure field, borrowed from another
 * dataset at the nearest `roundMinutes` when this one has none of its own (HRRR's 15-minute product).
 * Null when the dataset has no isobars.
 */
export function isobarFrameRef(model: ModelId, product: EnsembleProduct, initMs: number, minutes: number, member?: number): ModelFrameRef | null {
    const isobars = getDataset(model).isobars;
    const mslp = getModelField(isobars?.fieldId);
    if (!isobars || !mslp) return null;
    if (isobars.borrowFrom) {
        const { dataset: lender, roundMinutes } = isobars.borrowFrom;
        return { model: lender, product, fieldId: mslp.id, initMs, minutes: Math.round(minutes / roundMinutes) * roundMinutes };
    }
    return mslp.models.includes(model) ? { model, product, fieldId: mslp.id, initMs, minutes, ...(member !== undefined ? { member } : {}) } : null;
}

interface Props {
    map: MapLibreMap | null;
    model: ModelId;
    fieldId: string | null;
    /** The frame to draw, or null while there is none (not published, no run yet). */
    frame: ModelFrameRef | null;
    /** Frames to load ahead (every frame while preloading for playback). */
    preloadFrames: readonly ModelFrameRef[];
    /** The isobar overlay's frame and look-ahead, or null while isobars are off. */
    isobars: { frame: ModelFrameRef | null; preload: readonly ModelFrameRef[] } | null;
    opacity: number;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    showBarbs: boolean;
    isPlaying: boolean;
    /** Preloaded frames load at the level on screen (a page that preloads while paused), not the coarser playback level. */
    backgroundPreload?: boolean;
    strictFrames?: boolean;
    retainPreviousFrame?: boolean;
    /** The camera never moves and each frame is drawn once (an export): only the tiles in view load, and frames already drawn are forgotten. Read when the layer is made. */
    fixedView?: boolean;
    /** The MapLibre layer id, for a second field drawn on the same map. */
    layerId?: string;
    /** Draw as filled contours this many display units wide; null or absent draws a smooth fill. */
    bands?: number | null;
    /** Add the field's automatic height contours (off for a field drawn over another). */
    autoHeightContours?: boolean;
    /** Weight and labels of the isobars and height contours. */
    contourLook?: ContourLook;
    /** Screen spacing between wind barbs, CSS pixels. */
    barbSpacingPx?: number;
    /** Draw the field as a 3D surface with this height scale; null or absent draws it flat. */
    relief?: number | null;
}

/**
 * Draws one model field frame on a map: owns the WebGL layer, its status, which frames are drawable,
 * barbs, isobars and the cursor sample. Callers decide which frame that is, so the interactive map
 * (a wall-clock timeline) and the `/models` page (lead time) share everything below that choice.
 */
export function useModelFieldLayer({
    map, model, fieldId, frame, preloadFrames, isobars, opacity, colormaps, tempUnit, windSpeedUnit, showBarbs, isPlaying, backgroundPreload = false, strictFrames = false, retainPreviousFrame = false, fixedView = false,
    layerId, bands = null, autoHeightContours = true, contourLook, barbSpacingPx, relief = null,
}: Props) {
    const dataset = getDataset(model);
    const field = useMemo(() => getModelField(fieldId), [fieldId]);
    const layerRef = useRef<ModelMapLibreLayer | null>(null);
    const [status, setStatus] = useState<ModelLayerStatus>({ phase: 'idle', message: null, done: 0, total: 0 });
    const [shownColormap, setShownColormap] = useState<Colormap | null>(null);
    const [shownFrame, setShownFrame] = useState<string | null>(null);
    /** Bumped when the shown frame's CPU copies land, so wind barbs sampled before them draw again. */
    const [readoutVersion, setReadoutVersion] = useState(0);
    const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
    const [drawable, setDrawable] = useState<ReadonlySet<string>>(() => new Set());
    const units = useMemo(() => ({ tempUnit, windSpeedUnit }), [tempUnit, windSpeedUnit]);
    const product = frame?.product ?? 'mean';
    const member = frame?.member;
    const thresholdOp = frame?.threshold?.op;
    const thresholdValue = frame?.threshold?.value;
    const colormap = useMemo(() => {
        if (!field) return null;
        const resolved = resolveModelColormap(field, colormaps, units, product);
        const name = product === 'member' && member !== undefined ? `${field.label} · ${memberLabel(member)}`
            : product === 'exceed' && thresholdOp && thresholdValue !== undefined ? `Chance ${thresholdOp === '>' ? 'above' : 'below'} ${Number(modelDisplayValue(field, units)(thresholdValue).toPrecision(3))} ${modelDisplayUnits(field, units)}`
                : resolved.display.name;
        return { ...resolved, display: { ...resolved.display, name } };
    }, [field, colormaps, units, product, member, thresholdOp, thresholdValue]);

    const isobarsDrawn = useModelContours({ kind: 'pressure', map, enabled: isobars !== null, frame: isobars?.frame ?? null, preloadFrames: isobars?.preload ?? [], strictFrames: strictFrames && !retainPreviousFrame, look: contourLook, once: fixedView });
    // Fields with automatic GPH contours share the height overlay, independent of MSLP.
    const heightField = autoHeightContours ? heightContourFieldForModel(fieldId, model, product) : null;
    const heightFrame = frame && heightField ? { ...frame, fieldId: heightField.id } : null;
    const heightPreload = !heightField ? [] : preloadFrames.flatMap((f) => {
        const height = heightContourFieldForModel(f.fieldId, f.model, f.product);
        return height ? [{ ...f, fieldId: height.id }] : [];
    });
    const heightsDrawn = useModelContours({ kind: 'height', map, enabled: heightField !== null, frame: heightFrame, preloadFrames: heightPreload, strictFrames: strictFrames && !retainPreviousFrame, look: contourLook, once: fixedView });
    const frameKey = frame ? modelFrameId(frame) : null;

    // A computed ensemble product reads many members: how far along it is, and how many it found once done.
    const [inputProgress, setInputProgress] = useState<{ frame: string; message: string } | null>(null);
    const loadingMessage = inputProgress?.frame === frameKey ? inputProgress.message : null;
    const [members, setMembers] = useState<{ done: number; total: number } | null>(null);
    const [membersUsed, setMembersUsed] = useState<{ used: number; expected: number } | null>(null);
    useEffect(() => {
        setMembers(null);
        setInputProgress(null);
        setMembersUsed(null);
        if (!frameKey || !isModelPipelineSupported()) return;
        const pipeline = getModelPipeline();
        const known = pipeline.frameInfo(frameKey)?.ensemble;
        if (known) setMembersUsed({ used: known.membersUsed, expected: known.membersExpected });
        const stopLoading = pipeline.onLoading((id, message) => { if (id === frameKey) setInputProgress({ frame: id, message }); });
        const stopProgress = pipeline.onProgress((id, done, total) => { if (id === frameKey) setMembers(done >= total ? null : { done, total }); });
        const stopInfo = pipeline.onFrameInfo((id, info) => {
            if (id !== frameKey) return;
            setMembers(null);
            if (info.ensemble) setMembersUsed({ used: info.ensemble.membersUsed, expected: info.ensemble.membersExpected });
        });
        return () => { stopLoading(); stopProgress(); stopInfo(); };
    }, [frameKey]);

    // Create the layer once per map and field family; it lives while a field is on.
    useEffect(() => {
        if (!map || !field || !colormap || !isModelPipelineSupported()) return;
        if (!layerRef.current) {
            layerRef.current = new ModelMapLibreLayer({
                ...(layerId ? { id: layerId } : {}),
                pipeline: getModelPipeline(),
                model,
                field,
                colormap,
                opacity,
                strictFrames,
                retainPreviousFrame,
                fixedView,
                onStatus: setStatus,
                onFrameFailed: (id) => setFailed(prev => prev.has(id) ? prev : new Set(prev).add(id)),
                onFrameInvalidated: (id) => setDrawable(prev => {
                    if (!prev.has(id)) return prev;
                    const next = new Set(prev); next.delete(id); return next;
                }),
                onFrameShown: (id) => {
                    setShownFrame(id);
                    setShownColormap(id ? layerRef.current?.displayColormap ?? null : null);
                },
                onReadoutData: () => setReadoutVersion((v) => v + 1),
                onFrameDrawable: (id) => setDrawable((prev) => (prev.has(id) ? prev : new Set(prev).add(id))),
            });
        }
        const layer = layerRef.current;
        // Added as soon as the style itself is parsed (`style.load`), not when `isStyleLoaded()` turns true: that waits
        // for every basemap tile, glyph and sprite, and the field's own decode would queue behind the whole basemap.
        const add = () => {
            if (map.getLayer(layer.id)) return;
            try {
                map.addLayer(layer, getBeforeId(map, LAYER_SLOT.rasterModel));
                trackLayer(map, layer.id, LAYER_SLOT.rasterModel);
            } catch {
                // The style is not parsed yet or is mid-swap; `style.load` or style recovery adds it again.
            }
        };
        add();
        const stop = subscribeStyleRecovery(map, add);
        map.on('style.load', add);
        map.on('load', add);
        return () => {
            stop();
            map.off('style.load', add);
            map.off('load', add);
        };
    // Field and colormap changes are pushed through setters below; the layer itself is per map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, field !== null, colormap !== null]);

    // Remove when the model is switched off or the map goes away.
    useEffect(() => {
        if (field) return;
        const layer = layerRef.current;
        if (!layer) return;
        try { if (map?.getLayer(layer.id)) map.removeLayer(layer.id); } catch { /* map torn down */ }
        unregisterLayerSlot(map, layer.id);
        layer.dispose();
        layerRef.current = null;
        setShownFrame(null);
        setShownColormap(null);
        setDrawable(new Set());
        setStatus({ phase: 'idle', message: null, done: 0, total: 0 });
    }, [field, map]);

    useEffect(() => () => {
        const layer = layerRef.current;
        if (!layer) return;
        try { if (map?.getLayer(layer.id)) map.removeLayer(layer.id); } catch { /* map torn down */ }
        unregisterLayerSlot(map, layer.id);
        layer.dispose();
        layerRef.current = null;
        setShownFrame(null);
        setShownColormap(null);
        setDrawable(new Set());
        setFailed(new Set());
    }, [map]);

    useEffect(() => {
        if (!field || !colormap) return;
        const layer = layerRef.current;
        if (!layer) return;
        const before = layer.shownFrame;
        layer.setField(field, colormap);
        setShownColormap(layer.displayColormap);
        if (before && !before.startsWith(`${model}|${field.id}|`)) setDrawable(new Set());
    }, [field, colormap, model]);

    useEffect(() => { layerRef.current?.setOpacity(opacity); }, [opacity]);
    // The setters below also re-run when the layer is rebuilt (map, field or colormap), so a new layer gets the current state.
    useEffect(() => { layerRef.current?.setBands(bands); }, [bands, map, field !== null, colormap !== null]); // eslint-disable-line react-hooks/exhaustive-deps -- see above.
    useEffect(() => { layerRef.current?.setRelief(relief); }, [relief, map, field !== null, colormap !== null]); // eslint-disable-line react-hooks/exhaustive-deps -- see above.
    useEffect(() => { layerRef.current?.setPlaying(isPlaying); }, [isPlaying]);
    useEffect(() => { layerRef.current?.setFrame(frame); }, [frameKey, map, field, colormap]); // eslint-disable-line react-hooks/exhaustive-deps -- `frame` is identified by `frameKey`.

    // The frame id names the model, field and product too, so a field switch re-sends the preload to the new field.
    const preloadKey = preloadFrames.map(modelFrameId).join(',');
    useEffect(() => { layerRef.current?.setPreload([...preloadFrames], backgroundPreload); }, [preloadKey, backgroundPreload, map, field, colormap]); // eslint-disable-line react-hooks/exhaustive-deps -- the frames are identified by `preloadKey`.

    const getValueAt = useCallback((latlng: { lat: number; lng: number }): ModelSample | null => {
        const layer = layerRef.current;
        if (!layer || !field || !colormap) return null;
        if (strictFrames && layer.shownFrame !== frameKey) return null;
        const raw = layer.sample(latlng.lng, latlng.lat);
        if (!raw) return null;
        // The sampler already returns nothing outside the grid and at masked (NaN) values. A value under the field's floor is its no-data fill (such as negative dBZ), so it is hidden too.
        const vector = isVectorField(field, model);
        const stored = vector ? Math.hypot(raw[0], raw[1]) : raw[0];
        if (stored < (colormap.floor ?? fieldFloor(field))) return null;
        return toSample(field, vector, raw, colormap.stored, colormap.display.name, units, dataset.shortLabel, colormap.product);
    }, [dataset.shortLabel, field, colormap, model, units, strictFrames, frameKey]);

    const barbsOn = showBarbs && field !== null && isVectorField(field, model) && (!strictFrames || retainPreviousFrame || shownFrame === frameKey);
    const barbsFrame = useModelBarbs({ map, layerRef, enabled: barbsOn, shownFrame, readoutVersion, spacingPx: barbSpacingPx, ...(fixedView ? { settleMs: 0 } : {}), ...(layerId ? { id: `${layerId}-barbs` } : {}) });
    // Barbs are drawn from the shown frame's readout data a moment after the frame is shown; an export waits for them.
    const barbsDrawn = !barbsOn || (shownFrame !== null && barbsFrame === shownFrame);

    // Whether this field stands as heights in the 3D view (else it draws flat on the tilted map), so the height slider shows only for it.
    const reliefSupported = supportsRelief(field, colormap?.stored ?? null);

    return { field, reliefSupported, status: modelLoadingStatus(status, loadingMessage), loadingMessage, members, membersUsed, failed, displayColormap: retainPreviousFrame && shownFrame ? shownColormap : colormap?.display ?? null, shownFrame, drawable, barbsDrawn, contoursDrawn: isobarsDrawn && heightsDrawn, getValueAt };
}

function toSample(
    field: ModelFieldDef, vector: boolean, raw: number[], stored: Colormap, displayName: string,
    units: { tempUnit: 'C' | 'F'; windSpeedUnit: WindSpeedUnit }, label: string, product: EnsembleProduct = 'mean',
): ModelSample | null {
    const toDisplay = modelDisplayValue(field, units, product);
    const unit = modelDisplayUnits(field, units, product);
    const rgb = (v: number) => {
        // Sample colors in stored units; normalized legend thresholds are separate from physical readouts.
        const [r, g, b, a] = mapValueToRgba(v, stored, stored.range);
        return a > 0 ? `rgb(${r}, ${g}, ${b})` : null;
    };
    if (vector) {
        const { speed, direction } = speedAndDirection(raw[0], raw[1]);
        const value = toDisplay(speed);
        return { kind: 'vector', productName: `${label} ${field.label}`, value, units: unit, color: rgb(speed), directionDegrees: direction };
    }
    if (field.kind === 'categorical') {
        const code = Math.round(raw[0]);
        if (!PTYPE_NAMES[code]) return null;
        return { kind: 'scalar', productName: `${label} ${field.label}`, value: code, units: '', color: rgb(code), text: PTYPE_NAMES[code] };
    }
    if (isPackedTypeField(field)) {
        const packed = describePtypeRate(raw[0]);
        if (!packed) return null;
        const text = `${packed.type} ${packed.rate.toFixed(1)} ${unit}`;
        return { kind: 'scalar', productName: `${label} ${field.label}`, value: packed.rate, units: unit, color: rgb(raw[0]), text };
    }
    const value = toDisplay(raw[0]);
    return { kind: 'scalar', productName: `${label} ${displayName}`, value, units: unit, color: rgb(raw[0]) };
}
