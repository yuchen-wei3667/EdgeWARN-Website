'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import { subscribeStyleRecovery } from './styleRecovery';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { CoCoRaHSFeature } from '@/types';
import { fetchCoCoRaHSReports, getCoCoRaHSDateKey } from '@edgewarn/web-utils/net';
import { pointInLngLatBox } from './viewportFilter';
import { ensureOverlayLayers, removeOverlay, setOverlayData } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { openMapPopup } from '../popups/mapPopup';
import { ensureDiamondImage } from './spriteImages';
import { paddedViewportBox } from './viewportFilter';
import {
    buildCoCoRaHSPopupHtml,
    COCORAHS_MARKER_COLORS,
    getCoCoRaHSAmountBin,
    getCoCoRaHSFeatureSignature,
    getCoCoRaHSMarkerColor,
    getCoCoRaHSMarkerRadius,
    getCoCoRaHSSamplingCellSizePx,
} from './cocorahsMaplibre';
import type { DisplayUnits } from '@/utils/units/displayUnits';

const COCORAHS_SOURCE_ID = 'cocorahs';
const COCORAHS_CIRCLE_LAYER_ID = 'cocorahs-circles';
const COCORAHS_RENDER_DEBOUNCE_MS = 120;
const COCORAHS_REFRESH_INTERVAL_MS = 15 * 60 * 1000;
const COCORAHS_SAMPLE_THRESHOLD = 400;
const DIAMOND_IMAGE_PREFIX = 'cocorahs-diamond-';
/** Tip-to-tip width of the diamond sprite at icon-size 1, in CSS pixels. */
const DIAMOND_SPAN_PX = 13;

const cocorahsDayCache = new ExpiringMap<string, CoCoRaHSFeature[]>();

interface UseCoCoRaHSMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    currentTimestamp?: string | null;
    /** Settings › Units › Rain and snow. */
    precipUnit: DisplayUnits['precipUnit'];
}

