/**
 * Named constants for the sounding UI (page, Skew-T geometry, column sources and multi-model
 * comparison). The sounding science constants belong to `@edgewarn/web-utils/met`; only what the
 * website keeps — the UI and its data plumbing — lives here. Conventions follow SPC/SHARPpy; the
 * constant names below cite where each value comes from.
 */

/* Column sources: what the Open-Meteo point reader needs to build a `Column`. */
/** Series the sounding worker keeps (`ColumnCache`), keyed by model, run and snapped cell. */
export const SOUNDING_COLUMN_CACHE_SERIES = 64;
/** Variables of one `data_spatial/` file read at once. The byte source still bounds actual HTTP requests. */
export const SOUNDING_READ_CONCURRENCY = 24;
/** A column needs at least this many usable pressure levels; fewer is `unsupported`, not a thin profile. */
export const SOUNDING_MIN_LEVELS = 8;
/** Open-Meteo writes this into terrain height over open water; a cell with it is at sea level. */
export const SOUNDING_TERRAIN_NODATA_M = -900;
/** `latest.json` is reused this long: a new cycle changes it at most hourly. */
export const SOUNDING_LATEST_TTL_MS = 60_000;

/* Multi-model comparison. The request model is measured in Node against S3 (HRRR 385 requests for 189 variables,
 * IFS 129 for 64: two a variable plus a few); the ceiling is provisional until a browser and a phone are measured. */
/** Models overlaid besides the primary one. */
export const SOUNDING_COMPARE_MAX_EXTRA = 3;
/** Requests a variable costs (its header and its chunk), and the fixed few for run description, terrain and file discovery. */
export const SOUNDING_REQUESTS_PER_VARIABLE = 2;
export const SOUNDING_REQUEST_OVERHEAD = 7;
/** Fields read at each pressure level (temperature, humidity, height, two wind components) and at the surface (T, RH, two winds). */
export const SOUNDING_FIELDS_PER_LEVEL = 5;
export const SOUNDING_SURFACE_FIELDS = 4;
/** The most requests a comparison may expect to make for its cold reads before it asks the person to drop a model. */
export const SOUNDING_COMPARE_MAX_REQUESTS = 1000;

/* Skew-T background. */
/** Spacing of the isotherms, degC. */
export const SOUNDING_SKEWT_ISOTHERM_STEP_C = 10;

/** Map zoom of the `/models` link a sounding returns to. */
export const SOUNDING_RETURN_ZOOM = 8;

/* The /sounding page: behaviour, not styling. */
/** Time between steps while Space plays the valid times. */
export const SOUNDING_PLAY_MS = 1200;
/** Extra models on a phone (desktop allows `SOUNDING_COMPARE_MAX_EXTRA`). */
export const SOUNDING_COMPARE_MAX_EXTRA_PHONE = 2;
/** Nudge of the keyboard-moved storm motion handle, m/s. */
export const SOUNDING_STORM_NUDGE_MS = 1;
/** Surface edits are kept inside these bounds, degC. */
export const SOUNDING_SURFACE_EDIT_RANGE_C = { min: -60, max: 60 } as const;
