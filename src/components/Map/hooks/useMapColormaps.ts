'use client';

import { useMemo, useState } from 'react';
import type { Colormap, LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import { GIBS_SST_COLORMAP } from '@/config/gibs';
import { STORMPROB_COLORMAP, STORMPROB_PRODUCT_ID } from '@/config/stormProb';
import { resolveProductColormap } from '../utils/colormapResolution';
import { orderLegendLayers } from '../utils/legendOrder';

interface UseMapColormapsProps {
    layers: LayerStateManager;
    activeLayers: Record<string, LayerState>;
    colormaps: Colormap[];
    /** The active model field's colormap in display units, if a model field is on. */
    modelColormap: Colormap | null;
    nexradActiveColormap: Colormap | null;
    visibleLayersOrder: string[];
    radarReadyProducts: string[];
}

export function useMapColormaps({
    layers,
    activeLayers,
    colormaps,
    modelColormap,
    nexradActiveColormap,
    visibleLayersOrder,
    radarReadyProducts,
}: UseMapColormapsProps) {
    const [colormapIndex, setColormapIndex] = useState(0);

    const availableColormaps = useMemo(() => {
        const list: Colormap[] = [];
        const layerColormapMap = new Map<string, Colormap>();
        const unresolvedProducts: string[] = [];

        if (layers.activeModelField && modelColormap) {
            layerColormapMap.set(layers.activeModelField, modelColormap);
        }

        // Set only while a station (NEXRAD or TDWR) is open.
        if (nexradActiveColormap) {
            layerColormapMap.set('nexrad_station_radar', nexradActiveColormap);
        }

        const visibleProducts = Object.keys(activeLayers).filter(k => activeLayers[k].visible);
        if (visibleProducts.length > 0 && colormaps.length > 0) {
            visibleProducts.forEach(prod => {
                const found = resolveProductColormap(prod, colormaps);

                if (found) {
                    layerColormapMap.set(prod, found);
                } else {
                    unresolvedProducts.push(prod);
                }
            });
        }

        if (layers.showNOHRSCDepth) {
            layerColormapMap.set('nohrsc_depth', {
                name: 'Snow Depth',
                description: 'NOHRSC Snow Depth Analysis',
                type: 'nohrsc_depth',
                units: 'in',
                interpolate: false,
                uniformBlocks: true,
                range: [0, 400],
                thresholds: [
                    { value: 0, rgb: [190, 190, 190] },
                    { value: 0.39, rgb: [115, 223, 255] },
                    { value: 2.0, rgb: [0, 169, 230] },
                    { value: 3.9, rgb: [0, 77, 168] },
                    { value: 9.8, rgb: [0, 38, 115] },
                    { value: 19.7, rgb: [76, 0, 115] },
                    { value: 39.4, rgb: [132, 0, 168] },
                    { value: 59.1, rgb: [168, 0, 132] },
                    { value: 98.4, rgb: [115, 0, 76] },
                    { value: 196.9, rgb: [76, 0, 38] },
                    { value: 295.3, rgb: [38, 0, 19] },
                    { value: 393.7, rgb: [0, 0, 0] },
                ],
            });
        }

        if (layers.showNOHRSCSWE) {
            layerColormapMap.set('nohrsc_swe', {
                name: 'Snow Water Equivalent',
                description: 'NOHRSC Snow Water Equivalent Analysis',
                type: 'nohrsc_swe',
                units: 'in',
                interpolate: false,
                uniformBlocks: true,
                range: [0, 10],
                thresholds: [
                    { value: 0, rgb: [190, 190, 190] },
                    { value: 0.04, rgb: [255, 255, 190] },
                    { value: 0.2, rgb: [255, 235, 190] },
                    { value: 0.39, rgb: [255, 211, 127] },
                    { value: 0.98, rgb: [255, 170, 0] },
                    { value: 1.97, rgb: [230, 115, 0] },
                    { value: 3.94, rgb: [168, 56, 0] },
                    { value: 5.91, rgb: [115, 38, 0] },
                ],
            });
        }

        if (layers.showGibsSst) {
            layerColormapMap.set('gibs_sst', GIBS_SST_COLORMAP);
        }

        if (layers.showStormProb && layers.stormProbAvailable) {
            layerColormapMap.set(STORMPROB_PRODUCT_ID, STORMPROB_COLORMAP);
        }

        // Topmost drawn layer first, so the legend names what the eye sees (a model field over MRMS wins).
        for (const layer of orderLegendLayers(visibleLayersOrder, Array.from(layerColormapMap.keys()), layers.activeModelField ?? null)) {
            const cm = layerColormapMap.get(layer);
            if (cm) list.push(cm);
        }

        if (visibleProducts.length > 0 && colormaps.length === 0) {
            console.warn('[useMapColormaps] Visible products have no colormaps loaded', {
                visibleProducts,
            });
        } else if (unresolvedProducts.length > 0) {
            console.warn('[useMapColormaps] Unable to resolve colormaps for visible products', {
                unresolvedProducts,
                availableTypes: colormaps.map((colormap) => colormap.type),
                availableNames: colormaps.map((colormap) => colormap.name),
            });
        }

        return list;
    }, [activeLayers, layers.activeModelField, modelColormap, colormaps, layers.showNOHRSCDepth, layers.showNOHRSCSWE, layers.showGibsSst, layers.showStormProb, layers.stormProbAvailable, nexradActiveColormap, visibleLayersOrder]);

    const activeColormap = availableColormaps.length > 0
        ? availableColormaps[colormapIndex % availableColormaps.length]
        : null;

    const visibleLayerData = useMemo(() => {
        const entries: Array<{
            productId: string;
            colormap: Colormap;
        }> = [];

        const visibleProducts = Object.keys(activeLayers).filter(k => activeLayers[k].visible);

        for (const productId of visibleProducts) {
            if (!radarReadyProducts.includes(productId)) continue;

            const colormap = resolveProductColormap(productId, colormaps);

            if (colormap) {
                entries.push({ productId, colormap });
            }
        }

        // GIBS SST has no catalog product id or raw grid; its colormap drives the legend and the
        // cursor readout through the tile pixel.
        if (layers.showGibsSst) {
            entries.push({ productId: 'gibs_sst', colormap: GIBS_SST_COLORMAP });
        }

        // StormProb's readout comes from the decoded field, through the raw value resolver.
        if (layers.showStormProb && layers.stormProbAvailable) {
            entries.push({ productId: STORMPROB_PRODUCT_ID, colormap: STORMPROB_COLORMAP });
        }

        return entries;
    }, [activeLayers, colormaps, radarReadyProducts, layers.showGibsSst, layers.showStormProb, layers.stormProbAvailable]);

    return {
        activeColormap,
        availableColormaps,
        colormapIndex,
        setColormapIndex,
        visibleLayerData,
    };
}
