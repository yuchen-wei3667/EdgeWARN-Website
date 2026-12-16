/** A timeline frame this far behind the newest one counts as history, and NWS alerts then follow it. */
export const NWS_HISTORICAL_AFTER_MS = 15 * 60 * 1000;

/**
 * Live observed frames older than this read as stale on the mode chip (amber). User-approved 2026-10-24.
 * One value for every observed source; GOES and NEXRAD thresholds are not separate yet.
 */
export const MODE_STALE_AFTER_MS = 6 * 60 * 1000;
