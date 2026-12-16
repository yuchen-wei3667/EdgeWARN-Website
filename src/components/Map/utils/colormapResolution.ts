import type { Colormap } from '@/types';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { GOES_PRODUCTS } from '@edgewarn/web-utils/goes';
import { colorTableType, isColorTableColormap } from '@/utils/colormaps/colorTables';
import { findColormapByKey, normalizeColormapKey } from '@edgewarn/web-utils/colormap';

export function isGoesProduct(productId: string): productId is typeof GOES_PRODUCTS[number] {
    return GOES_PRODUCTS.includes(productId as typeof GOES_PRODUCTS[number]);
}

/**
 * An exact key (as written, then case- and punctuation-blind) always wins. Only when none matches does a
 * substring match decide, and then the longest overlapping key does, so `MRMS_QPELong` finds its own
 * colormap rather than the first one containing "QPE", and `DifferentialReflectivity` is never "reflectivity".
 */
function findColormapByHint(colormaps: Colormap[], hint: string): Colormap | null {
    const exact = findColormapByKey(colormaps, hint);
    if (exact) return exact;
    const normalizedHint = normalizeColormapKey(hint);
    if (!normalizedHint) return null;

    let best: Colormap | null = null;
    let bestLength = 0;
    for (const colormap of colormaps) {
        if (isColorTableColormap(colormap)) continue;
        for (const key of [normalizeColormapKey(colormap.type), normalizeColormapKey(colormap.name)]) {
            if (!key || !(key.includes(normalizedHint) || normalizedHint.includes(key))) continue;
            const overlap = Math.min(key.length, normalizedHint.length);
            if (overlap > bestLength) {
                best = colormap;
                bestLength = overlap;
            }
        }
    }
    return best;
}

function inferColormapHint(productId: string): string | null {
    const normalizedProduct = normalizeColormapKey(productId);

    if (
        normalizedProduct.includes('reflect') ||
        normalizedProduct.includes('compref') ||
        normalizedProduct.includes('rala') ||
        normalizedProduct.includes('ref0c') ||
        normalizedProduct.includes('refm5c') ||
        normalizedProduct.includes('refm15c')
    ) {
        return 'reflectivity';
    }

    if (normalizedProduct.includes('echotop')) {
        return 'EchoTops';
    }

    if (normalizedProduct.includes('preciprate')) {
        return 'PrecipitationRate';
    }

    if (normalizedProduct.includes('qpe')) {
        return 'QPE';
    }

    if (
        normalizedProduct.includes('vildensity') ||
        normalizedProduct === 'vil-density'
    ) {
        return 'VILDensity';
    }

    if (
        normalizedProduct.includes('mrmsvil') ||
        normalizedProduct.includes('mrmsvii') ||
        normalizedProduct === 'vil' ||
        normalizedProduct === 'vii'
    ) {
        return 'VIL/VII';
    }

    if (normalizedProduct.includes('mrmsmesh') || normalizedProduct === 'mesh') {
        return 'MESH';
    }

    if (normalizedProduct.includes('azshear') || normalizedProduct.includes('rotation')) {
        return 'AzShear';
    }

    return null;
}

function resolveGoesColormapHint(productId: string): string | null {
    if (!isGoesProduct(productId)) {
        return null;
    }

    const abiChannelMatch = productId.match(/^GOES_ABI_C(\d{2})_(?:Reflectance|BrightnessTemp)$/);
    if (!abiChannelMatch) {
        return null;
    }

    const channelNumber = Number.parseInt(abiChannelMatch[1], 10);
    if (!Number.isFinite(channelNumber)) {
        return null;
    }

    if (channelNumber >= 1 && channelNumber <= 6) {
        return 'GOES_RGB_Raw';
    }

    if (channelNumber >= 13 && channelNumber <= 15) {
        return 'GOES_IR';
    }

    return `GOES_ABI_C${abiChannelMatch[1]}`;
}

export function resolveProductColormap(productId: string, colormaps: Colormap[]): Colormap | null {
    if (colormaps.length === 0) return null;

    const imported = colormaps.find((colormap) => colormap.type === colorTableType('mrms', productId));
    if (imported) return imported;

    const goesHint = resolveGoesColormapHint(productId);
    if (goesHint) {
        const fromGoesHint = findColormapByHint(colormaps, goesHint);
        if (fromGoesHint) return fromGoesHint;
    }

    const catalogType = getMrmsProduct(productId)?.colormap;
    if (catalogType) {
        const fromCatalog = findColormapByHint(colormaps, catalogType);
        if (fromCatalog) return fromCatalog;
    }

    const inferredHint = inferColormapHint(productId);
    if (inferredHint) {
        const fromInferredHint = findColormapByHint(colormaps, inferredHint);
        if (fromInferredHint) return fromInferredHint;
    }

    return findColormapByHint(colormaps, productId);
}
