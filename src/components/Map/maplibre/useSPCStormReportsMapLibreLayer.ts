'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchSPCStormReports } from '@/utils/api/spc-storm-reports-api';
import type { SPCStormReportFeature, SPCStormReportsGeoJSON } from '@/types/spc-storm-reports';
import { buildReportPopupHtml } from './reportPopup';
import { openMapPopup, type MapPopupHandle } from '../popups/mapPopup';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, removeOverlay, setOverlayData } from './geojsonOverlay';
import { ensureSquareImage } from './spriteImages';
import { filterPointsForViewport, paddedViewportBox, samplePointsByGrid } from './viewportFilter';

const REPORTS_SOURCE_ID = 'spc-storm-reports';
const TORNADO_LAYER_ID = 'spc-reports-tornado';
const WIND_LAYER_ID = 'spc-reports-wind';
const HAIL_LAYER_ID = 'spc-reports-hail';
const REPORT_LAYER_IDS = [TORNADO_LAYER_ID, WIND_LAYER_ID, HAIL_LAYER_ID];

const TYPE_STYLE: Record<string, { color: string; glow: string }> = {
    tornado: { color: '#ef4444', glow: 'rgba(239, 68, 68, 0.35)' },
    hail: { color: '#16a34a', glow: 'rgba(22, 163, 74, 0.35)' },
    wind: { color: '#2563eb', glow: 'rgba(37, 99, 235, 0.35)' },
};

const HAIL_IMAGE_ID = 'spc-hail-square';

function samplingCellSizePx(zoom: number): number {
    if (zoom < 4) return 24;
    if (zoom < 5) return 18;
    if (zoom < 6) return 12;
    return 0;
}

function samplingPriority(feature: SPCStormReportFeature): number {
    const props = feature.properties;
    if (props.reportType === 'tornado') {
        const match = String(props.magnitude ?? '').match(/EF\s*(\d)/i);
        return match ? Number(match[1]) + 10 : 10;
    }
    const numeric = Number.parseFloat(String(props.magnitude ?? ''));
    return Number.isFinite(numeric) ? numeric : 0;
}

function circleRadiusSteps(extra: number): unknown[] {
    // MapLibre only allows ['zoom'] as the input of a top-level step, so `extra` goes inside each stop.
    return ['step', ['zoom'], 5 + extra, 6, 6 + extra, 8, 7 + extra];
}

function reportPopupHtml(feature: SPCStormReportFeature): string {
    const props = feature.properties;
    const style = TYPE_STYLE[props.reportType] ?? TYPE_STYLE.wind;
    const place = [props.location, props.state].filter(Boolean).join(', ');
    return buildReportPopupHtml({
        color: style.color,
        title: props.reportTypeLabel || 'Storm report',
        subtitle: [place, props.displayTime].filter(Boolean).join(' at '),
        magnitude: props.magnitude,
        remark: props.comments,
        source: 'SPC storm reports · today',
    });
}

interface UseSPCStormReportsMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
}

