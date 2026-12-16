import type { Colormap, NexradProduct } from '@/types';
import { colorTableType } from '@/utils/colormaps/colorTables';
import { findColormapByKey } from '@edgewarn/web-utils/colormap';

export const NEXRAD_PRODUCTS: NexradProduct[] = ['DBZH', 'VRADH', 'WRADH', 'PHIDP', 'RHOHV', 'ZDR'];

const NEXRAD_PRODUCT_LABELS: Record<NexradProduct, string> = {
    DBZH: 'Reflectivity',
    VRADH: 'Radial Velocity',
    WRADH: 'Spectrum Width',
    PHIDP: 'Differential Phase',
    RHOHV: 'Correlation Coeff.',
    ZDR: 'Differential Reflectivity',
};

export const NEXRAD_PRODUCT_UNITS: Record<NexradProduct, string> = {
    DBZH: 'dBZ',
    VRADH: 'm/s',
    WRADH: 'm/s',
    PHIDP: 'deg',
    RHOHV: '',
    ZDR: 'dB',
};

export function getNexradProductLabel(product: NexradProduct): string {
    return NEXRAD_PRODUCT_LABELS[product] ?? product;
}

function getNexradColormapKey(product: NexradProduct): string {
    return product === 'DBZH' ? 'NWS_Reflectivity' : product;
}

/** The product's imported colour table or range when there is one, else its bundled colormap. */
export function resolveNexradColormap(product: NexradProduct, colormaps: Colormap[]): Colormap | null {
    return findColormapByKey(colormaps, colorTableType('nexrad', product)) ?? findColormapByKey(colormaps, getNexradColormapKey(product));
}

export function createFallbackNexradColormap(product: NexradProduct): Colormap {
    if (product === 'DBZH') {
        return {
            name: 'NEXRAD Reflectivity',
            description: 'Fallback NEXRAD reflectivity colormap',
            type: 'nexrad_dbzh_fallback',
            units: 'dBZ',
            range: [-20, 80],
            interpolate: false,
            thresholds: [
                { value: -20, rgb: [4, 233, 231] },
                { value: 5, rgb: [1, 159, 244] },
                { value: 20, rgb: [3, 0, 244] },
                { value: 35, rgb: [2, 253, 2] },
                { value: 45, rgb: [253, 248, 2] },
                { value: 55, rgb: [253, 149, 0] },
                { value: 65, rgb: [253, 0, 0] },
                { value: 75, rgb: [212, 0, 212] },
            ],
        };
    }

    return {
        name: `${product} Fallback`,
        description: `Fallback ${getNexradProductLabel(product)} colormap`,
        type: `nexrad_${product.toLowerCase()}_fallback`,
        units: NEXRAD_PRODUCT_UNITS[product],
        range: product === 'RHOHV' ? [0, 1] : [-40, 40],
        interpolate: true,
        thresholds: [
            { value: product === 'RHOHV' ? 0 : -40, rgb: [49, 54, 149] },
            { value: product === 'RHOHV' ? 0.25 : -20, rgb: [69, 117, 180] },
            { value: product === 'RHOHV' ? 0.5 : 0, rgb: [255, 255, 191] },
            { value: product === 'RHOHV' ? 0.75 : 20, rgb: [252, 141, 89] },
            { value: product === 'RHOHV' ? 1 : 40, rgb: [165, 0, 38] },
        ],
    };
}

export function getNexradValueRange(product: NexradProduct, colormap: Colormap | null): [number, number] {
    if (colormap) return colormap.range;
    return createFallbackNexradColormap(product).range;
}
