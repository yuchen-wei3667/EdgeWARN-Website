'use client';

import { useCallback, useMemo } from 'react';
import type { NexradProduct } from '@/types';
import { buildLayerFamilies } from '@/components/UI/Panels/layerPicker/buildLayerFamilies';
import { isGoesLayerId } from '@/components/UI/Panels/layerPicker/LayerPicker';
import { fieldsForModel, getModelField } from '@edgewarn/web-utils/models';
import { getDataset, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { getNexradProductLabel } from '../../layers/nexrad/nexradProducts';
import { isMrmsProduct } from '../../layers/mrms/mrmsSource';
import { splitLayerNames, type MainLayer } from './splitLayers';

const SOURCE_NAMES = { mrms: 'MRMS', goes: 'GOES' } as const;

/** What a strip shows for a layer, named as the Map layers and Models windows name it. */
export function useSplitCatalog(products: readonly string[], modelId: ModelId, modelProduct: EnsembleProduct, stationNetwork: 'NEXRAD' | 'TDWR' = 'NEXRAD') {
    const dataset = getDataset(modelId);
    const names = useMemo(() => {
        const families = buildLayerFamilies({ products, isMrmsProduct, isGoesProduct: isGoesLayerId }).flatMap((section) => section.families);
        return splitLayerNames(families, fieldsForModel(modelId, modelProduct));
    }, [products, modelId, modelProduct]);

    /** Where a layer comes from and what it is called. */
    return useCallback((layer: MainLayer): { source: string | null; name: string | null } => {
        if (!layer) return { source: null, name: null };
        if (layer.kind === 'nexrad') return { source: stationNetwork, name: getNexradProductLabel(layer.id as NexradProduct) };
        const source = layer.kind === 'model' ? dataset.shortLabel : SOURCE_NAMES[layer.kind];
        const fallback = layer.kind === 'model' ? getModelField(layer.id)?.label : layer.kind === 'mrms' ? getMrmsProduct(layer.id)?.label : undefined;
        return { source, name: names.get(`${layer.kind}:${layer.id}`) ?? fallback ?? layer.id };
    }, [dataset.shortLabel, names, stationNetwork]);
}
