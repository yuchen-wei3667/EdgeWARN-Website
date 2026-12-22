'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { MODEL_STREAMLINE_STYLE as STYLE } from '@/config/modelFieldToolStyle';
import { modelFrameId } from '@/utils/models/protocol';
import { getModelPipeline } from '../../Map/layers/models/modelPipelineSingleton';
import { MODEL_PRIORITY, type ModelFrameRef, type ModelSubscription } from '../../Map/layers/models/ModelTilePipeline';
import { ensureOverlayLayers, removeOverlay, setOverlayData, type OverlayLayerDef } from '../../Map/maplibre/geojsonOverlay';
import { LAYER_SLOT, unregisterLayerSlot } from '../../Map/maplibre/layerOrder';
import { subscribeStyleRecovery } from '../../Map/maplibre/styleRecovery';
import { arrowImage, streamlineCoverage, streamlineFeatures, streamlineView } from './streamlineView';

const ARROW_IMAGE = 'model-streamline-arrow';
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const width = (extra = 0) => ['interpolate', ['linear'], ['get', 'speed'], 0, STYLE.width[0] + extra, STYLE.fastMs, STYLE.width[1] + extra] as never;

/** The source and layers of one set of streamlines; each wind drawn on a panel has its own. */
function streamlineIds(slot: number) {
    const source = `model-streamlines-${slot}`;
    const casing = `${source}-casing`;
    const line = `${source}-line`;
    const arrows = `${source}-arrows`;
    const defs: OverlayLayerDef[] = [
        { id: casing, kind: 'line', slot: LAYER_SLOT.isobars, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': STYLE.casing, 'line-width': width(STYLE.casingExtra) } },
        { id: line, kind: 'line', slot: LAYER_SLOT.isobars, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': STYLE.line, 'line-opacity': STYLE.lineOpacity, 'line-width': width() } },
        {
            id: arrows, kind: 'symbol', slot: LAYER_SLOT.isobars,
            layout: {
                'symbol-placement': 'line', 'symbol-spacing': STYLE.arrowSpacingPx, 'icon-image': ARROW_IMAGE,
                'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map',
            },
            paint: {},
        },
    ];
    return { source, layers: [casing, line, arrows], defs };
}

interface Props {
    map: MapLibreMap | null;
    /** 0 for the panel's own field, 1 to 3 for the layers over it. */
    slot: number;
    enabled: boolean;
    /** The wind to trace (`streamlineFrame`), or null when the field is not one. */
    frame: ModelFrameRef | null;
    /** Distance between neighbouring lines, CSS pixels. */
    spacingPx: number;
}

/**
 * Streamlines of one wind field, traced in the models worker over the visible map and redrawn when the frame
 * changes or the map settles. The lines of the last view stay until the new ones arrive.
 */
export function useStreamlines({ map, slot, enabled, frame, spacingPx }: Props): void {
    const frameRef = useRef(frame);
    const scheduleRef = useRef<(() => void) | null>(null);
    const frameKey = frame ? modelFrameId(frame) : null;
    const scopeKey = frame ? `${frame.model}|${frame.fieldId}|${frame.product}|${frame.member ?? ''}` : null;

    useEffect(() => {
        if (!map || !enabled) return;
        const { source: SOURCE_ID, layers: LAYERS, defs: LAYER_DEFS } = streamlineIds(slot);
        let data: GeoJSON.FeatureCollection = EMPTY;
        let sub: ModelSubscription | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let drawnScope: string | null = null;
        let wanted = '';

        const ensure = () => {
            if (!map.hasImage(ARROW_IMAGE)) {
                const size = STYLE.arrowSizePx * STYLE.arrowPixelRatio;
                map.addImage(ARROW_IMAGE, arrowImage(size, STYLE.arrowFill, STYLE.arrowOutline), { pixelRatio: STYLE.arrowPixelRatio });
            }
            return ensureOverlayLayers(map, SOURCE_ID, LAYER_DEFS, data);
        };
        const draw = (next: GeoJSON.FeatureCollection) => {
            data = next;
            try { if (ensure()) setOverlayData(map, SOURCE_ID, data); } catch { /* style not ready; recovery draws it */ }
        };
        const trace = () => {
            const current = frameRef.current;
            const scope = current ? `${current.model}|${current.fieldId}|${current.product}|${current.member ?? ''}` : null;
            // Another wind or no wind: the old lines say nothing about the new field.
            if (scope !== drawnScope) { drawnScope = scope; draw(EMPTY); }
            const bounds = map.getBounds();
            const view = current ? streamlineView({ west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() }, map.getZoom(), streamlineCoverage(current.model), spacingPx) : null;
            const id = current && view ? `${modelFrameId(current)}|${view.key}` : '';
            if (id === wanted) return;
            wanted = id;
            sub?.cancel();
            sub = null;
            if (!current || !view) { draw(EMPTY); return; }
            let answered = false;
            const request = getModelPipeline().request(
                { frame: current, tiles: [], priority: MODEL_PRIORITY.coarse, task: { key: view.key, run: { kind: 'streamlines', bounds: view.bounds, separationKm: view.separationKm } } },
                { onTask: (result) => {
                    answered = true;
                    if (wanted === id && result.kind === 'streamlines') draw(streamlineFeatures(result.lines));
                } },
            );
            sub = request;
            // A failed or unpublished hour leaves the last lines, and the next settle of the map asks again.
            void request.settled.then(() => {
                if (sub === request) sub = null;
                if (!answered && wanted === id) wanted = '';
            });
        };
        const schedule = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(trace, STYLE.settleMs);
        };
        scheduleRef.current = schedule;
        draw(EMPTY);
        schedule();
        map.on('moveend', schedule);
        const stop = subscribeStyleRecovery(map, () => draw(data));
        return () => {
            if (timer) clearTimeout(timer);
            scheduleRef.current = null;
            map.off('moveend', schedule);
            stop();
            sub?.cancel();
            removeOverlay(map, SOURCE_ID, LAYERS);
            // The arrow image is shared by every set on the map, so it stays.
            for (const id of LAYERS) unregisterLayerSlot(map, id);
        };
    }, [map, enabled, slot, spacingPx]);

    useEffect(() => {
        frameRef.current = frame;
        // A new hour waits like a pan, so stepping quickly traces only the hour it stops on.
        scheduleRef.current?.();
    // `frame` is identified by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frameKey, scopeKey]);
}
