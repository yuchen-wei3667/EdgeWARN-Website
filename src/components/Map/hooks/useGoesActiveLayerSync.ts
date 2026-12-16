'use client';

import { useEffect, type Dispatch, type SetStateAction } from 'react';
import type { LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import { GOES_PRODUCTS, GOES_RGB_PRODUCTS } from '@edgewarn/web-utils/goes';

/** The layer list with only `activeId` of the GOES products visible (at `opacity`); `previous` itself when nothing changes. */
export function withActiveGoes(previous: Record<string, LayerState>, activeId: string | null, opacity: number): Record<string, LayerState> {
    let changed = false;
    const next = { ...previous };
    for (const id of [...GOES_PRODUCTS, ...GOES_RGB_PRODUCTS]) {
        if (id !== activeId && next[id]?.visible) {
            next[id] = { ...next[id], visible: false };
            changed = true;
        }
    }
    const active = activeId ? next[activeId] : undefined;
    if (activeId && active && (!active.visible || active.opacity !== opacity)) {
        next[activeId] = { ...active, visible: true, opacity };
        changed = true;
    }
    return changed ? next : previous;
}

export function useGoesActiveLayerSync(
    layers: LayerStateManager,
    activeLayers: Record<string, LayerState>,
    setActiveLayers: Dispatch<SetStateAction<Record<string, LayerState>>>
) {
    // A `?goes=` link sets the product before the layer list has loaded; the sync runs again once its entry exists,
    // or the legend would name the band while no imagery is drawn.
    const entryReady = Boolean(layers.activeGoesProductId && activeLayers[layers.activeGoesProductId]);
    useEffect(() => {
        setActiveLayers((previous) => withActiveGoes(previous, layers.activeGoesProductId, layers.goesOpacity));
    }, [layers.activeGoesProductId, layers.goesOpacity, entryReady, setActiveLayers]);
}
