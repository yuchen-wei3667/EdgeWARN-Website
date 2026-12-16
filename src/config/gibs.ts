/**
 * NASA GIBS (Global Imagery Browse Services) raster layers, read as WMTS tiles straight from the
 * browser. GIBS answers `Access-Control-Allow-Origin: *`, so MapLibre loads the tiles with no proxy.
 *
 * Only layers that publish a current product belong here: MODIS Terra/Aqua L3 sea surface
 * temperature also exists on GIBS but stops at 2017-12-31, so it is not a live layer. GHRSST MUR is
 * the MODIS-derived SST that is still being published.
 */

import type { Colormap } from '@/types';

const GIBS_BASE_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

interface GibsLayer {
    /** Picker row id. */
    id: string;
    /** WMTS layer identifier, as it appears in the capabilities document. */
    layer: string;
    /** Matrix set whose zoom levels the tile path uses. */
    matrixSet: string;
    /** Attribution MapLibre shows for the source. */
    attribution: string;
}

export const GIBS_LAYERS = {
    sst: {
        id: 'gibs_sst',
        layer: 'GHRSST_L4_MUR_Sea_Surface_Temperature',
        matrixSet: 'GoogleMapsCompatible_Level7',
        attribution: 'SST: NASA GIBS / GHRSST MUR',
    },
} as const satisfies Record<string, GibsLayer>;

/**
 * The last zoom a `GoogleMapsCompatible_LevelN` matrix set has. Asking GIBS for a tile above it is a
 * 400, so MapLibre has to overzoom the deepest published level instead.
 */
export function gibsMatrixMaxZoom(layer: GibsLayer): number {
    const match = /_Level(\d+)$/.exec(layer.matrixSet);
    if (!match) throw new Error(`GIBS matrix set has no level suffix: ${layer.matrixSet}`);
    return Number(match[1]);
}

/**
 * A WMTS REST tile template. `{z}/{y}/{x}` is the row/col order the RESTful resource uses; MapLibre
 * substitutes them in that same order for `GoogleMapsCompatible_*` matrix sets.
 *
 * The time dimension is GIBS's `default` (newest published tile) rather than a computed date: these
 * products are published a day or more behind the clock, so a "yesterday" date can already 404 while
 * the layer's own default still resolves.
 */
export function gibsTileUrl(layer: GibsLayer): string {
    return `${GIBS_BASE_URL}/${layer.layer}/default/default/${layer.matrixSet}/{z}/{y}/{x}.png`;
}

/**
 * The colours GIBS paints into the SST tiles, taken from its own colormap
 * (`colormaps/v1.3/GHRSST_Sea_Surface_Temperature.xml`, the "Sea Surface Temperature" map) and
 * thinned from 213 bins to one stop every 1.2 °C. The legend has to match the server-rendered
 * pixels, so this mirrors that map rather than inventing a scale. GIBS clamps everything below 0 °C
 * into the first bin and above 32 °C into the last, which is why the range ends where it does.
 */
export const GIBS_SST_COLORMAP: Colormap = {
    name: 'Sea Surface Temperature',
    description: 'GHRSST MUR sea surface temperature (NASA GIBS)',
    type: 'gibs_sst',
    units: '°C',
    interpolate: true,
    range: [0, 32],
    thresholds: [
        { value: 0, rgb: [45, 0, 28] },
        { value: 1.2, rgb: [69, 1, 53] },
        { value: 2.4, rgb: [95, 3, 85] },
        { value: 3.6, rgb: [120, 6, 115] },
        { value: 4.8, rgb: [107, 8, 112] },
        { value: 6, rgb: [73, 10, 94] },
        { value: 7.2, rgb: [40, 11, 77] },
        { value: 8.4, rgb: [30, 24, 87] },
        { value: 9.6, rgb: [31, 42, 112] },
        { value: 10.8, rgb: [32, 59, 136] },
        { value: 12, rgb: [33, 78, 161] },
        { value: 13.2, rgb: [37, 103, 185] },
        { value: 14.4, rgb: [41, 130, 209] },
        { value: 15.6, rgb: [45, 156, 233] },
        { value: 16.8, rgb: [45, 174, 222] },
        { value: 18, rgb: [27, 165, 72] },
        { value: 19.2, rgb: [66, 194, 0] },
        { value: 20.4, rgb: [153, 222, 0] },
        { value: 21.6, rgb: [237, 247, 0] },
        { value: 22.8, rgb: [255, 217, 0] },
        { value: 24, rgb: [255, 175, 0] },
        { value: 25.2, rgb: [255, 131, 0] },
        { value: 26.4, rgb: [244, 98, 0] },
        { value: 27.6, rgb: [228, 69, 0] },
        { value: 28.8, rgb: [210, 42, 0] },
        { value: 30, rgb: [171, 25, 0] },
        { value: 31.2, rgb: [130, 10, 0] },
        { value: 31.8, rgb: [110, 3, 0] },
    ],
};
