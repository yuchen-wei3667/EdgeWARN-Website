import { EXPORT_LIMITS, EXPORT_REGIONS, type ExportBounds } from '../../../config/models/export.ts';
import type { ExportRegion } from './settings.ts';
import { wrap180 } from '../../helpers/geo.ts';

type ExportProjection = 'mercator' | 'globe';
interface ScreenPoint { x: number; y: number }
type ExportCamera =
    | { kind: 'bounds'; bounds: [[number, number], [number, number]] }
    | { kind: 'center'; center: [number, number]; zoom: number };

const FULL_TURN = 360;
const DEG = Math.PI / 180;
/** Latitude MapLibre clamps to when it relates globe size to zoom (the Mercator limit). */
const MAX_MERCATOR_LAT = 85.051129;
/** MapLibre's world size at zoom 0, px. */
const TILE_SIZE = 512;
/** Points sampled along each edge when measuring how far a region reaches on the globe. */
const EDGE_SAMPLES = 24;

/** Longitude span, degrees. An east below west crosses the antimeridian, measured eastward from west. */
export function lonSpan([west, , east]: ExportBounds): number {
    const span = east - west;
    return span < 0 ? span + FULL_TURN : Math.min(span, FULL_TURN);
}

export function exportProjection(bounds: ExportBounds): ExportProjection {
    const [, south, , north] = bounds;
    const max = EXPORT_LIMITS.mercatorMaxLat;
    return north <= max && south >= -max && lonSpan(bounds) <= EXPORT_LIMITS.mercatorMaxLonSpan ? 'mercator' : 'globe';
}

/** Badge text for the region's projection, naming what pushed it onto the globe. */
export function projectionReason(bounds: ExportBounds): string {
    if (exportProjection(bounds) === 'mercator') return 'Mercator (auto)';
    const [, south, , north] = bounds;
    const max = EXPORT_LIMITS.mercatorMaxLat;
    const why = north > max ? `region reaches ${Math.round(north)}°N`
        : south < -max ? `region reaches ${Math.round(-south)}°S`
            : `region spans ${Math.round(lonSpan(bounds))}° of longitude`;
    return `Globe (auto) · ${why}`;
}

/** The bounds a region names. `domain` is the source's model domain (for a blend, the operands' intersection). */
export function regionBounds(region: ExportRegion, domain: ExportBounds): ExportBounds {
    if (region.kind === 'box') return region.bounds;
    if (region.kind === 'model-domain') return domain;
    return EXPORT_REGIONS.find(r => r.id === region.id)?.bounds ?? domain;
}

/** Longitude interval as [start, end] with end > start, start in [-180, 180). */
const lonInterval = (b: ExportBounds): [number, number] => {
    const start = lonSpan(b) >= FULL_TURN ? -180 : wrap180(b[0]);
    return [start, start + lonSpan(b)];
};

/** Where every domain overlaps, or null when they share no area. Used for a blend's model domain. */
export function intersectBounds(list: readonly ExportBounds[]): ExportBounds | null {
    if (list.length === 0) return null;
    let [lo, hi] = lonInterval(list[0]);
    let south = list[0][1], north = list[0][3];
    for (const b of list.slice(1)) {
        south = Math.max(south, b[1]);
        north = Math.min(north, b[3]);
        const [s, e] = lonInterval(b);
        let best: [number, number] | null = null;
        for (const shift of [-FULL_TURN, 0, FULL_TURN]) {
            const a = Math.max(lo, s + shift), z = Math.min(hi, e + shift);
            if (z > a && (!best || z - a > best[1] - best[0])) best = [a, z];
        }
        if (!best) return null;
        [lo, hi] = best;
    }
    if (north <= south) return null;
    if (hi - lo >= FULL_TURN) return [-180, south, 180, north];
    // An interval ending on the antimeridian keeps 180 as its east edge rather than wrapping to -180.
    const east = wrap180(hi);
    return [wrap180(lo), south, east === -180 ? 180 : east, north];
}

