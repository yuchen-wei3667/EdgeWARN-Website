'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { speedAndDirection } from '@edgewarn/web-utils/models';
import { convertMetersPerSecond } from '@edgewarn/web-utils/met';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from './layerOrder';
import { subscribeStyleRecovery } from './styleRecovery';
import type { ModelMapLibreLayer } from './ModelMapLibreLayer';

/** Screen spacing between barbs, CSS pixels, unless the caller sets one. */
const BARB_SPACING_PX = 48;
/** Barb glyph size in CSS pixels, drawn at 2x for sharp edges. */
const BARB_SIZE_PX = 36;
const BARB_PIXEL_RATIO = 2;
const BARB_STEP_KT = 5;
const BARB_MAX_KT = 200;
const MOVE_SETTLE_MS = 200;

const imageName = (kt: number) => `model-barb-${kt}`;

/**
 * A standard station-model barb pointing north (staff up), feathers on the right: pennant 50 kt,
 * full feather 10 kt, half feather 5 kt; under 5 kt a calm circle. Rotated by direction on the map.
 */
function drawBarb(kt: number): { width: number; height: number; data: Uint8ClampedArray } | null {
    if (typeof document === 'undefined') return null;
    const size = BARB_SIZE_PX * BARB_PIXEL_RATIO;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const s = BARB_PIXEL_RATIO;
    const cx = size / 2;
    const cy = size / 2;
    const stroke = (fn: () => void) => {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(2, 6, 16, 0.85)';
        ctx.fillStyle = 'rgba(2, 6, 16, 0.85)';
        ctx.lineWidth = 3.2 * s;
        fn();
        ctx.strokeStyle = '#f1f5f9';
        ctx.fillStyle = '#f1f5f9';
        ctx.lineWidth = 1.4 * s;
        fn();
    };
    if (kt < BARB_STEP_KT) {
        stroke(() => { ctx.beginPath(); ctx.arc(cx, cy, 3 * s, 0, Math.PI * 2); ctx.stroke(); });
        return { width: size, height: size, data: ctx.getImageData(0, 0, size, size).data };
    }
    const top = 2 * s;
    const feather = 7 * s;
    const gap = 3.5 * s;
    stroke(() => {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, top);
        let rest = kt;
        let y = top;
        while (rest >= 50) {
            ctx.moveTo(cx, y);
            ctx.lineTo(cx + feather, y + gap / 2);
            ctx.lineTo(cx, y + gap);
            ctx.closePath();
            ctx.fill();
            y += gap + 1.5 * s;
            rest -= 50;
        }
        while (rest >= 10) {
            ctx.moveTo(cx, y);
            ctx.lineTo(cx + feather, y - 2 * s);
            y += gap;
            rest -= 10;
        }
        if (rest >= 5) {
            if (y === top) y += gap;
            ctx.moveTo(cx, y);
            ctx.lineTo(cx + feather / 2, y - s);
        }
        ctx.stroke();
    });
    return { width: size, height: size, data: ctx.getImageData(0, 0, size, size).data };
}

interface Props {
    map: MapLibreMap | null;
    layerRef: MutableRefObject<ModelMapLibreLayer | null>;
    enabled: boolean;
    /** Regenerate when the drawn hour changes. */
    shownFrame: string | null;
    /** Regenerate when the shown frame's CPU copies land after a first sample found none. */
    readoutVersion: number;
    /** Names the source and layer, so several fields on one map each draw their own barbs. */
    id?: string;
    /** Screen spacing between barbs, CSS pixels. */
    spacingPx?: number;
    /** Wait after the camera or the hour changes before drawing; 0 for a camera that never moves. */
    settleMs?: number;
}

/**
 * Wind barbs for vector fields, sampled from the drawn hour on a screen-space lattice. Regenerated
 * after the camera settles and when the hour changes, never per animation frame. Barbs are in knots,
 * as station-model barbs always are.
 */
export function useModelBarbs({ map, layerRef, enabled, shownFrame, readoutVersion, id = 'model-barbs', spacingPx = BARB_SPACING_PX, settleMs = MOVE_SETTLE_MS }: Props): string | null {
    const scheduleRef = useRef<(() => void) | null>(null);
    const [drawnFrame, setDrawnFrame] = useState<string | null>(null);

    useEffect(() => {
        if (!map || !enabled) return;
        const SOURCE_ID = id;
        const LAYER_ID = id;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const ensure = () => {
            if (!map.isStyleLoaded()) return false;
            for (let kt = 0; kt <= BARB_MAX_KT; kt += BARB_STEP_KT) {
                if (map.hasImage(imageName(kt))) continue;
                const img = drawBarb(kt);
                if (img) map.addImage(imageName(kt), img, { pixelRatio: BARB_PIXEL_RATIO });
            }
            if (!map.getSource(SOURCE_ID)) map.addSource(SOURCE_ID, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            if (!map.getLayer(LAYER_ID)) {
                map.addLayer({
                    id: LAYER_ID,
                    type: 'symbol',
                    source: SOURCE_ID,
                    layout: {
                        'icon-image': ['concat', 'model-barb-', ['to-string', ['get', 'kt']]],
                        'icon-rotate': ['get', 'dir'],
                        'icon-rotation-alignment': 'map',
                        'icon-allow-overlap': true,
                        'icon-ignore-placement': true,
                    },
                }, getBeforeId(map, LAYER_SLOT.rasterModel));
                trackLayer(map, LAYER_ID, LAYER_SLOT.rasterModel);
            }
            return true;
        };

        const update = () => {
            const layer = layerRef.current;
            if (!layer || layer.hasPendingFrame) return;
            // The style reads as loading while any source is; draw once it settles instead of leaving the map without barbs.
            if (!ensure()) { map.once('idle', schedule); return; }
            const canvas = map.getCanvas();
            const width = canvas.clientWidth;
            const height = canvas.clientHeight;
            const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
            const sample = layer.sampler();
            for (let y = spacingPx / 2; sample && y < height; y += spacingPx) {
                for (let x = spacingPx / 2; x < width; x += spacingPx) {
                    const ll = map.unproject([x, y]);
                    const uv = sample(ll.lng, ll.lat);
                    if (!uv || uv.length < 2) continue;
                    const { speed, direction } = speedAndDirection(uv[0], uv[1]);
                    const kt = Math.min(BARB_MAX_KT, Math.round(convertMetersPerSecond(speed, 'kts') / BARB_STEP_KT) * BARB_STEP_KT);
                    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [ll.lng, ll.lat] }, properties: { kt, dir: direction } });
                }
            }
            (map.getSource(SOURCE_ID) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
            // A draw made before the readout data landed is empty; the redraw when it lands is the one that counts.
            // The source loads the new data in a worker, so the barbs are on screen at the next idle, not at setData.
            if (layer.readoutPending) { setDrawnFrame(null); return; }
            const frame = layer.shownFrame;
            map.once('idle', () => setDrawnFrame(frame));
        };
        const schedule = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(update, settleMs);
        };

        scheduleRef.current = schedule;
        schedule();
        map.on('moveend', schedule);
        const stop = subscribeStyleRecovery(map, schedule);
        return () => {
            if (timer) clearTimeout(timer);
            scheduleRef.current = null;
            map.off('moveend', schedule);
            map.off('idle', schedule);
            stop();
            try {
                if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
                if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
            } catch {
                // Map torn down.
            }
            unregisterLayerSlot(map, LAYER_ID);
        };
    }, [map, enabled, layerRef, id, spacingPx, settleMs]);

    useEffect(() => { scheduleRef.current?.(); }, [shownFrame, readoutVersion]);

    return drawnFrame;
}
