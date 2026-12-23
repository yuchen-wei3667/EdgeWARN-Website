'use client';

import { useEffect, useRef, useState } from 'react';
import type { LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';

export function useVisibleLayerOrder(
    layers: LayerStateManager,
    activeLayers: Record<string, LayerState>
) {
    const prevVisibleLayersRef = useRef<Set<string>>(new Set());
    const [visibleLayersOrder, setVisibleLayersOrder] = useState<string[]>([]);

    useEffect(() => {
        const currentVisible = new Set<string>();
        if (layers.activeGoesProductId) currentVisible.add(layers.activeGoesProductId);
        if (layers.activeModelField) currentVisible.add(layers.activeModelField);
        // One entry for both station networks: only one station is open at a time.
        if (layers.showNexradRadar || layers.showTdwrRadar) currentVisible.add('nexrad_station_radar');
        if (layers.showCoCoRaHS) currentVisible.add('cocorahs');
        if (layers.showSpcStormReports) currentVisible.add('spc_storm_reports');
        if (layers.showNOHRSCDepth) currentVisible.add('nohrsc_depth');
        if (layers.showNOHRSCSWE) currentVisible.add('nohrsc_swe');
        Object.keys(activeLayers).forEach(k => {
            if (activeLayers[k].visible) currentVisible.add(k);
        });

        setVisibleLayersOrder(prev => {
            let changed = false;
            const newOrder = prev.filter(layer => {
                if (!currentVisible.has(layer)) {
                    changed = true;
                    return false;
                }
                return true;
            });
            for (const layer of currentVisible) {
                if (!prevVisibleLayersRef.current.has(layer)) {
                    newOrder.push(layer);
                    changed = true;
                }
            }
            return changed ? newOrder : prev;
        });

        prevVisibleLayersRef.current = currentVisible;
    }, [
        activeLayers,
        layers.activeGoesProductId,
        layers.activeModelField,
        layers.showNexradRadar,
        layers.showTdwrRadar,
        layers.showCoCoRaHS,
        layers.showNOHRSCDepth,
        layers.showNOHRSCSWE,
        layers.showSpcStormReports,
    ]);

    return visibleLayersOrder;
}