/** True when the region reaches outside the domain, so part of the frame has no model data. */
export function extendsPastDomain(region: ExportBounds, domain: ExportBounds | null): boolean {
    if (!domain) return true;
    const overlap = intersectBounds([region, domain]);
    if (!overlap) return true;
    return Math.abs(lonSpan(overlap) - lonSpan(region)) > 1e-6 || overlap[1] > region[1] + 1e-6 || overlap[3] < region[3] - 1e-6;
}

/** Centre of a region: the pole for a cap that rings the globe, the middle of its span otherwise. */
export function regionCenter(bounds: ExportBounds): [number, number] {
    const [west, south, , north] = bounds;
    const span = lonSpan(bounds);
    if (span >= FULL_TURN && north >= 90) return [0, 90];
    if (span >= FULL_TURN && south <= -90) return [0, -90];
    return [wrap180(west + span / 2), (south + north) / 2];
}

/** Orthographic offset of a point from the view centre, in globe radii (x east, y north). Far-side points sit on the limb. */
function orthographic([lon, lat]: [number, number], [lon0, lat0]: [number, number]): [number, number] {
    const dl = (lon - lon0) * DEG, p = lat * DEG, p0 = lat0 * DEG;
    const x = Math.cos(p) * Math.sin(dl);
    const y = Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(dl);
    const front = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(dl);
    if (front >= 0) return [x, y];
    const r = Math.hypot(x, y) || 1;
    return [x / r, y / r];
}

/**
 * How to point the export map at a region. Mercator hands `fitBounds` the box (east unwrapped past the antimeridian);
 * the globe gets a centre and a zoom computed from the region's orthographic extent, since `fitBounds` is approximate there.
 */
export function exportCamera(bounds: ExportBounds, projection: ExportProjection, size: { width: number; height: number }): ExportCamera {
    const [west, south, , north] = bounds;
    if (projection === 'mercator') return { kind: 'bounds', bounds: [[west, south], [west + lonSpan(bounds), north]] };
    const center = regionCenter(bounds);
    const span = lonSpan(bounds);
    let maxX = 0, maxY = 0;
    for (let i = 0; i <= EDGE_SAMPLES; i++) {
        const t = i / EDGE_SAMPLES;
        const lon = west + span * t, lat = south + (north - south) * t;
        for (const point of [[lon, south], [lon, north], [west, lat], [west + span, lat]] as [number, number][]) {
            const [x, y] = orthographic(point, center);
            maxX = Math.max(maxX, Math.abs(x));
            maxY = Math.max(maxY, Math.abs(y));
        }
    }
    const usable = 1 - 2 * EXPORT_LIMITS.globePadding;
    const radiusPx = Math.min((size.width / 2) * usable / Math.max(maxX, 1e-6), (size.height / 2) * usable / Math.max(maxY, 1e-6));
    // MapLibre's globe radius at zoom z is worldSize / (2π cos φ), with φ the centre latitude clamped to the Mercator limit.
    const cosLat = Math.cos(Math.min(Math.abs(center[1]), MAX_MERCATOR_LAT) * DEG);
    const zoom = Math.log2((radiusPx * 2 * Math.PI * cosLat) / TILE_SIZE);
    return { kind: 'center', center, zoom: Math.max(0, zoom) };
}

/** A dragged screen rectangle locked to the output aspect (width / height), anchored at the drag start. */
export function aspectBox(start: ScreenPoint, end: ScreenPoint, aspect: number): { x: number; y: number; width: number; height: number } {
    const dx = end.x - start.x, dy = end.y - start.y;
    const width = Math.max(Math.abs(dx), Math.abs(dy) * aspect);
    const height = width / aspect;
    return { x: dx < 0 ? start.x - width : start.x, y: dy < 0 ? start.y - height : start.y, width, height };
}
