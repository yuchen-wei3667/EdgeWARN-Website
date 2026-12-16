'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import type { AreaSamples, StatsArea } from '@edgewarn/web-utils/models';
import { MODEL_AREA_STYLE as STYLE } from '@/config/modelFieldToolStyle';
import { getModelField, type ModelFieldDef } from '@edgewarn/web-utils/models';
import { modelFrameId } from '@/utils/models/protocol';
import { getModelPipeline } from '../../Map/layers/models/modelPipelineSingleton';
import { MODEL_PRIORITY, type ModelFrameRef } from '../../Map/layers/models/ModelTilePipeline';
import { modelDisplayUnits, modelDisplayValue } from '../../Map/layers/models/modelColormap';
import type { ThresholdUnits } from '../ensemble/threshold';
import { ensureOverlayLayers, removeOverlay, setOverlayData, type OverlayLayerDef } from '../../Map/maplibre/geojsonOverlay';
import { LAYER_SLOT, unregisterLayerSlot } from '../../Map/maplibre/layerOrder';
import { subscribeStyleRecovery } from '../../Map/maplibre/styleRecovery';
import {
    addCorner, areaKey, boxDraft, closeDraft, draftFeatures, draftPolygon, EMPTY_DRAFT, removeCorner, summarizeSamples, viewBox, type AreaDraft,
} from './areaStats';

const SOURCE_ID = 'model-area';
const FILL_LAYER = 'model-area-fill';
const CASING_LAYER = 'model-area-casing';
const LINE_LAYER = 'model-area-line';
const DRAFT_LAYER = 'model-area-draft';
const CORNER_LAYER = 'model-area-corners';
const LAYERS = [FILL_LAYER, CASING_LAYER, LINE_LAYER, DRAFT_LAYER, CORNER_LAYER];
const IS_AREA = ['==', ['get', 'part'], 'area'];
const IS_EDGE = ['!=', ['get', 'part'], 'corner'];

const LAYER_DEFS: OverlayLayerDef[] = [
    { id: FILL_LAYER, kind: 'fill', slot: LAYER_SLOT.draw, filter: IS_AREA, paint: { 'fill-color': STYLE.fill } },
    { id: CASING_LAYER, kind: 'line', slot: LAYER_SLOT.draw, filter: IS_EDGE, layout: { 'line-join': 'round' }, paint: { 'line-color': STYLE.casing, 'line-width': STYLE.casingWidth } },
    { id: LINE_LAYER, kind: 'line', slot: LAYER_SLOT.draw, filter: IS_AREA, layout: { 'line-join': 'round' }, paint: { 'line-color': STYLE.line, 'line-width': STYLE.lineWidth } },
    {
        id: DRAFT_LAYER, kind: 'line', slot: LAYER_SLOT.draw, filter: ['==', ['get', 'part'], 'draft'], layout: { 'line-join': 'round' },
        paint: { 'line-color': STYLE.line, 'line-width': STYLE.lineWidth, 'line-dasharray': [...STYLE.draftDash] },
    },
    {
        id: CORNER_LAYER, kind: 'circle', slot: LAYER_SLOT.draw, filter: ['==', ['get', 'part'], 'corner'],
        paint: { 'circle-radius': STYLE.vertexRadius, 'circle-color': STYLE.vertexFill, 'circle-stroke-color': STYLE.line, 'circle-stroke-width': STYLE.lineWidth },
    },
];

/** What the panel shows while there is no answer. */
type AreaStatus = 'idle' | 'drawing' | 'loading' | 'ready' | 'error';

interface Options {
    /** The selected panel's map: the outline is drawn there. */
    map: MapLibreMap | null;
    /** The selected panel's frame: the field the statistics read. */
    frame: ModelFrameRef | null;
    units: ThresholdUnits;
    /** The product, for its display units (spread converts differences). */
    product: ModelFrameRef['product'];
}