export function useSPCStormReportsMapLibreLayer({ map, show }: UseSPCStormReportsMapLibreLayerProps) {
    const featuresRef = useRef<SPCStormReportFeature[]>([]);
    const popupRef = useRef<MapPopupHandle | null>(null);
    const renderTimerRef = useRef<number | null>(null);

    const closePopup = useCallback(() => {
        if (popupRef.current) {
            popupRef.current.remove();
            popupRef.current = null;
        }
    }, []);

    const renderCached = useCallback(() => {
        if (!map || !show) return;
        if (!ensureOverlayLayers(map, REPORTS_SOURCE_ID, [
            {
                id: TORNADO_LAYER_ID,
                kind: 'circle',
                slot: LAYER_SLOT.reports,
                filter: ['==', ['get', 'reportType'], 'tornado'],
                paint: { 'circle-radius': circleRadiusSteps(1) as never, 'circle-color': TYPE_STYLE.tornado.color, 'circle-opacity': 0.85, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.25, 'circle-stroke-opacity': 0.95 },
            },
            {
                id: WIND_LAYER_ID,
                kind: 'circle',
                slot: LAYER_SLOT.reports,
                filter: ['==', ['get', 'reportType'], 'wind'],
                paint: { 'circle-radius': circleRadiusSteps(0) as never, 'circle-color': TYPE_STYLE.wind.color, 'circle-opacity': 0.85, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.75, 'circle-stroke-opacity': 0.95 },
            },
            {
                id: HAIL_LAYER_ID,
                kind: 'symbol',
                slot: LAYER_SLOT.reports,
                filter: ['==', ['get', 'reportType'], 'hail'],
                layout: { 'icon-image': HAIL_IMAGE_ID, 'icon-size': ['step', ['zoom'], 0.7, 6, 0.85, 8, 1] as never, 'icon-allow-overlap': true } as never,
            },
        ])) return;
        ensureSquareImage(map, HAIL_IMAGE_ID, TYPE_STYLE.hail.color, TYPE_STYLE.hail.glow);
        const box = paddedViewportBox(map, 0.15);
        const visible = filterPointsForViewport(box, featuresRef.current, 0);
        const zoom = map.getZoom();
        const sampled = samplePointsByGrid(
            (lng, lat) => map.project([lng, lat]),
            visible,
            { cellSizePx: samplingCellSizePx(zoom), threshold: 500, priority: samplingPriority },
        );
        setOverlayData(map, REPORTS_SOURCE_ID, { type: 'FeatureCollection', features: sampled });
    }, [map, show]);

    useEffect(() => {
        if (!map || !show) {
            if (map) removeOverlay(map, REPORTS_SOURCE_ID, REPORT_LAYER_IDS);
            closePopup();
            return;
        }
        let cancelled = false;
        const requestIdRef = { current: 0 };
        const loadReports = async (forceRefresh: boolean) => {
            const requestId = ++requestIdRef.current;
            try {
                const data: SPCStormReportsGeoJSON = await fetchSPCStormReports(forceRefresh);
                if (cancelled || requestId !== requestIdRef.current) return;
                featuresRef.current = data.features ?? [];
                renderCached();
            } catch (err) {
                console.warn('Failed to load SPC storm reports:', err);
                if (featuresRef.current.length > 0) renderCached();
            }
        };
        void loadReports(false);
        const interval = window.setInterval(() => void loadReports(true), 5 * 60 * 1000);

        const scheduleRender = () => {
            if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
            renderTimerRef.current = window.setTimeout(() => {
                renderTimerRef.current = null;
                window.requestAnimationFrame(() => renderCached());
            }, 120);
        };
        const handleStyle = () => {
            ensureSquareImage(map, HAIL_IMAGE_ID, TYPE_STYLE.hail.color, TYPE_STYLE.hail.glow);
            renderCached();
        };
        const handleClick = (event: { lngLat: { lng: number; lat: number }; features?: GeoJSON.Feature[] }) => {
            const feature = event.features?.[0] as unknown as SPCStormReportFeature | undefined;
            if (!feature?.properties) return;
            closePopup();
            void import('maplibre-gl').then(({ Popup }) => {
                if (!map.getContainer()) return;
                popupRef.current = openMapPopup(map, Popup, event.lngLat, { html: reportPopupHtml(feature) });
            });
        };
        map.on('moveend', scheduleRender);
        map.on('zoomend', scheduleRender);
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        renderCached();
        for (const layerId of REPORT_LAYER_IDS) {
            try {
                map.on('click', layerId, handleClick as never);
            } catch {
                // Layer may not exist yet; renderCached creates layers on next render.
            }
        }
        return () => {
            cancelled = true;
            window.clearInterval(interval);
            if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
            map.off('moveend', scheduleRender);
            map.off('zoomend', scheduleRender);
            stopStyleRecovery();
            for (const layerId of REPORT_LAYER_IDS) {
                try {
                    map.off('click', layerId, handleClick as never);
                } catch {
                    // Already removed.
                }
            }
        };
    }, [map, show, renderCached, closePopup]);

    useEffect(() => () => closePopup(), [closePopup]);
}
