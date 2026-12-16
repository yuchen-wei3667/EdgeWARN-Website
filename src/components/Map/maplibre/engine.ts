'use client';

/**
 * Engine-neutral coordinate types and MapLibre camera constants.
 *
 * Shared application code uses `{ lat, lng }` or GeoJSON `[lng, lat]`.
 * Renderer hooks use MapLibre GL JS directly — there is no Leaflet
 * compatibility layer.
 */

export interface LatLng {
    lat: number;
    lng: number;
}

export { OPENFREEMAP_DARK_STYLE } from '@/config/basemap';

/** CONUS center as [longitude, latitude] for MapLibre. */
export const CONUS_CENTER: [number, number] = [-96, 37.8];

/** Initial zoom calibrated to match the previous CONUS view. */
export const CONUS_ZOOM = 4;

/** Equivalent of the previous Leaflet minimum zoom. */
export const MIN_ZOOM = 3;

export const MAX_ZOOM = 18;

/** Engine-neutral longitude/latitude bounding box. */
export interface LngLatBox {
    west: number;
    south: number;
    east: number;
    north: number;
}

export function lngLatBoxValid(box: LngLatBox | null | undefined): box is LngLatBox {
    return (
        Boolean(box) &&
        Number.isFinite(box!.west) &&
        Number.isFinite(box!.south) &&
        Number.isFinite(box!.east) &&
        Number.isFinite(box!.north) &&
        box!.west <= box!.east &&
        box!.south <= box!.north
    );
}

export function lngLatBoxesIntersect(a: LngLatBox, b: LngLatBox): boolean {
    return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
}

/** Bounding box of a GeoJSON [longitude, latitude] ring set. */
function lngLatBoxFromPositions(positions: Array<[number, number]>): LngLatBox | null {
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const [lng, lat] of positions) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        if (lng < west) west = lng;
        if (lat < south) south = lat;
        if (lng > east) east = lng;
        if (lat > north) north = lat;
    }
    if (!Number.isFinite(west)) return null;
    return { west, south, east, north };
}

/** Bounding box of a MultiPolygon geometry. */
export function lngLatBoxFromMultiPolygon(geometry: GeoJSON.MultiPolygon): LngLatBox | null {
    const positions: Array<[number, number]> = [];
    for (const polygon of geometry.coordinates) {
        for (const ring of polygon) {
            for (const position of ring) {
                positions.push([position[0], position[1]]);
            }
        }
    }
    return lngLatBoxFromPositions(positions);
}
