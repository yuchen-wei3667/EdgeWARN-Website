'use client';

import { MODEL_CONTOUR_STYLE as STYLE, type ContourWeight } from '@/config/modelContourStyle';
import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import { useEffect, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { ISOBAR_CACHE_FRAMES, ISOBAR_LEVEL } from '@/config/models';
import { modelFrameId, type ModelContourSet } from '@/utils/models/protocol';
import { getModelPipeline } from '../layers/models/modelPipelineSingleton';
import { lookAheadPriority, MODEL_PRIORITY, type ModelFrameRef, type ModelSubscription } from '../layers/models/ModelTilePipeline';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from './layerOrder';
import { subscribeStyleRecovery } from './styleRecovery';

// Basemap fonts: the style's own stack, since the default one is not hosted.
const FONT_REGULAR = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];

type Data = { lines: GeoJSON.FeatureCollection<GeoJSON.LineString>; centers: GeoJSON.FeatureCollection<GeoJSON.Point> };
const EMPTY: Data = { lines: { type: 'FeatureCollection', features: [] }, centers: { type: 'FeatureCollection', features: [] } };

const contourId = (frameId: string, interval?: number) => `${frameId}${interval !== undefined ? `~${interval}` : ''}`;

/** Finished sets by `contourId`, newest last, so looping and scrubbing never contour twice. */
const cache = new ExpiringMap<string, Data>();
function remember(id: string, data: Data): void {
    cache.delete(id);
    cache.set(id, data);
    while (cache.size > ISOBAR_CACHE_FRAMES) cache.delete(cache.keys().next().value as string);
}

/** Line width by zoom and by major/minor. MapLibre only allows ['zoom'] as the input of a top-level interpolate, so the major test goes inside each stop. */
const lineWidth = (scale: number, extra = 0) => ['interpolate', ['linear'], ['zoom'],
    STYLE.zoomNear, ['case', ['get', 'major'], STYLE.majorWidth[0] * scale + extra, STYLE.minorWidth[0] * scale + extra],
    STYLE.zoomFar, ['case', ['get', 'major'], STYLE.majorWidth[1] * scale + extra, STYLE.minorWidth[1] * scale + extra],
] as never;

/**
 * Contour a scalar frame at the shared coarse level and return the GeoJSON. The worker contours the level it
 * decoded, so no tile of it comes to this thread. Null when the frame is missing or not published.
 */
async function loadContours(frame: ModelFrameRef, priority: number, subs: Set<ModelSubscription>, interval?: number): Promise<Data | null> {
    const id = contourId(modelFrameId(frame), interval);
    const hit = cache.get(id);
    if (hit) { remember(id, hit); return hit; }
    let set: ModelContourSet | null = null;
    const sub = getModelPipeline().request({ frame, tiles: [], priority, contourLevel: ISOBAR_LEVEL, ...(interval !== undefined ? { contourInterval: interval } : {}) }, { onContours: (result) => { set = result; } });
    subs.add(sub);
    await sub.settled;
    subs.delete(sub);
    // Another request for this hour may have contoured it while this one waited.
    const built = cache.get(id);
    if (built) { remember(id, built); return built; }
    const result = set as ModelContourSet | null;
    if (!result) return null;
    const data: Data = {
        lines: {
            type: 'FeatureCollection',
            features: result.lines.map((l) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.coordinates }, properties: { value: l.value, major: l.major } })),
        },
        centers: {
            type: 'FeatureCollection',
            features: result.centers.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lng, c.lat] }, properties: { kind: c.kind, hpa: c.hpa } })),
        },
    };
    remember(id, data);
    return data;
}

/** How contours are drawn; the map's own look when absent. */
export interface ContourLook { weight: ContourWeight; labels: boolean }
const DEFAULT_LOOK: ContourLook = { weight: 'normal', labels: true };

interface Props {
    /** Isobars with Highs and Lows, the automatic height contours, or a field drawn as contour lines (`interval` apart). */
    kind: 'pressure' | 'height' | 'field';
    /** The map source id, when more than one set of this kind can be on the map. */
    sourceId?: string;
    /** Spacing of the lines in display units; the field's own when absent. */
    interval?: number;
    /** Line and label colour; the contour style's when absent. */
    color?: string;
    /** Text after each label's value. */
    unit?: string;
    map: MapLibreMap | null;
    enabled: boolean;
    /** Scalar frame matching the hour on screen, or null when none is published. */
    frame: ModelFrameRef | null;
    /** Frames for the rest of the timeline, loaded while playback is being prepared. */
    preloadFrames: readonly ModelFrameRef[];
    strictFrames?: boolean;
    look?: ContourLook;
    /** Each hour is drawn once and never again (an export), so its contours are forgotten when the next hour comes. */
    once?: boolean;
}

/**
 * Cached labeled scalar contours, with pressure centers for MSLP. Shared by both map surfaces. Returns whether the lines of
 * `frame` are on screen, or there are none to draw; an export waits for them.
 */
