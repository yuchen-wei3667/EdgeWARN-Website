/**
 * Spherical-earth and web-mercator helpers shared by the map, the raster stacks, the sounding tools and
 * the automation cards. Imports nothing (see `format.ts`). Degree/radian conversion, `clamp`,
 * `calculateBearing` and point-in-polygon live in `@edgewarn/web-utils/geo`.
 */

interface GeoPoint { lat: number; lng: number }

/** Mean earth radius (IUGG), metres. */
const EARTH_RADIUS_M = 6371008.8;

const D2R = Math.PI / 180;

/** A longitude wrapped into [-180, 180). */
export const wrap180 = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;

/** An angle (a heading or wind direction) wrapped into [0, 360). */
export const wrap360 = (degrees: number): number => ((degrees % 360) + 360) % 360;

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The 16-point compass name of a heading or wind direction in degrees. */
export const compassPoint = (degrees: number): string => COMPASS[Math.round(wrap360(degrees) / 22.5) % 16];

/** Great-circle (haversine) distance in metres on a sphere of `radiusM` (default: the mean earth radius). */
export function greatCircleMeters(lat1: number, lon1: number, lat2: number, lon2: number, radiusM = EARTH_RADIUS_M): number {
    const h = Math.sin((lat2 - lat1) * D2R / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin((lon2 - lon1) * D2R / 2) ** 2;
    return 2 * radiusM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Great-circle distance in metres between two points. */
export const haversineMeters = (a: GeoPoint, b: GeoPoint): number => greatCircleMeters(a.lat, a.lng, b.lat, b.lng);

/** The point `distanceM` metres from `from` along the initial bearing `bearingDeg`, longitude in [-180, 180). */
export function destination(from: GeoPoint, distanceM: number, bearingDeg: number): GeoPoint {
    const brg = bearingDeg * D2R;
    const lat = from.lat * D2R;
    const ang = distanceM / EARTH_RADIUS_M;
    const lat2 = Math.asin(Math.sin(lat) * Math.cos(ang) + Math.cos(lat) * Math.sin(ang) * Math.cos(brg));
    const lng2 = from.lng * D2R + Math.atan2(Math.sin(brg) * Math.sin(ang) * Math.cos(lat), Math.cos(ang) - Math.sin(lat) * Math.sin(lat2));
    return { lat: lat2 / D2R, lng: ((lng2 / D2R + 540) % 360) - 180 };
}

/** Web-mercator x of a longitude, normalised to [0, 1] across the world (MapLibre's `MercatorCoordinate`). */
export const mercatorX = (lon: number): number => (lon + 180) / 360;

/** Inverse of `mercatorX`: the longitude of a normalised web-mercator x. */
export const lonFromMercatorX = (x: number): number => x * 360 - 180;

/** Web-mercator y of a latitude, normalised so 0 is the north edge of the world and 1 the south edge. */
export const mercatorY = (lat: number): number => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);

/** Inverse of `mercatorY`: the latitude of a normalised web-mercator y. */
export const latFromMercatorY = (y: number): number => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
