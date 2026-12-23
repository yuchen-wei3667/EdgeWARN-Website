import type { Colormap, NexradProduct } from '@/types';
import { colorTableType } from '@/utils/colormaps/colorTables';
import { isTdwrSite, TDWR_LONG_RANGE_MOMENT } from '@/utils/nexrad/tdwr';
import { findColormapByKey } from '@edgewarn/web-utils/colormap';
import { NEXRAD_FOLD_COLOR, NEXRAD_MOMENT_OF } from '@edgewarn/web-utils/nexrad';

const NEXRAD_PRODUCTS: NexradProduct[] = ['DBZH', 'VRADH', 'WRADH', 'PHIDP', 'RHOHV', 'ZDR'];
/** A TDWR carries no other moment, but sweeps reflectivity twice: in detail, and coarser out to long range. */
const TDWR_PRODUCTS: NexradProduct[] = ['DBZH', 'DBZHL', 'VRADH'];

/** The products a station's picker lists. */
export const stationProducts = (siteId: string): readonly NexradProduct[] => (isTdwrSite(siteId) ? TDWR_PRODUCTS : NEXRAD_PRODUCTS);

/** Whether a station has the product `product` names (a link may name anything). */
export const isStationProduct = (siteId: string, product: string): product is NexradProduct => stationProducts(siteId).includes(product as NexradProduct);

/** The moment a product is read from. */
export const nexradMomentOf = (product: NexradProduct): string => (product === 'DBZHL' ? TDWR_LONG_RANGE_MOMENT : NEXRAD_MOMENT_OF[product]);

/** The product whose colour table draws this one: long-range reflectivity uses reflectivity's. */
export const nexradColorProduct = (product: NexradProduct): Exclude<NexradProduct, 'DBZHL'> => (product === 'DBZHL' ? 'DBZH' : product);

/** Colour of range-folded gates; null hides them. */
export const nexradFoldColor = (product: NexradProduct): readonly [number, number, number] | null => NEXRAD_FOLD_COLOR[nexradColorProduct(product)] ?? null;

const NEXRAD_PRODUCT_LABELS: Record<NexradProduct, string> = {
    DBZH: 'Reflectivity',
    DBZHL: 'Long-Range Reflectivity',
    VRADH: 'Radial Velocity',
    WRADH: 'Spectrum Width',
    PHIDP: 'Differential Phase',
    RHOHV: 'Correlation Coeff.',
    ZDR: 'Differential Reflectivity',
};

export const NEXRAD_PRODUCT_UNITS: Record<NexradProduct, string> = {
    DBZH: 'dBZ',
    DBZHL: 'dBZ',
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
    const source = nexradColorProduct(product);
    return findColormapByKey(colormaps, colorTableType('nexrad', source)) ?? findColormapByKey(colormaps, getNexradColormapKey(source));
}

export function createFallbackNexradColormap(product: NexradProduct): Colormap {
    if (nexradColorProduct(product) === 'DBZH') {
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