/** Area statistics of the field on screen over a drawn outline or the visible map. */
export function useAreaStats({ map, frame, units, product }: Options) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState<AreaDraft>(EMPTY_DRAFT);
    const [drawing, setDrawing] = useState(false);
    const [area, setArea] = useState<StatsArea | null>(null);
    const [result, setResult] = useState<{ id: string; samples: AreaSamples } | { id: string; error: string } | null>(null);
    const [thresholdOf, setThresholdOf] = useState<{ field: string | null; value: number | null }>({ field: null, value: null });
    const pointerRef = useRef<[number, number] | null>(null);
    const draftRef = useRef(draft);
    useEffect(() => { draftRef.current = draft; }, [draft]);
    const applyRef = useRef<(() => void) | null>(null);

    const def: ModelFieldDef | null = frame ? getModelField(frame.fieldId) : null;
    const categorical = def?.kind === 'categorical';
    const fieldKey = frame ? `${frame.model}|${frame.fieldId}|${frame.product}` : null;
    // A new field has its own units: a threshold typed for the last one means nothing here.
    const threshold = thresholdOf.field === fieldKey ? thresholdOf.value : null;
    const setThreshold = useCallback((value: number | null) => setThresholdOf({ field: fieldKey, value }), [fieldKey]);

    const start = useCallback(() => {
        setOpen(true);
        setDraft(EMPTY_DRAFT);
        setArea(null);
        setDrawing(true);
    }, []);
    const fromView = useCallback(() => {
        if (!map) return;
        const bounds = map.getBounds();
        const box = viewBox({ west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() });
        setOpen(true);
        setDrawing(false);
        setDraft(boxDraft(box));
        setArea(box);
    }, [map]);
    const clear = useCallback(() => {
        setDrawing(false);
        setDraft(EMPTY_DRAFT);
        setArea(null);
    }, []);
    const close = useCallback(() => {
        clear();
        setOpen(false);
    }, [clear]);
    const finish = useCallback(() => {
        const closed = closeDraft(draftRef.current);
        if (!closed) return;
        setDraft(closed);
        setDrawing(false);
        setArea(draftPolygon(closed));
    }, []);

    // The outline on the map.
    useEffect(() => {
        if (!map || !open) return;
        const apply = () => {
            if (!ensureOverlayLayers(map, SOURCE_ID, LAYER_DEFS)) return;
            setOverlayData(map, SOURCE_ID, draftFeatures(draftRef.current, pointerRef.current));
        };
        applyRef.current = apply;
        apply();
        const stop = subscribeStyleRecovery(map, apply, { initial: true });
        return () => {
            stop();
            applyRef.current = null;
            removeOverlay(map, SOURCE_ID, LAYERS);
            for (const id of LAYERS) unregisterLayerSlot(map, id);
        };
    }, [map, open]);
    useEffect(() => { applyRef.current?.(); }, [draft]);

    // Drawing: a click adds a corner; a click on the first corner, a double-click or Enter closes; Backspace takes one back; Esc stops.
    useEffect(() => {
        if (!map || !drawing) return;
        const canvas = map.getCanvas();
        const cursor = canvas.style.cursor;
        canvas.style.cursor = 'crosshair';
        const zoomOnDouble = map.doubleClickZoom.isEnabled();
        map.doubleClickZoom.disable();
        const near = (event: MapMouseEvent, corner: [number, number] | undefined) => {
            if (!corner) return false;
            const at = map.project(corner);
            return Math.hypot(at.x - event.point.x, at.y - event.point.y) <= STYLE.closePx;
        };
        const click = (event: MapMouseEvent) => {
            const corners = draftRef.current.corners;
            if (corners.length >= 3 && near(event, corners[0])) { finish(); return; }
            // The second click of a double-click lands on the corner just placed.
            if (near(event, corners[corners.length - 1])) return;
            const { lng, lat } = event.lngLat.wrap();
            setDraft((current) => addCorner(current, [lng, lat]));
        };
        const move = (event: MapMouseEvent) => {
            const { lng, lat } = event.lngLat.wrap();
            pointerRef.current = [lng, lat];
            applyRef.current?.();
        };
        const double = (event: MapMouseEvent) => { event.preventDefault(); finish(); };
        const key = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
            if (event.key === 'Escape') { event.stopPropagation(); setDrawing(false); setDraft(EMPTY_DRAFT); }
            else if (event.key === 'Enter') finish();
            else if (event.key === 'Backspace') { event.preventDefault(); setDraft(removeCorner); }
        };
        map.on('click', click);
        map.on('mousemove', move);
        map.on('dblclick', double);
        window.addEventListener('keydown', key, true);
        return () => {
            map.off('click', click);
            map.off('mousemove', move);
            map.off('dblclick', double);
            window.removeEventListener('keydown', key, true);
            pointerRef.current = null;
            canvas.style.cursor = cursor;
            // Re-enabled after the double-click that closed the outline has been handled, so it does not zoom.
            if (zoomOnDouble) setTimeout(() => map.doubleClickZoom.enable(), 0);
        };
    }, [map, drawing, finish]);

    // The cells inside the area, read in the worker for the frame on screen.
    const id = frame && area && !categorical ? `${modelFrameId(frame)}|${areaKey(area)}` : null;
    useEffect(() => {
        if (!id || !frame || !area) return;
        const sub = getModelPipeline().request({ frame, tiles: [], priority: MODEL_PRIORITY.visible, task: { key: areaKey(area), run: { kind: 'area', area } } }, {
            onTask: (answer) => { if (answer.kind === 'area') setResult({ id, samples: answer.samples }); },
            onError: (_keys, message, missing) => setResult({ id, error: missing ? 'This step is not published for this field.' : message }),
        });
        return () => sub.cancel();
    // `frame` and `area` are identified by `id`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    const current = result && result.id === id ? result : null;
    const toDisplay = useMemo(() => (def ? modelDisplayValue(def, units, product) : null), [def, units, product]);
    const summary = useMemo(
        () => (current && 'samples' in current && toDisplay ? summarizeSamples(current.samples, toDisplay, threshold) : null),
        [current, toDisplay, threshold],
    );
    const status: AreaStatus = drawing ? 'drawing' : !area ? 'idle' : current && 'error' in current ? 'error' : summary ? 'ready' : 'loading';
    return {
        open, status, drawing, draft, area, summary, threshold, setThreshold, categorical, fieldKey,
        error: current && 'error' in current ? current.error : null,
        field: def, units: def ? modelDisplayUnits(def, units, product) : '',
        start, fromView, clear, close, finish,
    };
}
