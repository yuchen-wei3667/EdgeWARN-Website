'use client';

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LngLatBox } from './engine';

/**
 * Engine-neutral viewport culling + grid-based downsampling for point layers.
 * Callers pass a plain bounds box and a project function
 * (`map.project([lng, lat])`).
 */
interface LonLatPointFeature {
    geometry: { coordinates: number[] };
}

export function pointInLngLatBox(lng: number, lat: number, box: LngLatBox): boolean {
    return lng >= box.west && lng <= box.east && lat >= box.south && lat <= box.north;
}

export function filterPointsForViewport<T extends LonLatPointFeature>(box: LngLatBox, features: T[], pad = 0.15): T[] {
    const padX = ((box.east - box.west) * pad) / 2;
    const padY = ((box.north - box.south) * pad) / 2;
    const west = box.west - padX;
    const east = box.east + padX;
    const south = box.south - padY;
    const north = box.north + padY;
    return features.filter((feature) => {
        const [lon, lat] = feature.geometry.coordinates;
        return lon >= west && lon <= east && lat >= south && lat <= north;
    });
}

interface GridSampleOptions<T> {
    cellSizePx: number;
    threshold: number;
    priority: (feature: T) => number;
}

/** Collapse features onto a pixel grid, keeping the highest-priority feature per cell. */
export function samplePointsByGrid<T extends LonLatPointFeature>(
    project: (lng: number, lat: number) => { x: number; y: number },
    features: T[],
    { cellSizePx, threshold, priority }: GridSampleOptions<T>,
): T[] {
    if (cellSizePx <= 0 || features.length <= threshold) return features;
    const cells = new Map<string, T>();
    for (const feature of features) {
        const [lon, lat] = feature.geometry.coordinates;
        let point: { x: number; y: number };
        try {
            point = project(lon, lat);
        } catch {
            continue;
        }
        const cellKey = `${Math.floor(point.x / cellSizePx)}:${Math.floor(point.y / cellSizePx)}`;
        const existing = cells.get(cellKey);
        if (!existing || priority(feature) > priority(existing)) cells.set(cellKey, feature);
    }
    return [...cells.values()];
}

/** Padded camera bounds as a plain box. */
export function paddedViewportBox(map: MapLibreMap, pad = 0.15): LngLatBox {
    const bounds = map.getBounds();
    const box: LngLatBox = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
    const padX = ((box.east - box.west) * pad) / 2;
    const padY = ((box.north - box.south) * pad) / 2;
    return { west: box.west - padX, east: box.east + padX, south: box.south - padY, north: box.north + padY };
}
