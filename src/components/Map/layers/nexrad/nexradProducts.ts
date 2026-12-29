import type { Colormap, NexradProduct } from '@/types';
import { colorTableType } from '@/utils/colormaps/colorTables';
import { isTdwrSite, TDWR_LONG_RANGE_MOMENT } from '@/utils/nexrad/tdwr';
import type { VelocityDerivation } from '@/utils/nexrad/velocity';
import { findColormapByKey } from '@edgewarn/web-utils/colormap';
import { NEXRAD_FOLD_COLOR, NEXRAD_MOMENT_OF } from '@edgewarn/web-utils/nexrad';

/** The products a NEXRAD station's picker lists, one per moment. */
export const NEXRAD_PRODUCTS: NexradProduct[] = ['DBZH', 'VRADH', 'WRADH', 'PHIDP', 'RHOHV', 'ZDR'];
/** A TDWR carries no other moment, but sweeps reflectivity twice: in detail, and coarser out to long range. */
const TDWR_PRODUCTS: NexradProduct[] = ['DBZH', 'DBZHL', 'VRADH'];
/** The products that come from the velocity moment, in the order the velocity switch shows them. */
export const NEXRAD_VELOCITY_PRODUCTS = ['VRADH', 'SRV', 'AZSHR'] as const satisfies readonly NexradProduct[];
export type NexradVelocityProduct = (typeof NEXRAD_VELOCITY_PRODUCTS)[number];

const isVelocityProduct = (product: NexradProduct): product is NexradVelocityProduct =>
    (NEXRAD_VELOCITY_PRODUCTS as readonly NexradProduct[]).includes(product);

/** The picker entry a product belongs to. */
export const nexradProductGroup = (product: NexradProduct): NexradProduct => (isVelocityProduct(product) ? 'VRADH' : product);

/** The products a station's picker lists. */
export const stationProducts = (siteId: string): readonly NexradProduct[] => (isTdwrSite(siteId) ? TDWR_PRODUCTS : NEXRAD_PRODUCTS);

/** Whether a station has the product `product` names (a link may name anything). Both networks have what is computed from velocity. */
export const isStationProduct = (siteId: string, product: string): product is NexradProduct =>
    stationProducts(siteId).includes(nexradProductGroup(product as NexradProduct));

/** The moment a product is read from. */
export const nexradMomentOf = (product: NexradProduct): string =>
    (product === 'DBZHL' ? TDWR_LONG_RANGE_MOMENT : NEXRAD_MOMENT_OF[isVelocityProduct(product) ? 'VRADH' : product]);

/**
 * What the worker makes of the product's cut. Storm-relative velocity is the dealiased cut with the storm motion taken
 * off as it is drawn, so it shares its frames with dealiased velocity. Only plain velocity can be shown folded.
 */
export function nexradDerivationOf(product: NexradProduct, dealias: boolean): VelocityDerivation | undefined {
    if (product === 'AZSHR') return 'shear';
    return product === 'SRV' || (product === 'VRADH' && dealias) ? 'dealias' : undefined;
}

/** Products with values on both sides of zero: past the low end of their scale they keep its last colour instead of vanishing. */
export const isSignedNexradProduct = isVelocityProduct;

/** Colour of range-folded gates; null hides them. */
export const nexradFoldColor = (product: NexradProduct): readonly [number, number, number] | null =>
    (product === 'VRADH' || product === 'SRV' ? NEXRAD_FOLD_COLOR.VRADH ?? null : null);

/** The product whose colour table draws this one: storm-relative velocity uses velocity's, long-range reflectivity uses reflectivity's. */
export const nexradColorProduct = (product: NexradProduct): Exclude<NexradProduct, 'SRV' | 'DBZHL'> =>
    (product === 'SRV' ? 'VRADH' : product === 'DBZHL' ? 'DBZH' : product);

const NEXRAD_PRODUCT_LABELS: Record<NexradProduct, string> = {
    DBZH: 'Reflectivity',
    DBZHL: 'Long-Range Reflectivity',
    VRADH: 'Radial Velocity',
    SRV: 'Storm-Relative Velocity',
    AZSHR: 'Azimuthal Shear',
    WRADH: 'Spectrum Width',
    PHIDP: 'Differential Phase',
    RHOHV: 'Correlation Coeff.',
    ZDR: 'Differential Reflectivity',
};

export const NEXRAD_PRODUCT_UNITS: Record<NexradProduct, string> = {
    DBZH: 'dBZ',
    DBZHL: 'dBZ',
    VRADH: 'm/s',
    SRV: 'm/s',
    AZSHR: '0.001/s',
    WRADH: 'm/s',
    PHIDP: 'deg',
    RHOHV: '',
    ZDR: 'dB',
};

export function getNexradProductLabel(product: NexradProduct): string {
    return NEXRAD_PRODUCT_LABELS[product] ?? product;
}

function getNexradColormapKey(product: NexradProduct): string {
    if (product === 'AZSHR') return 'AzShearDiverging';
    return product === 'DBZH' ? 'NWS_Reflectivity' : product;
}

/** The product's imported colour table or range when there is one, else its bundled colormap. */
export function resolveNexradColormap(product: NexradProduct, colormaps: Colormap[]): Colormap | null {
    const source = nexradColorProduct(product);
    const colormap = findColormapByKey(colormaps, colorTableType('nexrad', source)) ?? findColormapByKey(colormaps, getNexradColormapKey(source));
    if (!colormap) return null;
    if (product === 'SRV') return { ...colormap, name: product, description: getNexradProductLabel(product) };
    // An imported table is drawn as it is.
    return product === 'AZSHR' && colormap.type === getNexradColormapKey(product) ? stationShearColormap(colormap) : colormap;
}

/** Shear weaker than this (10^-3 /s) is the noise of a single radar, not rotation: it is left clear. */
const SHEAR_CLEAR_BELOW = 3;

/** The MRMS shear colours for one station's shear, clear where only noise is left. The hover readout still gives every value. */
const stationShearColormap = (colormap: Colormap): Colormap => ({
    ...colormap,
    name: 'Az shear',
    description: getNexradProductLabel('AZSHR'),
    // Colours step up at their value, so a stop colours what lies between it and the next one. The legend has no alpha: black there.
    thresholds: colormap.thresholds.map((stop) => (stop.value >= -SHEAR_CLEAR_BELOW && stop.value < SHEAR_CLEAR_BELOW
        ? { ...stop, rgb: [0, 0, 0], alpha: 0 } : stop)),
});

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
