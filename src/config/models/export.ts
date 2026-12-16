/**
 * Constants for the `/models` Export studio (still images and videos made in the browser). Region bounds are
 * [west, south, east, north] in degrees; an east below west crosses the antimeridian. "Model domain" is not a
 * preset here: it comes from the dataset's `capabilities.bounds`.
 */

export type ExportBounds = readonly [number, number, number, number];

export const EXPORT_SIZES = [
    { id: 'landscape', label: '1920 × 1080', width: 1920, height: 1080 },
    { id: 'portrait', label: '1080 × 1350', width: 1080, height: 1350 },
    { id: 'story', label: '1080 × 1920', width: 1080, height: 1920 },
    { id: 'square', label: '1080 × 1080', width: 1080, height: 1080 },
] as const;
export type ExportSizeId = (typeof EXPORT_SIZES)[number]['id'];

export const EXPORT_REGION_GROUPS = [
    { id: 'us', label: 'United States' },
    { id: 'world', label: 'World' },
] as const;
type ExportRegionGroupId = (typeof EXPORT_REGION_GROUPS)[number]['id'];

export const EXPORT_REGIONS = [
    { id: 'conus', group: 'us', label: 'CONUS', bounds: [-125, 24, -66, 50] },
    { id: 'northeast', group: 'us', label: 'Northeast', bounds: [-82, 37, -66, 48] },
    { id: 'southeast', group: 'us', label: 'Southeast', bounds: [-92, 24, -75, 37] },
    { id: 'midwest', group: 'us', label: 'Midwest', bounds: [-98, 36, -80, 49.5] },
    { id: 'plains', group: 'us', label: 'Great Plains', bounds: [-106, 30, -92, 49] },
    { id: 'south-central', group: 'us', label: 'South Central', bounds: [-104, 25, -88, 38] },
    { id: 'northwest', group: 'us', label: 'Northwest', bounds: [-125, 41, -110, 49.5] },
    { id: 'southwest', group: 'us', label: 'Southwest', bounds: [-125, 31, -102, 42] },
    { id: 'alaska', group: 'us', label: 'Alaska', bounds: [-170, 51, -129, 72] },
    { id: 'hawaii', group: 'us', label: 'Hawaii', bounds: [-161, 18, -154, 23] },
    { id: 'global', group: 'world', label: 'Global', bounds: [-180, -90, 180, 90] },
    { id: 'north-atlantic', group: 'world', label: 'North Atlantic', bounds: [-80, 10, -10, 60] },
    { id: 'north-pacific', group: 'world', label: 'North Pacific', bounds: [120, 10, -100, 60] },
    { id: 'europe', group: 'world', label: 'Europe', bounds: [-25, 34, 45, 72] },
    { id: 'asia', group: 'world', label: 'Asia', bounds: [60, 0, 150, 60] },
    { id: 'africa', group: 'world', label: 'Africa', bounds: [-20, -36, 55, 38] },
    { id: 'south-america', group: 'world', label: 'South America', bounds: [-85, -57, -33, 14] },
    { id: 'oceania', group: 'world', label: 'Oceania', bounds: [110, -48, 180, -8] },
    { id: 'arctic', group: 'world', label: 'Arctic', bounds: [-180, 60, 180, 90] },
    { id: 'antarctica', group: 'world', label: 'Antarctica', bounds: [-180, -90, 180, -60] },
] as const satisfies readonly { id: string; group: ExportRegionGroupId; label: string; bounds: ExportBounds }[];
export type ExportRegionId = (typeof EXPORT_REGIONS)[number]['id'];

export const EXPORT_LIMITS = {
    maxFrames: 240,
    fpsChoices: [4, 6, 8, 12] as const,
    defaultFps: 6,
    /** Frames loaded ahead of the one being captured; matches the viewer's playback preload. */
    preloadAhead: 6,
    /** How long a finished export is kept in memory before it is discarded, ms. */
    resultTtlMs: 30 * 60_000,
    /** Mercator is used only while the region stays inside this latitude, in degrees. */
    mercatorMaxLat: 70,
    /** Longest longitude span, in degrees, still drawn in Mercator. */
    mercatorMaxLonSpan: 180,
    /** Share of the output kept clear around a globe region. */
    globePadding: 0.06,
} as const;

/**
 * Burn-in layout for the canvas compositor. Lengths are shares of the output's short side so every size preset
 * keeps the same proportions; these are canvas drawing constants, not CSS.
 */
export const EXPORT_BURN_IN = {
    margin: 0.03,
    /** The one header line: title and units on the left, valid time on the right. */
    headerSize: 0.024,
    /** A comparison's single header line shrinks to fit, but no smaller than this share of `headerSize`; past it the title is cut. */
    inlineMinScale: 0.55,
    /** Width over height from which a single model's valid and init times also sit on the title line (1920 × 1080 is 1.78, 1080 × 1080 is 1). */
    oneLineAspect: 1.5,
    /** The valid and init rows under the title. */
    metaSize: 0.02,
    colorbarHeight: 0.014,
    /** Width of a tick mark under the colorbar, as a share of the short side. */
    tickMarkWidth: 0.0015,
    /** Length of a tick mark, as a share of the gap between the bar and its labels. */
    tickMarkLength: 0.7,
    tickSize: 0.018,
    creditSize: 0.015,
    /** Gap between stacked lines, as a share of the line's font size. */
    lineGap: 0.35,
    /** Space above and below a band's contents, as a share of its font size. */
    bandPad: 0.45,
    /** Tick labels kept at least this many font sizes apart. */
    tickSpacing: 3.5,
    /** Vertical padding of the credit plate on the map, as a share of its horizontal padding. */
    creditPlatePad: 0.6,
    colors: {
        /** The data credit's plate over the map. */
        plate: 'rgba(8, 12, 20, 0.72)',
        /** Opaque: the map sits between the bands, never under them. */
        band: 'rgb(8, 12, 20)',
        text: '#f4f6fa',
        muted: '#b4bccb',
        tick: 'rgba(244, 246, 250, 0.85)',
    },
    font: 'Sora, system-ui, sans-serif',
    titleWeight: 600,
    bodyWeight: 400,
    /** The logo on a transparent background, drawn bottom left on the map, and its side as a share of the short side. */
    logoSrc: '/assets/EdgeWARN-2026-transparent.png',
    logoSize: 0.09,
} as const;

/** Image files the export can save, with the `toBlob` quality (omitted for lossless PNG). The first is the default. */
export const EXPORT_IMAGE_FORMATS = [
    { id: 'png', mime: 'image/png', ext: 'png', label: 'PNG' },
    { id: 'jpeg', mime: 'image/jpeg', ext: 'jpg', label: 'JPEG', quality: 0.92 },
    { id: 'webp', mime: 'image/webp', ext: 'webp', label: 'WebP', quality: 0.92 },
] as const satisfies readonly { id: string; mime: string; ext: string; label: string; quality?: number }[];
export type ExportImageFormat = (typeof EXPORT_IMAGE_FORMATS)[number]['id'];

/** Video containers the export can save. The first is the default. */
export const EXPORT_VIDEO_FORMATS = ['mp4', 'webm'] as const;
export type ExportVideoFormat = (typeof EXPORT_VIDEO_FORMATS)[number];

export type ExportFormat = ExportImageFormat | ExportVideoFormat;
