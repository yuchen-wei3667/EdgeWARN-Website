'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { formatDateUTC, timestampToMs } from '@edgewarn/web-utils/time';
import { STORM_REPORT_LIVE_TTL_MS } from '@/config/obsLayers';
import { loadStormReports, type PlacedReport } from '@/utils/api/stormReports';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, type OverlayClickEvent } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { buildReportPopupHtml } from './reportPopup';
import { subscribeStyleRecovery } from './styleRecovery';
import { stormReportFeatures, stormReportListHtml, stormReportPopupContent, stormReportWindow } from './stormReportMaplibre';
import type { MapPopupHandle } from '../popups/mapPopup';

const SOURCE_ID = 'storm-reports-time';
const DOT_LAYER_ID = 'storm-reports-time-dots';
const LAYER_IDS = [DOT_LAYER_ID];
/** Reports this close (px) to a click are offered together. */
const NEAR_PX = 8;

interface UseStormReportLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    /** The map's time; reports of the hour up to it show, older ones fainter. */
    timestamp: string | null;
    windSpeedUnit: WindSpeedUnit;
}

/** NWS local storm reports and SPC reports around the map's time, coloured by kind, with a popup on click. */
export function useStormReportLayer({ map, show, timestamp, windSpeedUnit }: UseStormReportLayerProps) {
    const reportsRef = useRef<Map<string, PlacedReport>>(new Map());
    const popupRef = useRef<MapPopupHandle | null>(null);
    const unitRef = useRef(windSpeedUnit);

    useEffect(() => { unitRef.current = windSpeedUnit; }, [windSpeedUnit]);

    useEffect(() => {
        if (!map || !show) return;
        let cancelled = false;
        let shown: { reports: PlacedReport[]; timeMs: number } | null = null;
        const timeMs = (timestamp ? timestampToMs(timestamp) : null) ?? Date.now();

        const draw = () => {
            if (!shown || !ensureOverlayLayers(map, SOURCE_ID, [{
                id: DOT_LAYER_ID,
                kind: 'circle',
                slot: LAYER_SLOT.reports,
                paint: {
                    'circle-radius': ['step', ['zoom'], 4, 6, 5, 8, 6],
                    'circle-color': ['get', 'color'],
                    'circle-opacity': ['get', 'opacity'],
                    'circle-stroke-color': '#ffffff',
                    'circle-stroke-width': 1.5,
                    'circle-stroke-opacity': ['get', 'opacity'],
                },
            }])) return;
            setOverlayData(map, SOURCE_ID, stormReportFeatures(shown.reports, shown.timeMs));
        };
        const load = async () => {
            try {
                const reports = await loadStormReports(stormReportWindow(timeMs));
                if (cancelled) return;
                reportsRef.current = new Map(reports.map((placed) => [placed.key, placed]));
                shown = { reports, timeMs };
                draw();
            } catch (error) {
                console.warn('[Storm reports] Failed to load reports:', error);
            }
        };
        void load();
        // Cached blocks answer at once; only a block that reaches the present is fetched again.
        const interval = window.setInterval(() => void load(), STORM_REPORT_LIVE_TTL_MS);
        const stopStyleRecovery = subscribeStyleRecovery(map, draw);

        const reportHtml = (placed: PlacedReport) => buildReportPopupHtml(stormReportPopupContent(placed, unitRef.current));
        const reportsNear = ({ x, y }: { x: number; y: number }): PlacedReport[] => {
            if (!map.getLayer(DOT_LAYER_ID)) return [];
            const features = map.queryRenderedFeatures([[x - NEAR_PX, y - NEAR_PX], [x + NEAR_PX, y + NEAR_PX]], { layers: LAYER_IDS });
            const keys = new Set(features.map((feature) => String(feature.properties?.key)));
            return [...keys].flatMap((key) => reportsRef.current.get(key) ?? []);
        };
        const handleClick = (event: OverlayClickEvent) => {
            const near = reportsNear(event.point);
            if (near.length === 0) return;
            if (near.length === 1) {
                openOverlayPopup(map, popupRef, { lng: near[0].report.lon, lat: near[0].report.lat }, () => reportHtml(near[0]));
                return;
            }
            openOverlayPopup(map, popupRef, event.lngLat,
                () => stormReportListHtml(near, unitRef.current, formatDateUTC(timeMs)),
                {
                    onPick: (key, popup) => {
                        const placed = near.find((candidate) => candidate.key === key);
                        if (placed) popup.setHtml(reportHtml(placed));
                    },
                });
        };
        map.on('click', handleClick);
        return () => {
            cancelled = true;
            window.clearInterval(interval);
            stopStyleRecovery();
            map.off('click', handleClick);
        };
    }, [map, show, timestamp]);

    useEffect(() => {
        if (!map || show) return;
        removeOverlay(map, SOURCE_ID, LAYER_IDS);
        reportsRef.current = new Map();
        popupRef.current?.remove();
        popupRef.current = null;
    }, [map, show]);

    useEffect(() => () => {
        popupRef.current?.remove();
        popupRef.current = null;
    }, []);
}
