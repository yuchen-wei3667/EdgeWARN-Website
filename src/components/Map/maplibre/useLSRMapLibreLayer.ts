'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import type { LSRFeature } from '@/types';
import { fetchLocalStormReports } from '@edgewarn/web-utils/net';
import { buildLSRMarkerHtml, buildLSRPopupHtml, getLSRFeatureKey } from './lsrMaplibre';
import { openMapPopup } from '../popups/mapPopup';

const LSR_FETCH_DEBOUNCE_MS = 250;
const LSR_REFRESH_INTERVAL_MS = 3 * 60 * 1000;

interface UseLSRMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    currentTimestamp?: string | null;
}

export function useLSRMapLibreLayer({ map, show, currentTimestamp = null }: UseLSRMapLibreLayerProps) {
    const markersRef = useRef<MapLibreMarker[]>([]);
    const fetchDebounceRef = useRef<number | null>(null);
    const refreshIntervalRef = useRef<number | null>(null);
    const requestIdRef = useRef(0);
    const renderedSignatureRef = useRef('');

    const clearMarkers = useCallback(() => {
        renderedSignatureRef.current = '';
        for (const marker of markersRef.current) marker.remove();
        markersRef.current = [];
    }, []);

    const renderFeatures = useCallback(async (features: LSRFeature[]) => {
        if (!map) return;
        clearMarkers();
        const { Marker, Popup } = await import('maplibre-gl');
        for (const feature of features) {
            const coords = feature.geometry.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) continue;
            const element = document.createElement('div');
            element.className = 'lsr-marker-icon';
            element.style.cursor = 'pointer';
            element.innerHTML = buildLSRMarkerHtml(feature);
            const marker = new Marker({ element, anchor: 'center' });
            marker.setLngLat([coords[0], coords[1]]);
            // No hover tooltip: the click popup says everything, so the type name lives only in the label.
            element.setAttribute('aria-label', feature.properties.typetext || 'Local storm report');
            element.addEventListener('click', (event) => {
                event.stopPropagation();
                openMapPopup(map, Popup, [coords[0], coords[1]], { html: buildLSRPopupHtml(feature) });
            });
            marker.addTo(map);
            markersRef.current.push(marker);
        }
    }, [map, clearMarkers]);

    const loadReports = useCallback(async () => {
        if (!map || !show) return;
        const requestId = ++requestIdRef.current;
        try {
            const bounds = map.getBounds();
            const response = await fetchLocalStormReports({
                currentTimestamp,
                bounds: {
                    west: bounds.getWest(),
                    east: bounds.getEast(),
                    south: bounds.getSouth(),
                    north: bounds.getNorth(),
                },
            }, { userAgent: null });
            if (requestId !== requestIdRef.current) return;
            const features = response.features ?? [];
            const nextSignature = features.map(getLSRFeatureKey).join('||');
            if (nextSignature === renderedSignatureRef.current) return;
            renderedSignatureRef.current = nextSignature;
            void renderFeatures(features);
        } catch (error) {
            console.warn('[LSR] Failed to load local storm reports:', error);
            if (requestId === requestIdRef.current) clearMarkers();
        }
    }, [clearMarkers, currentTimestamp, map, renderFeatures, show]);

    const scheduleLoad = useCallback(() => {
        if (typeof window === 'undefined') {
            void loadReports();
            return;
        }
        if (fetchDebounceRef.current !== null) window.clearTimeout(fetchDebounceRef.current);
        fetchDebounceRef.current = window.setTimeout(() => {
            fetchDebounceRef.current = null;
            void loadReports();
        }, LSR_FETCH_DEBOUNCE_MS);
    }, [loadReports]);

    useEffect(() => {
        if (!map) return;
        if (!show) {
            requestIdRef.current += 1;
            clearMarkers();
            return;
        }
        scheduleLoad();
        const handleViewportChange = () => scheduleLoad();
        map.on('moveend', handleViewportChange);
        map.on('zoomend', handleViewportChange);
        if (typeof window !== 'undefined') {
            refreshIntervalRef.current = window.setInterval(() => void loadReports(), LSR_REFRESH_INTERVAL_MS);
        }
        return () => {
            map.off('moveend', handleViewportChange);
            map.off('zoomend', handleViewportChange);
            if (fetchDebounceRef.current !== null && typeof window !== 'undefined') {
                window.clearTimeout(fetchDebounceRef.current);
                fetchDebounceRef.current = null;
            }
            if (refreshIntervalRef.current !== null && typeof window !== 'undefined') {
                window.clearInterval(refreshIntervalRef.current);
                refreshIntervalRef.current = null;
            }
        };
    }, [clearMarkers, loadReports, map, scheduleLoad, show]);

    useEffect(() => {
        if (!show) return;
        scheduleLoad();
    }, [currentTimestamp, scheduleLoad, show]);

    useEffect(() => () => {
        requestIdRef.current += 1;
        clearMarkers();
    }, [clearMarkers]);
}
