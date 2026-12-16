/** Dashboard (`/dashboard`) constants. */

/**
 * How long the forecast bundle may take before the page shows an error with a retry.
 * Each NWS request has its own 15 s limit, but the bundle chains several of them plus the radar and RTMA
 * overrides, so the whole load gets one deadline too. Shorter shows errors on slow phones; longer leaves the
 * skeleton up.
 */
export const FORECAST_TIMEOUT_MS = 15_000;

/** Alerts at the location are checked again this often. */
export const ALERT_POLL_MS = 30_000;
