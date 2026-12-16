/** Limits and budgets for the radar volume tools (vertical profile and 3D view). */

const MB = 1024 * 1024;

/** Longest line, in miles. */
export const VOLUME_MAX_MILES = 96;
/** Longest side of the 3D box, in miles. */
export const VOLUME_MAX_BOX_MILES = 96;
const VOLUME_MILES_TO_METERS = 1609.344;
export const VOLUME_MAX_METERS = VOLUME_MAX_MILES * VOLUME_MILES_TO_METERS;
export const VOLUME_MAX_BOX_METERS = VOLUME_MAX_BOX_MILES * VOLUME_MILES_TO_METERS;

/** Decoded padded regions kept for reuse (LRU, whole regions evicted). */
export const VOLUME_REGION_CACHE_BYTES = 32 * MB;

export const VOLUME_WORKER_COUNT = 2;
export const VOLUME_JOBS_PER_WORKER = 3;
export const VOLUME_MAX_IN_FLIGHT = VOLUME_WORKER_COUNT * VOLUME_JOBS_PER_WORKER;
/** Network errors are retried this many times per level. */
export const VOLUME_RETRIES = 2;
export const VOLUME_RETRY_DELAY_MS = 400;
/** Workers are terminated this long after the window closes. */
export const VOLUME_WORKER_IDLE_MS = 60_000;

/** The timeline frame must hold still this long before the tools fetch its scan. */
export const VOLUME_SETTLE_MS = 400;
/** A frame matches a scan only inside this gap. */
export const VOLUME_MAX_SCAN_GAP_MS = 5 * 60_000;
/** Within this distance of an hour boundary the neighbouring hour is listed too. */
export const VOLUME_HOUR_EDGE_MS = 5 * 60_000;
/** Other levels of a field may carry a stamp this close to the anchor level's. */
export const VOLUME_LEVEL_STAMP_TOLERANCE_MS = 60_000;
/** The current hour's listing is reused this long; past hours are kept for good. */
export const VOLUME_LISTING_TTL_MS = 30_000;

/** Dual-pol 3D hides cells under max(this, Hide below). */
export const VOLUME_DUALPOL_MASK_DBZ = 20;

/** Highest height drawn on the profile axis (km MSL). */
export const VOLUME_TOP_KM = 20;
export const VOLUME_KM_PER_KFT = 0.3048;