export function useModelContours({ kind, sourceId, interval, color = STYLE.line, unit, map, enabled, frame, preloadFrames, strictFrames = false, look = DEFAULT_LOOK, once = false }: Props): boolean {
    const scale = STYLE.weights[look.weight];
    const labels = look.labels ? 'visible' : 'none';
    const LINE_SOURCE = sourceId ?? (kind === 'pressure' ? 'model-isobars' : kind === 'height' ? 'model-height-contours' : 'model-field-contours');
    const suffix = unit ?? (kind === 'height' ? ' dam' : '');
    const CENTER_SOURCE = `${LINE_SOURCE}-centers`;
    const CASING_LAYER = `${LINE_SOURCE}-casing`;
    const LINE_LAYER = `${LINE_SOURCE}-line`;
    const LABEL_LAYER = `${LINE_SOURCE}-labels`;
    const CENTER_LAYER = `${LINE_SOURCE}-centers-labels`;
    const ALL_LAYERS = [CASING_LAYER, LINE_LAYER, LABEL_LAYER, CENTER_LAYER];
    const dataRef = useRef<Data>(EMPTY);
    /** The hour `dataRef` holds; null while it is empty. */
    const dataFrameRef = useRef<string | null>(null);
    const [drawnFrame, setDrawnFrame] = useState<string | null>(null);
    const applyRef = useRef<((data: Data, id?: string | null) => void) | null>(null);
    /** Requests in flight. A step change must not cancel them: stepping or playing faster than an hour loads would otherwise never let one finish. */
    const subsRef = useRef(new Set<ModelSubscription>());
    /** The hour that should be on screen, so a load that finishes late draws only if it is still the one wanted. */
    const wantedRef = useRef<string | null>(null);

    useEffect(() => {
        if (!map || !enabled) return;
        const ensure = () => {
            if (!map.isStyleLoaded()) return false;
            if (!map.getSource(LINE_SOURCE)) map.addSource(LINE_SOURCE, { type: 'geojson', data: EMPTY.lines });
            if (!map.getSource(CENTER_SOURCE)) map.addSource(CENTER_SOURCE, { type: 'geojson', data: EMPTY.centers });
            const below = () => getBeforeId(map, LAYER_SLOT.isobars);
            const above = () => getBeforeId(map, LAYER_SLOT.labels);
            if (!map.getLayer(CASING_LAYER)) {
                map.addLayer({
                    id: CASING_LAYER, type: 'line', source: LINE_SOURCE,
                    layout: { 'line-join': 'round', 'line-cap': 'round' },
                    paint: {
                        'line-color': STYLE.casing,
                        'line-width': lineWidth(scale, STYLE.casingExtra),
                    },
                }, below());
                trackLayer(map, CASING_LAYER, LAYER_SLOT.isobars);
            }
            if (!map.getLayer(LINE_LAYER)) {
                map.addLayer({
                    id: LINE_LAYER, type: 'line', source: LINE_SOURCE,
                    layout: { 'line-join': 'round', 'line-cap': 'round' },
                    paint: {
                        'line-color': color,
                        'line-opacity': STYLE.lineOpacity,
                        'line-width': lineWidth(scale),
                    },
                }, below());
                trackLayer(map, LINE_LAYER, LAYER_SLOT.isobars);
            }
            if (!map.getLayer(LABEL_LAYER)) {
                map.addLayer({
                    id: LABEL_LAYER, type: 'symbol', source: LINE_SOURCE,
                    layout: {
                        visibility: labels,
                        'symbol-placement': 'line',
                        'symbol-spacing': STYLE.labelSpacing,
                        'text-field': ['concat', ['number-format', ['get', 'value'], { 'max-fraction-digits': 2 }], suffix] as never,
                        'text-font': FONT_REGULAR,
                        'text-size': STYLE.labelSize,
                        'text-keep-upright': true,
                    },
                    paint: { 'text-color': color, 'text-halo-color': STYLE.labelHalo, 'text-halo-width': STYLE.labelHaloWidth },
                }, above());
                trackLayer(map, LABEL_LAYER, LAYER_SLOT.labels);
            }
            if (!map.getLayer(CENTER_LAYER)) {
                map.addLayer({
                    id: CENTER_LAYER, type: 'symbol', source: CENTER_SOURCE,
                    layout: {
                        'text-field': ['format',
                            ['get', 'kind'], { 'font-scale': 1, 'text-font': ['literal', FONT_BOLD] },
                            '\n', {},
                            ['to-string', ['get', 'hpa']], { 'font-scale': STYLE.pressureScale, 'text-font': ['literal', FONT_REGULAR] },
                        ] as never,
                        'text-font': FONT_BOLD,
                        'text-size': STYLE.centerSize,
                        'text-line-height': 1,
                        'text-allow-overlap': true,
                        'text-ignore-placement': true,
                    },
                    paint: {
                        'text-color': ['match', ['get', 'kind'], 'H', STYLE.high, STYLE.low] as never,
                        'text-halo-color': STYLE.centerHalo,
                        'text-halo-width': STYLE.centerHaloWidth,
                    },
                }, above());
                trackLayer(map, CENTER_LAYER, LAYER_SLOT.labels);
            }
            return true;
        };
        const built = () => {
            try { return ALL_LAYERS.every((id) => map.getLayer(id)) && !!map.getSource(LINE_SOURCE) && !!map.getSource(CENTER_SOURCE); } catch { return false; }
        };
        let retrying = false;
        const apply = (data: Data, id: string | null = null) => {
            dataRef.current = data;
            dataFrameRef.current = id;
            // `isStyleLoaded()` is false whenever any source is loading, which is the case as a model hour is drawn. Once the layers
            // exist new data goes straight in; before that it waits for the map to settle instead of being dropped.
            if (!built() && !ensure()) {
                if (!retrying) {
                    retrying = true;
                    map.once('idle', () => { retrying = false; if (applyRef.current === apply) apply(dataRef.current, dataFrameRef.current); });
                }
                return;
            }
            (map.getSource(LINE_SOURCE) as GeoJSONSource | undefined)?.setData(data.lines);
            (map.getSource(CENTER_SOURCE) as GeoJSONSource | undefined)?.setData(data.centers);
            // The sources load the data in a worker, so the lines are on screen at the next idle, not at setData.
            if (id) map.once('idle', () => setDrawnFrame(id));
        };
        applyRef.current = apply;
        apply(dataRef.current, dataFrameRef.current);
        const stop = subscribeStyleRecovery(map, () => apply(dataRef.current, dataFrameRef.current));
        const subs = subsRef.current;
        return () => {
            stop();
            applyRef.current = null;
            subs.forEach((s) => s.cancel());
            subs.clear();
            try {
                for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
                for (const id of [LINE_SOURCE, CENTER_SOURCE]) if (map.getSource(id)) map.removeSource(id);
            } catch {
                // Map torn down.
            }
            for (const id of ALL_LAYERS) unregisterLayerSlot(map, id);
            dataRef.current = EMPTY;
            dataFrameRef.current = null;
        };
    // Layer ids follow the source id; colour, unit, weight and labels restyle in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, enabled, LINE_SOURCE]);

    useEffect(() => {
        if (!map || !enabled) return;
        try {
            if (map.getLayer(CASING_LAYER)) map.setPaintProperty(CASING_LAYER, 'line-width', lineWidth(scale, STYLE.casingExtra));
            if (map.getLayer(LINE_LAYER)) {
                map.setPaintProperty(LINE_LAYER, 'line-color', color);
                map.setPaintProperty(LINE_LAYER, 'line-width', lineWidth(scale));
            }
            if (map.getLayer(LABEL_LAYER)) {
                map.setLayoutProperty(LABEL_LAYER, 'visibility', labels);
                map.setPaintProperty(LABEL_LAYER, 'text-color', color);
                map.setLayoutProperty(LABEL_LAYER, 'text-field', ['concat', ['number-format', ['get', 'value'], { 'max-fraction-digits': 2 }], suffix] as never);
            }
        } catch {
            // Map torn down.
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layer ids follow the source id, whose change rebuilds the layers above.
    }, [map, enabled, color, suffix, scale, labels]);

    // A field/product switch must never retain contours from a different quantity.
    const scopeKey = frame ? `${frame.model}|${frame.fieldId}|${frame.product}|${frame.member ?? ''}|${interval ?? ''}` : null;
    useEffect(() => { applyRef.current?.(EMPTY); }, [scopeKey]);

    // The hour on screen.
    const frameKey = frame ? modelFrameId(frame) : null;
    useEffect(() => {
        wantedRef.current = frameKey;
        if (strictFrames) applyRef.current?.(EMPTY);
        if (!enabled || !frame || !map) return;
        void loadContours(frame, MODEL_PRIORITY.coarse, subsRef.current, interval).then((data) => {
            if (wantedRef.current !== frameKey) return;
            if (data) applyRef.current?.(data, frameKey);
            // An hour without contours has nothing to wait for.
            else setDrawnFrame(frameKey);
        }).catch(() => { setDrawnFrame(frameKey); /* the hour stays as it was; the next change tries again */ });
        return () => {
            wantedRef.current = null;
            if (once) cache.delete(contourId(modelFrameId(frame), interval));
        };
    // `frame` is identified by its key; a new map starts empty and needs the hour drawn again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, enabled, frameKey, strictFrames, interval, once]);

    // The rest of the timeline, for playback.
    const preloadKey = preloadFrames.map((f) => modelFrameId(f)).join(',');
    useEffect(() => {
        if (!enabled || !map || preloadFrames.length === 0) return;
        preloadFrames.forEach((f, index) => {
            void loadContours(f, lookAheadPriority(index, true), subsRef.current, interval).catch(() => { /* loaded again on demand */ });
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the frames are identified by `preloadKey`.
    }, [map, enabled, preloadKey, interval]);

    return !enabled || frameKey === null || drawnFrame === frameKey;
}
