'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { verifyWarnings, type StormBasedWarning } from '@edgewarn/web-utils/net';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { WARNING_REPLAY_FILL_OPACITY } from '@/config/obsLayers';
import { loadReplayWarnings } from '@/utils/api/iemWarnings';
import { loadStormReports } from '@/utils/api/stormReports';
import type { MapClickItem } from '../utils/mapClickContent';
import { ensureOverlayLayers, openOverlayPopup, polygonVertexCenter, removeOverlay, setOverlayData } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { subscribeStyleRecovery } from './styleRecovery';
import {
    verificationRange,
    warningEventName,
    warningPopupHtml,
    warningReplayFeatures,
    warningsInEffect,
    type ReplayVerification,
} from './warningReplayMaplibre';
import type { MapPopupHandle } from '../popups/mapPopup';

const SOURCE_ID = 'warning-replay';
const FILL_LAYER_ID = 'warning-replay-fill';
const LINE_LAYER_ID = 'warning-replay-outline';
const LAYER_IDS = [FILL_LAYER_ID, LINE_LAYER_ID];
const CLICK_SOURCE = 'warning-replay';
const PENDING: ReplayVerification = { status: 'pending' };

interface UseWarningReplayLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    /** The map's time when it is well behind the newest frame; null near NOW, where the live alerts show. */
    timestamp: string | null;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
}

/**
 * Storm-based warning polygons that were in effect at a past map time, from IEM's archive, outlined dashed in
 * the live alerts' colours. Their popup tells whether each polygon verified against the storm reports and its lead time.
 */
export function useWarningReplayLayer({ map, show, timestamp, setClickItems, clearClickItems }: UseWarningReplayLayerProps) {
    const popupRef = useRef<MapPopupHandle | null>(null);
    const timeMs = timestamp ? timestampToMs(timestamp) : null;

    useEffect(() => {
        if (!map) return;
        const closePopup = () => {
            popupRef.current?.remove();
            popupRef.current = null;
        };
        if (!show || timeMs === null) {
            closePopup();
            removeOverlay(map, SOURCE_ID, LAYER_IDS);
            clearClickItems?.(CLICK_SOURCE);
            return;
        }
        let cancelled = false;
        let shown: StormBasedWarning[] = [];
        const verification = new Map<string, ReplayVerification>();
        let openId: string | null = null;

        const popupHtml = (warning: StormBasedWarning) => warningPopupHtml(warning, verification.get(warning.id) ?? PENDING);
        const draw = () => {
            if (!ensureOverlayLayers(map, SOURCE_ID, [
                { id: FILL_LAYER_ID, kind: 'fill', slot: LAYER_SLOT.alerts, paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': WARNING_REPLAY_FILL_OPACITY } },
                {
                    id: LINE_LAYER_ID,
                    kind: 'line',
                    slot: LAYER_SLOT.alerts,
                    paint: { 'line-color': ['get', 'border'], 'line-width': ['get', 'weight'], 'line-opacity': 1, 'line-dasharray': [3, 2] },
                },
            ])) return;
            setOverlayData(map, SOURCE_ID, warningReplayFeatures(shown));
        };
        const register = () => {
            setClickItems?.(CLICK_SOURCE, shown.map((warning) => ({
                id: `${CLICK_SOURCE}:${warning.id}`,
                category: 'outlook',
                title: warningEventName(warning),
                subtitle: `Replay · NWS ${warning.wfo}`,
                geometry: { type: 'MultiPolygon', coordinates: warning.coordinates },
                source: 'Iowa Environmental Mesonet',
                priority: 5,
                onSelect: () => {
                    const [lng, lat] = polygonVertexCenter({ type: 'MultiPolygon', coordinates: warning.coordinates }, map.getCenter().toArray() as [number, number]);
                    openId = warning.id;
                    openOverlayPopup(map, popupRef, { lng, lat }, () => popupHtml(warning));
                },
            })));
        };
        const verify = async (warnings: StormBasedWarning[]) => {
            const range = verificationRange(warnings);
            if (!range) return;
            for (const warning of warnings) verification.set(warning.id, PENDING);
            let next: (warning: StormBasedWarning) => ReplayVerification;
            try {
                const reports = await loadStormReports(range);
                const results = new Map(verifyWarnings(warnings, reports.map((placed) => placed.report)).map((result) => [result.warning.id, result]));
                next = (warning) => ({ status: 'done', result: results.get(warning.id) ?? null });
            } catch (error) {
                console.warn('[Warning replay] Failed to load storm reports:', error);
                next = () => ({ status: 'failed' });
            }
            if (cancelled) return;
            for (const warning of warnings) verification.set(warning.id, next(warning));
            const open = shown.find((warning) => warning.id === openId);
            if (open && popupRef.current?.isOpen()) popupRef.current.setHtml(popupHtml(open));
        };

        void (async () => {
            try {
                const warnings = warningsInEffect(await loadReplayWarnings(timeMs), timeMs);
                if (cancelled) return;
                shown = warnings;
                draw();
                register();
                void verify(warnings);
            } catch (error) {
                console.warn('[Warning replay] Failed to load warnings:', error);
                if (cancelled) return;
                shown = [];
                draw();
                clearClickItems?.(CLICK_SOURCE);
            }
        })();
        const stopStyleRecovery = subscribeStyleRecovery(map, draw);
        return () => {
            cancelled = true;
            stopStyleRecovery();
        };
    }, [map, show, timeMs, setClickItems, clearClickItems]);

    useEffect(() => () => {
        popupRef.current?.remove();
        popupRef.current = null;
    }, []);
}
