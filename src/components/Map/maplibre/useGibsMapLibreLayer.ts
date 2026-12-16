'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { GIBS_LAYERS, gibsMatrixMaxZoom, gibsTileUrl } from '@/config/gibs';
import { LAYER_SLOT } from './layerOrder';
import { ensureRasterLayer, removeSlottedLayer } from './geojsonUtils';

interface UseGibsMapLibreLayerProps {
    map: MapLibreMap | null;
    /** Sea surface temperature (GHRSST MUR), a daily raster. */
    showSst: boolean;
    opacity?: number;
}

const SST_SOURCE_ID = 'gibs-sst';
const SST_LAYER_ID = 'gibs-sst';

function removeSst(map: MapLibreMap): void {
    // Removing from a style that is not loaded throws the same way adding does.
    if (!map.isStyleLoaded()) return;
    removeSlottedLayer(map, SST_LAYER_ID, SST_SOURCE_ID);
}

function syncSst(map: MapLibreMap, show: boolean, opacity: number): void {
    if (!show) {
        removeSst(map);
        return;
    }
    if (!map.getSource(SST_SOURCE_ID)) {
        map.addSource(SST_SOURCE_ID, {
            type: 'raster',
            tiles: [gibsTileUrl(GIBS_LAYERS.sst)],
            tileSize: 256,
            // GIBS publishes this product only to z7 and answers 400 above it, so the deepest
            // published level is overzoomed from there.
            maxzoom: gibsMatrixMaxZoom(GIBS_LAYERS.sst),
            attribution: GIBS_LAYERS.sst.attribution,
        });
    }
    ensureRasterLayer(map, { id: SST_LAYER_ID, source: SST_SOURCE_ID, slot: LAYER_SLOT.rasterModel }, { 'raster-opacity': opacity });
}

/**
 * Sea surface temperature from NASA GIBS. The tile URL asks for the layer's newest published tile,
 * so nothing has to roll over at midnight.
 */
export function useGibsMapLibreLayer({ map, showSst, opacity = 0.7 }: UseGibsMapLibreLayerProps) {
    const opacityRef = useRef(opacity);

    useEffect(() => {
        opacityRef.current = opacity;
    }, [opacity]);

    useEffect(() => {
        if (!map) return;
        const sync = () => {
            // A layer restored from the URL mounts during hydration, before the style is loaded;
            // addSource throws then, and style recovery calls this again once the style is ready.
            if (!map.isStyleLoaded()) return;
            syncSst(map, showSst, opacityRef.current);
        };
        sync();
        const stopStyleRecovery = subscribeStyleRecovery(map, sync);
        return () => {
            stopStyleRecovery();
            removeSst(map);
        };
    }, [map, showSst]);

    useEffect(() => {
        if (!map || !map.isStyleLoaded()) return;
        if (map.getLayer(SST_LAYER_ID)) map.setPaintProperty(SST_LAYER_ID, 'raster-opacity', opacity);
    }, [map, opacity]);
}
