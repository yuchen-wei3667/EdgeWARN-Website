import { NEXRAD_CARD_MAX_RANGE_M, NEXRAD_OVERHEAD_EXCLUSION_M } from '@/config/nexrad';
import { EARTH_RADIUS_M } from '@edgewarn/web-utils/nexrad';
import type { NexradSite } from '@/types';

/**
 * Which WSR-88D the alert card reads. The lowest tilt sees
 * nothing over the radar, so the card keeps the warned area out of that cone: the nearest radar that is
 * neither inside the area nor within 3.5 mi of it, and still sees all of it at a low beam height. Pure.
 */

interface StationChoice {
  site: NexradSite;
  /** Ground distance (m) from the site to the nearest point of the area; 0 inside it. */
  distanceM: number;
  /** Ground distance (m) from the site to the area's farthest vertex. */
  farthestM: number;
}

const RAD = Math.PI / 180;
const DISC_VERTICES = 32;

type Xy = [number, number];

/** Equirectangular metres east and north of the site: within a percent of the great circle at these ranges. */
function localXy(site: NexradSite, [lon, lat]: GeoJSON.Position): Xy {
  return [(lon - site.lon) * RAD * EARTH_RADIUS_M * Math.cos(site.lat * RAD), (lat - site.lat) * RAD * EARTH_RADIUS_M];
}

function segmentDistance([ax, ay]: Xy, [bx, by]: Xy): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Even-odd test of the origin (the site) against one ring. */
function ringContainsOrigin(ring: Xy[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > 0) !== (yj > 0) && 0 < ((xj - xi) * -yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Nearest and farthest distance from the site to the area. */
export function measureArea(site: NexradSite, area: GeoJSON.MultiPolygon): { distanceM: number; farthestM: number } {
  let nearest = Infinity;
  let farthest = 0;
  let inside = false;
  for (const polygon of area.coordinates) {
    const rings = polygon.map(ring => ring.map(position => localXy(site, position)));
    if (rings[0] && ringContainsOrigin(rings[0]) && !rings.slice(1).some(ringContainsOrigin)) inside = true;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        farthest = Math.max(farthest, Math.hypot(ring[i][0], ring[i][1]));
        if (i > 0) nearest = Math.min(nearest, segmentDistance(ring[i - 1], ring[i]));
      }
    }
  }
  return { distanceM: inside ? 0 : nearest, farthestM: farthest };
}

/** A disc round a point, standing in for the area of an alert that has no geometry. */
export function pointArea(point: { lat: number; lon: number }, radiusM: number): GeoJSON.MultiPolygon {
  const ring: GeoJSON.Position[] = [];
  for (let i = 0; i <= DISC_VERTICES; i++) {
    const angle = (2 * Math.PI * (i % DISC_VERTICES)) / DISC_VERTICES;
    ring.push([
      point.lon + (radiusM * Math.sin(angle)) / (EARTH_RADIUS_M * Math.cos(point.lat * RAD) * RAD),
      point.lat + (radiusM * Math.cos(angle)) / (EARTH_RADIUS_M * RAD),
    ]);
  }
  return { type: 'MultiPolygon', coordinates: [[ring]] };
}

/**
 * Sites that may serve the card, best first: none inside the area or within 3.5 mi of it, none that cannot
 * reach its far end, then nearest to the area's edge, ties (to the metre) by the farthest point and then the
 * site id, so the same alert always gets the same station.
 */
export function rankNexradStations(area: GeoJSON.MultiPolygon, sites: readonly NexradSite[]): StationChoice[] {
  const metres = (value: number) => Math.round(value);
  return sites
    .map(site => ({ site, ...measureArea(site, area) }))
    .filter(choice => choice.distanceM >= NEXRAD_OVERHEAD_EXCLUSION_M && choice.farthestM <= NEXRAD_CARD_MAX_RANGE_M)
    .sort((a, b) => metres(a.distanceM) - metres(b.distanceM) || metres(a.farthestM) - metres(b.farthestM) || a.site.id.localeCompare(b.site.id));
}
