'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { LIGHTNING_COLORS, LIGHTNING_REFRESH_MS } from '@/config/obsLayers';
import { getSettings } from '@/hooks/useSettings';
import { LightningLoader } from '@/utils/lightning/loader';
import { lightningFeatures, type Flash } from '@/utils/lightning/flashes';
import { formatClock } from '@/utils/units/displayUnits';
import { popCard, popHeader, popRow } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, topFeatureAt, type OverlayClickEvent } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { ensureBoltImage } from './spriteImages';
import { subscribeStyleRecovery } from './styleRecovery';

const SOURCE_ID = 'lightning-flashes';
const BOLT_LAYER_ID = 'lightning-flashes-bolts';
const LAYER_IDS = [BOLT_LAYER_ID];
const GLM_ICON_ID = 'lightning-glm-bolt';
const NLDN_ICON_ID = 'lightning-nldn-bolt';

function popupHtml(properties: GeoJSON.GeoJsonProperties): string {
    const p = properties ?? {};
    const glm = p.source === 'glm';
    const time = formatClock(Number(p.timeMs), getSettings(), true);
    return popCard(
        popHeader({
            icon: 'zap',
            tone: LIGHTNING_COLORS[glm ? 'glm' : 'nldn'],
            title: glm ? 'GLM lightning flash' : 'Cloud-to-ground lightning',
            subtitle: glm ? `${p.satellite} at ${time}` : `NLDN, minute ending ${time}`,
        })
        // MapLibre drops null feature properties, so a missing value reads as undefined.
        + (typeof p.energyJ === 'number' ? popRow('Optical energy', `${(p.energyJ * 1e15).toFixed(0)} fJ`) : '')
        + (typeof p.areaM2 === 'number' ? popRow('Footprint', `${Math.round(p.areaM2 / 1e6)} km²`) : '')
        + (glm ? '' : popRow('Position', 'Centre of a 0.01° grid cell')),
    );
}

interface UseLightningMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    /** The map's time; flashes of the window up to it show, older ones fainter. */
    timestamp: string | null;
}

/** GOES GLM flashes and NLDN cloud-to-ground cells up to the map's time, with a popup on click. */
export function useLightningMapLibreLayer({ map, show, timestamp }: UseLightningMapLibreLayerProps): void {
    const requestRef = useRef<(() => void) | null>(null);
    const timestampRef = useRef(timestamp);

    useEffect(() => {
        if (!map || !show) return;
        const loader = new LightningLoader(new Worker(new URL('../../../workers/lightning.worker.ts', import.meta.url), { type: 'module' }));
        const popupRef: { current: MapPopupHandle | null } = { current: null };
        let disposed = false;
        let busy = false;
        let again = false;
        let shown: { flashes: Flash[]; timeMs: number } | null = null;

        const draw = () => {
            if (!shown) return;
            // Added on every draw because a style reload drops images.
            ensureBoltImage(map, GLM_ICON_ID, LIGHTNING_COLORS.glm, LIGHTNING_COLORS.glmStroke);
            ensureBoltImage(map, NLDN_ICON_ID, LIGHTNING_COLORS.nldn, LIGHTNING_COLORS.nldnStroke);
            if (!ensureOverlayLayers(map, SOURCE_ID, [{
                id: BOLT_LAYER_ID,
                kind: 'symbol',
                slot: LAYER_SLOT.reports,
                layout: {
                    'icon-image': ['match', ['get', 'source'], 'nldn', NLDN_ICON_ID, GLM_ICON_ID],
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.5, 7, 0.8, 11, 1.1],
                    // Every flash draws, in the features' oldest-first order.
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true,
                    'symbol-z-order': 'source',
                },
                paint: { 'icon-opacity': ['get', 'opacity'] },
            }])) return;
            setOverlayData(map, SOURCE_ID, lightningFeatures(shown.flashes, shown.timeMs));
        };
        // One load runs at a time and the newest map time goes next. Cancelling on every step instead would
        // leave playback with nothing drawn.
        const request = async () => {
            if (busy) { again = true; return; }
            busy = true;
            do {
                again = false;
                const current = timestampRef.current;
                const timeMs = (current ? timestampToMs(current) : null) ?? Date.now();
                try {
                    const { flashes, errors } = await loader.load(timeMs);
                    if (disposed) return;
                    if (errors.length) console.warn(`[Lightning] ${errors.length} requests failed:`, errors[0]);
                    shown = { flashes, timeMs };
                    draw();
                } catch (error) {
                    if (disposed) return;
                    console.warn('[Lightning] Failed to load flashes:', error);
                }
            } while (again);
            busy = false;
        };
        requestRef.current = () => void request();
        void request();
        const interval = window.setInterval(() => void request(), LIGHTNING_REFRESH_MS);
        const stopStyleRecovery = subscribeStyleRecovery(map, draw);
        const handleClick = (event: OverlayClickEvent) => {
            const feature = topFeatureAt(map, event, LAYER_IDS);
            if (feature) openOverlayPopup(map, popupRef, event.lngLat, () => popupHtml(feature.properties));
        };
        map.on('click', handleClick);
        return () => {
            disposed = true;
            requestRef.current = null;
            window.clearInterval(interval);
            stopStyleRecovery();
            map.off('click', handleClick);
            popupRef.current?.remove();
            removeOverlay(map, SOURCE_ID, LAYER_IDS);
            loader.dispose();
        };
    }, [map, show]);

    useEffect(() => {
        if (timestampRef.current === timestamp) return;
        timestampRef.current = timestamp;
        requestRef.current?.();
    }, [timestamp]);
}
