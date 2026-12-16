'use client';

import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from './layerOrder';

export interface ToolLatLng {
    lat: number;
    lng: number;
}

const METERS_PER_DEGREE_LAT = 111320;

/** A point as the `[lng, lat]` pair GeoJSON and MapLibre take. */
export const toLngLat = (point: ToolLatLng): [number, number] => [point.lng, point.lat];

/** Visually correct circle polygon in EPSG:4326 (longitude scaled by cos(lat)). */
export function circlePolygonCoords(center: ToolLatLng, radiusMeters: number, numPoints = 64): Array<[number, number]> {
    const radiusDegLat = radiusMeters / METERS_PER_DEGREE_LAT;
    const radiusDegLng = radiusMeters / (METERS_PER_DEGREE_LAT * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
    const ring: Array<[number, number]> = [];
    for (let i = 0; i < numPoints; i += 1) {
        const angle = (i / numPoints) * 2 * Math.PI;
        ring.push([center.lng + radiusDegLng * Math.cos(angle), center.lat + radiusDegLat * Math.sin(angle)]);
    }
    ring.push(ring[0]);
    return ring;
}

interface ToolLineStyle {
    color: string;
    width: number;
    dash?: number[];
    opacity?: number;
}

export function ensureToolLineLayer(
    map: MapLibreMap,
    sourceId: string,
    layerId: string,
    style: ToolLineStyle,
): boolean {
    try {
        if (!map.getSource(sourceId)) {
            map.addSource(sourceId, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        }
        if (!map.getLayer(layerId)) {
            map.addLayer(
                {
                    id: layerId,
                    type: 'line',
                    source: sourceId,
                    paint: {
                        'line-color': style.color,
                        'line-width': style.width,
                        'line-opacity': style.opacity ?? 1,
                        ...(style.dash ? { 'line-dasharray': style.dash } : {}),
                    },
                },
                getBeforeId(map, LAYER_SLOT.draw),
            );
            trackLayer(map, layerId, LAYER_SLOT.draw);
        }
        return true;
    } catch {
        return false;
    }
}

export function setToolLineData(map: MapLibreMap, sourceId: string, lines: Array<Array<[number, number]>>): void {
    try {
        const source = map.getSource(sourceId);
        if (!source || source.type !== 'geojson' || !('setData' in source)) return;
        (source as { setData: (data: unknown) => void }).setData({
            type: 'FeatureCollection',
            features: lines.map((coordinates) => ({
                type: 'Feature',
                geometry: { type: 'LineString', coordinates },
                properties: {},
            })),
        });
    } catch {
        // Source may be mid-teardown.
    }
}

export function ensureToolFillLayer(
    map: MapLibreMap,
    sourceId: string,
    layerId: string,
    color: string,
    fillOpacity: number,
    lineWidth = 2,
    dash?: number[],
): boolean {
    try {
        if (!map.getSource(sourceId)) {
            map.addSource(sourceId, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        }
        if (!map.getLayer(`${layerId}-fill`)) {
            map.addLayer(
                {
                    id: `${layerId}-fill`,
                    type: 'fill',
                    source: sourceId,
                    paint: { 'fill-color': color, 'fill-opacity': fillOpacity },
                },
                getBeforeId(map, LAYER_SLOT.draw),
            );
            trackLayer(map, `${layerId}-fill`, LAYER_SLOT.draw);
        }
        if (!map.getLayer(`${layerId}-line`)) {
            map.addLayer(
                {
                    id: `${layerId}-line`,
                    type: 'line',
                    source: sourceId,
                    paint: {
                        'line-color': color,
                        'line-width': lineWidth,
                        'line-opacity': 1,
                        ...(dash ? { 'line-dasharray': dash } : {}),
                    },
                },
                getBeforeId(map, LAYER_SLOT.draw),
            );
            trackLayer(map, `${layerId}-line`, LAYER_SLOT.draw);
        }
        return true;
    } catch {
        return false;
    }
}

export function setToolFillData(map: MapLibreMap, sourceId: string, rings: Array<Array<[number, number]>>): void {
    try {
        const source = map.getSource(sourceId);
        if (!source || source.type !== 'geojson' || !('setData' in source)) return;
        (source as { setData: (data: unknown) => void }).setData({
            type: 'FeatureCollection',
            features: rings.map((ring) => ({
                type: 'Feature',
                geometry: { type: 'Polygon', coordinates: [ring] },
                properties: {},
            })),
        });
    } catch {
        // Source may be mid-teardown.
    }
}

export function ensureToolCircleLayer(
    map: MapLibreMap,
    sourceId: string,
    layerId: string,
    color: string,
    opacity = 1,
): boolean {
    try {
        if (!map.getSource(sourceId)) {
            map.addSource(sourceId, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        }
        if (!map.getLayer(layerId)) {
            map.addLayer(
                {
                    id: layerId,
                    type: 'circle',
                    source: sourceId,
                    paint: {
                        'circle-color': color,
                        'circle-radius': ['get', '_r'],
                        'circle-opacity': opacity,
                        'circle-stroke-width': 0,
                    },
                },
                getBeforeId(map, LAYER_SLOT.draw),
            );
            trackLayer(map, layerId, LAYER_SLOT.draw);
        }
        return true;
    } catch {
        return false;
    }
}

export function setToolCircleData(
    map: MapLibreMap,
    sourceId: string,
    points: Array<{ lngLat: [number, number]; radius: number }>,
): void {
    try {
        const source = map.getSource(sourceId);
        if (!source || source.type !== 'geojson' || !('setData' in source)) return;
        (source as { setData: (data: unknown) => void }).setData({
            type: 'FeatureCollection',
            features: points.map((point) => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: point.lngLat },
                properties: { _r: point.radius },
            })),
        });
    } catch {
        // Source may be mid-teardown.
    }
}

export function removeToolLayer(map: MapLibreMap, sourceId: string, layerIds: string[]): void {    try {
        for (const layerId of layerIds) {
            if (map.getLayer(layerId)) map.removeLayer(layerId);
            unregisterLayerSlot(map, layerId);
        }
        if (map.getSource(sourceId)) map.removeSource(sourceId);
    } catch {
        // Already removed.
    }
}

export async function createToolMarker(
    map: MapLibreMap,
    lngLat: [number, number],
    html: string,
    width: number,
    height: number,
    className = 'ew-tool-marker',
    anchor: 'center' | 'top-left' = 'center',
): Promise<MapLibreMarker> {
    const { Marker } = await import('maplibre-gl');
    const element = document.createElement('div');
    element.className = className;
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
    element.style.pointerEvents = 'none';
    element.innerHTML = html;
    const marker = new Marker({ element, anchor });
    marker.setLngLat(lngLat);
    marker.addTo(map);
    return marker;
}

/** Container-relative client coordinates converted to map lng/lat (touch support). */
export function containerPointToLngLat(map: MapLibreMap, clientX: number, clientY: number): ToolLatLng {
    const rect = map.getContainer().getBoundingClientRect();
    const unprojected = map.unproject([clientX - rect.left, clientY - rect.top]);
    return { lat: unprojected.lat, lng: unprojected.lng };
}
