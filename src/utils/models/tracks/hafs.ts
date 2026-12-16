import type { TrackPoint } from '@edgewarn/web-utils/models';

/**
 * The box around a whole track, `[[west, south], [east, north]]`, for a camera fit. Longitudes are unwrapped from
 * the first point, so a track across the antimeridian gives a narrow box with east above 180, not one around the
 * world. Null for no points.
 */
export function trackBounds(points: readonly TrackPoint[]): [[number, number], [number, number]] | null {
    if (!points.length) return null;
    let lon = points[0].lon;
    let west = lon, east = lon, south = points[0].lat, north = points[0].lat;
    for (let i = 1; i < points.length; i++) {
        let dLon = points[i].lon - points[i - 1].lon;
        if (dLon > 180) dLon -= 360; else if (dLon < -180) dLon += 360;
        lon += dLon;
        west = Math.min(west, lon); east = Math.max(east, lon);
        south = Math.min(south, points[i].lat); north = Math.max(north, points[i].lat);
    }
    return [[west, south], [east, north]];
}
