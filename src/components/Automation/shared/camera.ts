import { latFromMercatorY, lonFromMercatorX, mercatorX, mercatorY } from '../../../utils/helpers/geo';
/**
 * A card's map window as a Web Mercator camera, the projection MapLibre draws in. Pure, so the radar
 * image, the basemap and the home point's dot all land on the same pixels.
 */

/** MapLibre's world is 512 px wide at zoom 0. */
const TILE_SIZE = 512;

interface LonLatBounds { west: number; south: number; east: number; north: number }
export interface Camera { center: [number, number]; zoom: number }
/** Window size in map pixels (the basemap's CSS pixels, before its pixel ratio). */
export interface Size { width: number; height: number }
/** The window: its camera, its size in map pixels, and the pixel ratio the image is painted at. */
export interface MapView {
  camera: Camera;
  size: Size;
  scale: number;
}

/** The bounds of every ring of a MultiPolygon, or null when it has no coordinates. */
export function boundsOf(area: GeoJSON.MultiPolygon): LonLatBounds | null {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const polygon of area.coordinates) for (const ring of polygon) for (const [lon, lat] of ring) {
    west = Math.min(west, lon); east = Math.max(east, lon);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  return Number.isFinite(west) ? { west, south, east, north } : null;
}

/**
 * Centre and zoom that fit `bounds` inside `size` with `padding` (a share of each side) kept clear, never
 * closer than `maxZoom`, so a small tornado polygon still shows the storm around it.
 */
export function fitCamera(bounds: LonLatBounds, size: Size, options: { padding: number; maxZoom: number }): Camera {
  const x0 = mercatorX(bounds.west), x1 = mercatorX(bounds.east);
  const y0 = mercatorY(bounds.north), y1 = mercatorY(bounds.south);
  const usableW = size.width * (1 - 2 * options.padding);
  const usableH = size.height * (1 - 2 * options.padding);
  const spanX = Math.max(x1 - x0, 1e-12);
  const spanY = Math.max(y1 - y0, 1e-12);
  const zoom = Math.min(options.maxZoom, Math.log2(Math.min(usableW / (spanX * TILE_SIZE), usableH / (spanY * TILE_SIZE))));
  return { center: [lonFromMercatorX((x0 + x1) / 2), latFromMercatorY((y0 + y1) / 2)], zoom };
}

const worldSize = (camera: Camera) => TILE_SIZE * 2 ** camera.zoom;

/** Where a point falls in the window, in map pixels from its top-left corner. */
export function project(camera: Camera, size: Size, lon: number, lat: number): { x: number; y: number } {
  const world = worldSize(camera);
  return {
    x: (mercatorX(lon) - mercatorX(camera.center[0])) * world + size.width / 2,
    y: (mercatorY(lat) - mercatorY(camera.center[1])) * world + size.height / 2,
  };
}

/** The point under a window pixel (map pixels from the top-left corner). */
export function unproject(camera: Camera, size: Size, x: number, y: number): { lon: number; lat: number } {
  const world = worldSize(camera);
  return {
    lon: lonFromMercatorX(mercatorX(camera.center[0]) + (x - size.width / 2) / world),
    lat: latFromMercatorY(mercatorY(camera.center[1]) + (y - size.height / 2) / world),
  };
}

/** The lon/lat box the window shows. */
export function viewBounds(camera: Camera, size: Size): LonLatBounds {
  const nw = unproject(camera, size, 0, 0);
  const se = unproject(camera, size, size.width, size.height);
  return { west: nw.lon, north: nw.lat, east: se.lon, south: se.lat };
}

/** The point's dot position when it is inside the window, else null. */
export function markerAt(camera: Camera, size: Size, point: { lat: number; lon: number }): { x: number; y: number } | null {
  const at = project(camera, size, point.lon, point.lat);
  return at.x >= 0 && at.x <= size.width && at.y >= 0 && at.y <= size.height ? at : null;
}
