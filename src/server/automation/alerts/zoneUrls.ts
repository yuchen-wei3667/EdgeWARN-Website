/** The most zones fetched for one alert's outline. Large winter alerts list a few dozen. */
export const MAX_ALERT_ZONES = 100;

/**
 * True for an NWS zone resource (`https://api.weather.gov/zones/<type>/<id>`). An alert's
 * `affectedZones` comes from the NWS response, so the server fetches only what looks like a zone on
 * the NWS API and never a URL that names another host, a port, a login or a path outside `/zones/`.
 */
export function isNwsZoneUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.hostname === 'api.weather.gov' && url.port === ''
    && url.username === '' && url.password === '' && /^\/zones\/[a-z]+\/[A-Z0-9]+$/i.test(url.pathname)
    && url.search === '' && url.hash === '';
}

/** The alert's zone URLs that pass `isNwsZoneUrl`, without repeats, at most `MAX_ALERT_ZONES`. */
export function nwsZoneUrls(zones: unknown): string[] {
  if (!Array.isArray(zones)) return [];
  return [...new Set(zones.filter(isNwsZoneUrl))].slice(0, MAX_ALERT_ZONES);
}
