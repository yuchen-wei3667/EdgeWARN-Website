/**
 * Settings of the map's time-following observation overlays. Colours here are canvas and MapLibre paint
 * colours, so they live in TypeScript.
 */

/** Station plot drawing, in CSS pixels: the sky circle's radius and the box two plots may not share. */
export const STATION_PLOT_GEOMETRY = {
    radius: 6,
    /** Footprint used for thinning: the texts left and right of the circle and the rows above and below. */
    width: 64,
    height: 40,
    barbLength: 22,
    featherLength: 9,
    featherSpacing: 4,
    fontPx: 10,
    weatherFontPx: 8,
    /** Plots this far outside the view still count, so a plot entering the edge does not pop in. */
    marginPx: 32,
} as const;

/** Station plot colours: the conventional red temperature and green dewpoint, light ink on a dark halo. */
export const STATION_PLOT_COLORS = {
    ink: '#e2e8f0',
    temperature: '#f87171',
    dewpoint: '#4ade80',
    weather: '#f0abfc',
    halo: 'rgba(6, 12, 26, 0.85)',
} as const;

/** The METAR hour drawn is the newest one at or before the map time, and no older than this. */
export const STATION_PLOT_MAX_AGE_MS = 90 * 60 * 1000;

/** Storm reports shown are those of this long up to the map time; older ones fade toward the start. */
export const STORM_REPORT_WINDOW_MS = 60 * 60 * 1000;
/** Reports are fetched and cached in UTC blocks of this length, so stepping through frames reuses them. */
export const STORM_REPORT_BLOCK_MS = 3 * 60 * 60 * 1000;
/** A block that reaches the present is fetched again after this long. */
export const STORM_REPORT_LIVE_TTL_MS = 3 * 60 * 1000;
/** Report dot colours by kind, the same as the SPC report layer's. Floods draw as other. */
export const STORM_REPORT_COLORS = {
    tornado: '#ef4444',
    hail: '#16a34a',
    wind: '#2563eb',
    other: '#64748b',
} as const;
/** Opacity of a report at the start of the window; one at the map time is fully opaque. */
export const STORM_REPORT_MIN_OPACITY = 0.35;

/** Lightning shown is that of this long up to the map time; older flashes fade toward the start. */
export const LIGHTNING_WINDOW_MS = 5 * 60 * 1000;
/** The window is listed again this often, for files published since. */
export const LIGHTNING_REFRESH_MS = 30 * 1000;
/** One MRMS NLDN file counts the cloud-to-ground strikes of the minute up to its time. */
export const LIGHTNING_NLDN_PRODUCT = 'NLDN_CG_001min_AvgDensity_00.00';
/**
 * Both GOES see much of the same ground, so each flash is taken from one of them: GOES-East's between these
 * longitudes (the western one is halfway between the satellites), GOES-West's everywhere else.
 */
export const GLM_EAST_LONGITUDES = { west: -106.2, east: 30 } as const;
/** Flash bolt colours by source: GLM total lightning, NLDN cloud-to-ground. */
export const LIGHTNING_COLORS = { glm: '#fde047', nldn: '#fb7185', glmStroke: '#713f12', nldnStroke: '#ffffff' } as const;
/** Opacity of a flash at the start of the window; one at the map time is fully opaque. */
export const LIGHTNING_MIN_OPACITY = 0.3;

/** Replayed warning polygons are fetched and cached in UTC blocks of this length. */
export const WARNING_REPLAY_BLOCK_MS = 3 * 60 * 60 * 1000;
/** Verification reads reports over the shown warnings' spans, never more than this much time. */
export const WARNING_VERIFY_MAX_SPAN_MS = 12 * 60 * 60 * 1000;
/** Replayed polygons are filled faintly so radar under them stays readable. */
export const WARNING_REPLAY_FILL_OPACITY = 0.12;
