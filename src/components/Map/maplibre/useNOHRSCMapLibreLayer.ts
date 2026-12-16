'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { debugLog } from '@/utils/helpers/debug';
import { LAYER_SLOT } from './layerOrder';
import { ensureRasterLayer, removeSlottedLayer } from './geojsonUtils';

interface UseNOHRSCMapLibreLayerProps {
    map: MapLibreMap | null;
    showSnowDepth: boolean;
    showSWE: boolean;
    opacity?: number;
}

const NOHRSC_WMS_URL = 'https://mapservices.weather.noaa.gov/raster/services/snow/NOHRSC_Snow_Analysis/MapServer/WMSServer';
const NOHRSC_DEPTH_SOURCE_ID = 'nohrsc-depth';
const NOHRSC_DEPTH_LAYER_ID = 'nohrsc-depth';
const NOHRSC_SWE_SOURCE_ID = 'nohrsc-swe';
const NOHRSC_SWE_LAYER_ID = 'nohrsc-swe';

function nohrscTileUrl(layer: string): string {
    const params = new URLSearchParams({
        SERVICE: 'WMS',
        VERSION: '1.1.1',
        REQUEST: 'GetMap',
        LAYERS: layer,
        STYLES: '',
        FORMAT: 'image/png',
        TRANSPARENT: 'TRUE',
        SRS: 'EPSG:3857',
        WIDTH: '256',
        HEIGHT: '256',
    });
    // Appended unencoded: MapLibre only replaces the literal placeholder, not `%7Bbbox-epsg-3857%7D`.
    return `${NOHRSC_WMS_URL}?${params.toString()}&BBOX={bbox-epsg-3857}`;
}

function syncWmsSubLayer(map: MapLibreMap, sourceId: string, layerId: string, wmsLayer: string, show: boolean, opacity: number) {
    if (!show) {
        removeSlottedLayer(map, layerId, sourceId);
        return;
    }
    if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
            type: 'raster',
            tiles: [nohrscTileUrl(wmsLayer)],
            tileSize: 256,
            attribution: '© NOAA NOHRSC',
        });
    }
    ensureRasterLayer(map, { id: layerId, source: sourceId, slot: LAYER_SLOT.rasterModel }, { 'raster-opacity': opacity });
}

export function useNOHRSCMapLibreLayer({
    map,
    showSnowDepth,
    showSWE,
    opacity = 0.65,
}: UseNOHRSCMapLibreLayerProps) {
    const opacityRef = useRef(opacity);

    useEffect(() => {
        opacityRef.current = opacity;
    }, [opacity]);

    useEffect(() => {
        debugLog('NOHRSC', 'Effect running:', { hasMap: !!map, showSnowDepth, showSWE });
        if (!map) return;
        if (!showSnowDepth && !showSWE) return;

        // Sources are added only once the style is usable: a link that opens with snow on would otherwise
        // call addSource mid-load and throw "Style is not done loading".
        const handleStyle = () => {
            syncWmsSubLayer(map, NOHRSC_DEPTH_SOURCE_ID, NOHRSC_DEPTH_LAYER_ID, '5', showSnowDepth, opacityRef.current);
            syncWmsSubLayer(map, NOHRSC_SWE_SOURCE_ID, NOHRSC_SWE_LAYER_ID, '1', showSWE, opacityRef.current);
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle, { initial: true });

        return () => {
            debugLog('NOHRSC', 'Cleanup running');
            stopStyleRecovery();
            removeSlottedLayer(map, NOHRSC_DEPTH_LAYER_ID, NOHRSC_DEPTH_SOURCE_ID);
            removeSlottedLayer(map, NOHRSC_SWE_LAYER_ID, NOHRSC_SWE_SOURCE_ID);
        };
    }, [map, showSnowDepth, showSWE]);

    useEffect(() => {
        if (!map) return;
        if (map.getLayer(NOHRSC_DEPTH_LAYER_ID)) map.setPaintProperty(NOHRSC_DEPTH_LAYER_ID, 'raster-opacity', opacity);
        if (map.getLayer(NOHRSC_SWE_LAYER_ID)) map.setPaintProperty(NOHRSC_SWE_LAYER_ID, 'raster-opacity', opacity);
    }, [map, opacity]);
}
