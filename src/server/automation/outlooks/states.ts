import { pointInGeometry } from '@edgewarn/web-utils/geo';
import statesFile from '../../../../data/us-states-20m.json' with { type: 'json' };

/**
 * The lower 48 and D.C., from the Census Bureau's 1:20m cartographic boundary file (public domain,
 * simplified), each tagged with the forecast region the outlook card names ("the Mid-South"). Read once,
 * when the module loads. Server-only: the file never reaches the browser.
 */

interface StateShape {
  code: string;
  name: string;
  region: string;
  geometry: GeoJSON.MultiPolygon;
  bbox: [number, number, number, number];
}

/** A state an area covers, with the share of the area's samples that fell in it and their mean longitude. */
interface TouchedState { code: string; name: string; region: string; share: number; lon: number }

/** States that hold less than this share of an area are a sliver along its edge, not a place to name. */
const MIN_SHARE = 0.04;
/** Grid samples per area, at most; spacing never under `MIN_STEP` degrees. */
const SAMPLES = 2500;
const MIN_STEP = 0.05;

function bboxOf(geometry: GeoJSON.MultiPolygon): [number, number, number, number] {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const polygon of geometry.coordinates) for (const ring of polygon) for (const [lon, lat] of ring) {
    west = Math.min(west, lon); east = Math.max(east, lon); south = Math.min(south, lat); north = Math.max(north, lat);
  }
  return [west, south, east, north];
}

const STATES: StateShape[] = (statesFile as unknown as GeoJSON.FeatureCollection<GeoJSON.MultiPolygon, { code: string; name: string; region: string }>)
  .features.map(feature => ({ ...feature.properties, geometry: feature.geometry, bbox: bboxOf(feature.geometry) }));

function stateAt(lon: number, lat: number): StateShape | null {
  for (const state of STATES) {
    const [w, s, e, n] = state.bbox;
    if (lon < w || lon > e || lat < s || lat > n) continue;
    if (pointInGeometry(lat, lon, state.geometry)) return state;
  }
  return null;
}

/**
 * The states `areas` cover, west to east: the areas are sampled on a grid, and each sample is placed in a
 * state. A small area that no grid point falls in is placed by its vertices instead.
 */
export function statesTouched(areas: GeoJSON.MultiPolygon[]): TouchedState[] {
  if (!areas.length) return [];
  const boxes = areas.map(bboxOf);
  const [west, south, east, north] = boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const step = Math.max(MIN_STEP, Math.sqrt(((east - west) * (north - south)) / SAMPLES));
  const points: [number, number][] = [];
  for (let lat = south + step / 2; lat < north; lat += step) {
    for (let lon = west + step / 2; lon < east; lon += step) {
      if (areas.some(area => pointInGeometry(lat, lon, area))) points.push([lon, lat]);
    }
  }
  if (!points.length) for (const area of areas) for (const polygon of area.coordinates) for (const [lon, lat] of polygon[0]) points.push([lon, lat]);

  const tally = new Map<StateShape, { count: number; lonSum: number }>();
  let placed = 0;
  for (const [lon, lat] of points) {
    const state = stateAt(lon, lat);
    if (!state) continue;
    placed++;
    const entry = tally.get(state) ?? { count: 0, lonSum: 0 };
    entry.count++;
    entry.lonSum += lon;
    tally.set(state, entry);
  }
  return [...tally]
    .map(([state, { count, lonSum }]) => ({ code: state.code, name: state.name, region: state.region, share: count / placed, lon: lonSum / count }))
    .filter(state => state.share >= MIN_SHARE)
    .sort((a, b) => a.lon - b.lon);
}

/** The region most of the area falls in ("the Northeast"), or null when it touches no state. */
export function regionOf(states: TouchedState[]): string | null {
  const shares = new Map<string, number>();
  for (const state of states) shares.set(state.region, (shares.get(state.region) ?? 0) + state.share);
  let best: string | null = null;
  for (const [region, share] of shares) if (best === null || share > shares.get(best)!) best = region;
  return best;
}
