'use client';

export const DASHBOARD_LOCATION_PARAM = 'location';

type ParsedLocationParam =
  | { kind: 'coords'; lat: number; lon: number }
  | { kind: 'query'; query: string };

const COORDS_RE = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/;

function isValidLatLon(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

/**
 * Parse the `?location=` query value.
 *
 * Accepted forms:
 * - `lat,lon` (e.g. `?location=35.4676,-97.5164`)
 * - free-text place search (e.g. `?location=Oklahoma City, OK`), resolved via geocoding.
 */
export function parseLocationParam(raw: string | null): ParsedLocationParam | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;

  const coords = value.match(COORDS_RE);
  if (coords) {
    const lat = Number(coords[1]);
    const lon = Number(coords[2]);
    if (isValidLatLon(lat, lon)) return { kind: 'coords', lat, lon };
    return null;
  }

  if (value.length < 3) return null;
  return { kind: 'query', query: value };
}

/** Canonical URL form for a resolved location: `lat,lon` with 4-decimal precision. */
export function formatLocationParam(lat: number, lon: number): string {
  return `${lat.toFixed(4)},${lon.toFixed(4)}`;
}

/** True when the `?location=` value already describes these coordinates. */
export function locationParamMatches(raw: string | null, lat: number, lon: number): boolean {
  const parsed = parseLocationParam(raw);
  if (!parsed || parsed.kind !== 'coords') return false;
  return Math.abs(parsed.lat - lat) < 0.00005 && Math.abs(parsed.lon - lon) < 0.00005;
}

/**
 * A URL coordinate is being applied to local state. Until state catches up,
 * the state-to-URL synchronizer must not write the stale location back.
 */
export function shouldDeferLocationUrlSync(
  raw: string | null,
  pendingRaw: string | null,
  lat: number,
  lon: number,
): boolean {
  return pendingRaw !== null && raw === pendingRaw && !locationParamMatches(raw, lat, lon);
}

/** Append (or replace) the `?location=` param on a dashboard href, preserving other params. */
export function withLocationParam(href: string, locationParam: string | null): string {
  if (!locationParam) return href;
  const [path, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  params.set(DASHBOARD_LOCATION_PARAM, locationParam);
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}