export function useCoCoRaHSMapLibreLayer({ map, show, currentTimestamp = null, precipUnit }: UseCoCoRaHSMapLibreLayerProps) {
    const renderDebounceRef = useRef<number | null>(null);
    const animationFrameRef = useRef<number | null>(null);
    const refreshIntervalRef = useRef<number | null>(null);
    const requestIdRef = useRef(0);
    const renderedSignatureRef = useRef('');

    const renderFeatures = useCallback((features: CoCoRaHSFeature[]) => {
        if (!map || !show) return;
        const zoom = map.getZoom();
        const box = paddedViewportBox(map, 0.15);
        const visible = features.filter((feature) => {
            const [lng, lat] = feature.geometry.coordinates;
            return pointInLngLatBox(lng, lat, box);
        });
        const cellSizePx = getCoCoRaHSSamplingCellSizePx(zoom);
        let sampled = visible;
        if (cellSizePx > 0 && visible.length > COCORAHS_SAMPLE_THRESHOLD) {
            const cells = new Map<string, CoCoRaHSFeature>();
            for (const feature of visible) {
                const [lng, lat] = feature.geometry.coordinates;
                const point = map.project([lng, lat]);
                const key = `${Math.floor(point.x / cellSizePx)}:${Math.floor(point.y / cellSizePx)}`;
                const existing = cells.get(key);
                const priority = feature.properties.precipitation24h ?? -1;
                if (!existing || priority > (existing.properties.precipitation24h ?? -1)) {
                    cells.set(key, feature);
                }
            }
            sampled = [...cells.values()];
        }
        const nextSignature = `${zoom}|${precipUnit}|${sampled.map(getCoCoRaHSFeatureSignature).join('||')}`;
        if (nextSignature === renderedSignatureRef.current) return;
        renderedSignatureRef.current = nextSignature;
        // Diamonds rather than dots, so rain gauges never read as METAR stations or USGS gauges.
        for (const color of COCORAHS_MARKER_COLORS) ensureDiamondImage(map, `${DIAMOND_IMAGE_PREFIX}${color}`, color);
        if (!ensureOverlayLayers(map, COCORAHS_SOURCE_ID, [{
            id: COCORAHS_CIRCLE_LAYER_ID,
            kind: 'symbol',
            slot: LAYER_SLOT.observations,
            layout: {
                'icon-image': ['concat', DIAMOND_IMAGE_PREFIX, ['get', '_color']],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
            },
            paint: { 'icon-opacity': 0.95 },
        }])) return;
        // The diamond spans DIAMOND_SPAN_PX at size 1; scale it to the old dot's diameter plus its ring.
        const radius = getCoCoRaHSMarkerRadius(zoom);
        map.setLayoutProperty(COCORAHS_CIRCLE_LAYER_ID, 'icon-size', (radius * 2 + 3) / DIAMOND_SPAN_PX);
        setOverlayData(map, COCORAHS_SOURCE_ID, {
            type: 'FeatureCollection',
            features: sampled.map((feature) => ({
                ...feature,
                properties: {
                    ...feature.properties,
                    _color: getCoCoRaHSMarkerColor(feature),
                    _bin: getCoCoRaHSAmountBin(feature.properties.precipitation24h),
                    _popup: buildCoCoRaHSPopupHtml(feature, { precipUnit }),
                },
            })),
        });
    }, [map, show, precipUnit]);

    const renderCachedForCurrentDate = useCallback(() => {
        if (!map || !show) return;
        const dateKey = getCoCoRaHSDateKey(currentTimestamp);
        renderFeatures(cocorahsDayCache.get(dateKey) ?? []);
    }, [currentTimestamp, map, renderFeatures, show]);

    const loadReports = useCallback(async (forceRefresh = false) => {
        if (!map || !show) return;
        const dateKey = getCoCoRaHSDateKey(currentTimestamp);
        const cached = cocorahsDayCache.get(dateKey);
        if (cached && !forceRefresh) {
            renderFeatures(cached);
            return;
        }
        const requestId = ++requestIdRef.current;
        try {
            const response = await fetchCoCoRaHSReports(currentTimestamp, { userAgent: null });
            if (requestId !== requestIdRef.current) return;
            cocorahsDayCache.set(dateKey, response.features);
            renderFeatures(response.features);
        } catch (error) {
            console.warn('[CoCoRaHS] Failed to load daily reports:', error);
            if (requestId !== requestIdRef.current) return;
            if (cached) renderFeatures(cached);
            else {
                renderedSignatureRef.current = '';
                removeOverlay(map, COCORAHS_SOURCE_ID, [COCORAHS_CIRCLE_LAYER_ID]);
            }
        }
    }, [currentTimestamp, map, renderFeatures, show]);

    const scheduleRender = useCallback(() => {
        if (typeof window === 'undefined') {
            renderCachedForCurrentDate();
            return;
        }
        if (animationFrameRef.current !== null) {
            window.cancelAnimationFrame(animationFrameRef.current);
            animationFrameRef.current = null;
        }
        if (renderDebounceRef.current !== null) window.clearTimeout(renderDebounceRef.current);
        renderDebounceRef.current = window.setTimeout(() => {
            renderDebounceRef.current = null;
            animationFrameRef.current = window.requestAnimationFrame(() => {
                animationFrameRef.current = null;
                renderCachedForCurrentDate();
            });
        }, COCORAHS_RENDER_DEBOUNCE_MS);
    }, [renderCachedForCurrentDate]);

    useEffect(() => {
        if (!map) return;
        if (!show) {
            requestIdRef.current += 1;
            renderedSignatureRef.current = '';
            removeOverlay(map, COCORAHS_SOURCE_ID, [COCORAHS_CIRCLE_LAYER_ID]);
            return;
        }
        void loadReports();
        const handleViewportChange = () => scheduleRender();
        map.on('moveend', handleViewportChange);
        map.on('zoomend', handleViewportChange);
        const handleStyle = () => {
            renderedSignatureRef.current = '';
            renderCachedForCurrentDate();
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        const handleCircleClick = (event: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
            let features: GeoJSON.Feature[] = [];
            try {
                features = map.queryRenderedFeatures([event.point.x, event.point.y], { layers: [COCORAHS_CIRCLE_LAYER_ID] }) as unknown as GeoJSON.Feature[];
            } catch {
                return;
            }
            const popupHtml = features[0]?.properties?.['_popup'];
            if (typeof popupHtml !== 'string') return;
            void import('maplibre-gl').then(({ Popup }) => {
                if (!map.getContainer()) return;
                openMapPopup(map, Popup, event.lngLat, { html: popupHtml });
            });
        };
        map.on('click', COCORAHS_CIRCLE_LAYER_ID, handleCircleClick as never);
        if (typeof window !== 'undefined') {
            refreshIntervalRef.current = window.setInterval(() => void loadReports(true), COCORAHS_REFRESH_INTERVAL_MS);
        }
        return () => {
            map.off('moveend', handleViewportChange);
            map.off('zoomend', handleViewportChange);
            stopStyleRecovery();
            map.off('click', COCORAHS_CIRCLE_LAYER_ID, handleCircleClick as never);
            if (renderDebounceRef.current !== null && typeof window !== 'undefined') {
                window.clearTimeout(renderDebounceRef.current);
                renderDebounceRef.current = null;
            }
            if (animationFrameRef.current !== null && typeof window !== 'undefined') {
                window.cancelAnimationFrame(animationFrameRef.current);
                animationFrameRef.current = null;
            }
            if (refreshIntervalRef.current !== null && typeof window !== 'undefined') {
                window.clearInterval(refreshIntervalRef.current);
                refreshIntervalRef.current = null;
            }
        };
    }, [loadReports, map, renderCachedForCurrentDate, scheduleRender, show]);

    useEffect(() => {
        if (!show) return;
        void loadReports();
    }, [currentTimestamp, loadReports, show]);

    useEffect(() => () => {
        requestIdRef.current += 1;
    }, []);
}
