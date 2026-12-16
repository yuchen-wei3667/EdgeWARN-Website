'use client';

import type { MutableRefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { openMapPopup, type MapPopupHandle, type MapPopupOptions } from '../popups/mapPopup';
import type { LayerSlot } from './layerOrder';
import {
    ensureCircleLayer,
    ensureFillLayer,
    ensureGeoJSONSource,
    ensureLineLayer,
    ensureSymbolLayer,
    removeMapLayers,
    removeMapSource,
    setGeoJSONData,
    type AnyGeoJSON,
} from './geojsonUtils';

export type OverlayLayerKind = 'fill' | 'line' | 'circle' | 'symbol';

export interface OverlayLayerDef {
    id: string;
    kind: OverlayLayerKind;
    slot: LayerSlot;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- MapLibre types paint per layer kind; one def serves every kind.
    paint?: Record<string, any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as `paint`: layout is typed per layer kind.
    layout?: Record<string, any>;
    filter?: unknown;
    minzoom?: number;
    maxzoom?: number;
}

const EMPTY_COLLECTION: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * Create a long-lived GeoJSON source plus its style layers (if missing).
 * Prefer this over repeatedly removing and recreating sources.
 */
export function ensureOverlayLayers(map: MapLibreMap, sourceId: string, defs: OverlayLayerDef[], initialData?: AnyGeoJSON): boolean {
    try {
        ensureGeoJSONSource(map, sourceId, initialData ?? EMPTY_COLLECTION);
    } catch {
        return false;
    }
    try {
        for (const def of defs) {
            const base = { id: def.id, source: sourceId, slot: def.slot, filter: def.filter, minzoom: def.minzoom, maxzoom: def.maxzoom };
            if (def.kind === 'fill') ensureFillLayer(map, base, (def.paint ?? {}) as never, def.layout as never);
            else if (def.kind === 'line') ensureLineLayer(map, base, (def.paint ?? {}) as never, def.layout as never);
            else if (def.kind === 'circle') ensureCircleLayer(map, base, (def.paint ?? {}) as never);
            else ensureSymbolLayer(map, base, (def.paint ?? {}) as never, (def.layout ?? {}) as never);
        }
        return true;
    } catch {
        return false;
    }
}

export function setOverlayData(map: MapLibreMap, sourceId: string, data: AnyGeoJSON): void {
    try {
        setGeoJSONData(map, sourceId, data);
    } catch {
        // Source may be mid-teardown.
    }
}

export function removeOverlay(map: MapLibreMap, sourceId: string, layerIds: string[]): void {
    try {
        removeMapLayers(map, layerIds);
    } catch {
        // Already removed.
    }
    try {
        removeMapSource(map, sourceId);
    } catch {
        // Already removed.
    }
}

export interface OverlayClickEvent {
    point: { x: number; y: number };
    lngLat: { lng: number; lat: number };
}

/** The topmost rendered feature of `layerIds` (those on the map now) under a click, or null. */
export function topFeatureAt(map: MapLibreMap, event: OverlayClickEvent, layerIds: readonly string[]): GeoJSON.Feature | null {
    const present = layerIds.filter((id) => map.getLayer(id));
    if (present.length === 0) return null;
    try {
        const features = map.queryRenderedFeatures([event.point.x, event.point.y], { layers: present }) as unknown as GeoJSON.Feature[];
        return features[0] ?? null;
    } catch {
        return null;
    }
}

/**
 * Close the popup held in `popupRef`, then open a new one at `lngLat` once
 * maplibre-gl's Popup has loaded. `html` runs then, so it can read the map. Resolves to the popup,
 * or null when the map went away first.
 */
export function openOverlayPopup(
    map: MapLibreMap,
    popupRef: MutableRefObject<MapPopupHandle | null>,
    lngLat: { lng: number; lat: number },
    html: () => string,
    handlers: Omit<MapPopupOptions, 'html'> = {},
): Promise<MapPopupHandle | null> {
    popupRef.current?.remove();
    popupRef.current = null;
    return import('maplibre-gl').then(({ Popup }) => {
        if (!map.getContainer()) return null;
        popupRef.current?.remove();
        popupRef.current = openMapPopup(map, Popup, lngLat, { ...handlers, html: html() });
        return popupRef.current;
    });
}

/** Mean of a polygon's vertices (where its popup opens), or `fallback` when it has none. */
export function polygonVertexCenter(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon, fallback: [number, number]): [number, number] {
    const points = geometry.type === 'Polygon' ? geometry.coordinates.flat(1) : geometry.coordinates.flat(2);
    if (points.length === 0) return fallback;
    return points.reduce((acc, coord) => [acc[0] + coord[0] / points.length, acc[1] + coord[1] / points.length], [0, 0]) as [number, number];
}
