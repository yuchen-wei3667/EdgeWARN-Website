'use client';

import type {
    FillLayerSpecification,
    LineLayerSpecification,
    CircleLayerSpecification,
    SymbolLayerSpecification,
    RasterLayerSpecification,
    LayerSpecification,
    GeoJSONSource,
    Map as MapLibreMap,
} from 'maplibre-gl';
import { getBeforeId, trackLayer, unregisterLayerSlot, type LayerSlot } from './layerOrder';

export type AnyGeoJSON = GeoJSON.FeatureCollection | GeoJSON.Feature | GeoJSON.Geometry;

export function isStyleReady(map: MapLibreMap): boolean {
    try {
        // A parsed style accepts source/layer mutations even while its sources
        // are loading. isStyleLoaded() becomes false after adding the first
        // source and would prevent the rest of a recovery batch from running.
        return Boolean(map.getStyle());
    } catch {
        return false;
    }
}

export function ensureGeoJSONSource(map: MapLibreMap, sourceId: string, data?: AnyGeoJSON): void {
    if (map.getSource(sourceId)) return;
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    map.addSource(sourceId, { type: 'geojson', data: (data ?? empty) as GeoJSON.FeatureCollection });
}

export function setGeoJSONData(map: MapLibreMap, sourceId: string, data: AnyGeoJSON): void {
    const source = map.getSource(sourceId);
    if (source?.type === 'geojson') {
        (source as GeoJSONSource).setData(data as GeoJSON.FeatureCollection);
    }
}

export function removeMapLayers(map: MapLibreMap, layerIds: string[]): void {
    for (const id of layerIds) {
        if (map.getLayer(id)) map.removeLayer(id);
    }
}

export function removeMapSource(map: MapLibreMap, sourceId: string): void {
    const source = map.getSource(sourceId);
    if (source) map.removeSource(sourceId);
}

interface LayerBase {
    id: string;
    source: string;
    slot: LayerSlot;
    filter?: unknown;
    minzoom?: number;
    maxzoom?: number;
}

type SlottedLayerType = 'fill' | 'line' | 'circle' | 'symbol';

/** Add one source-backed layer below its slot and register it there, unless a layer with that id exists. */
function ensureLayer(map: MapLibreMap, base: LayerBase, type: SlottedLayerType, paint: unknown, layout?: unknown): void {
    if (map.getLayer(base.id)) return;
    // MapLibre validates present keys: `layout: undefined` fails validation,
    // so only include keys that are actually defined.
    map.addLayer(
        {
            id: base.id,
            type,
            source: base.source,
            filter: (base.filter ?? ['all']) as never,
            ...(base.minzoom !== undefined ? { minzoom: base.minzoom } : {}),
            ...(base.maxzoom !== undefined ? { maxzoom: base.maxzoom } : {}),
            paint,
            ...(layout !== undefined ? { layout } : {}),
        } as LayerSpecification,
        getBeforeId(map, base.slot),
    );
    trackLayer(map, base.id, base.slot);
}

export function ensureFillLayer(map: MapLibreMap, base: LayerBase, paint: FillLayerSpecification['paint'], layout?: FillLayerSpecification['layout']): void {
    ensureLayer(map, base, 'fill', paint, layout);
}

export function ensureLineLayer(map: MapLibreMap, base: LayerBase, paint: LineLayerSpecification['paint'], layout?: LineLayerSpecification['layout']): void {
    ensureLayer(map, base, 'line', paint, layout);
}

export function ensureCircleLayer(map: MapLibreMap, base: LayerBase, paint: CircleLayerSpecification['paint']): void {
    ensureLayer(map, base, 'circle', paint);
}

// The default fontstack ("Open Sans Regular") isn't hosted by OpenFreeMap; use the basemap's own font.
const SYMBOL_TEXT_FONT = ['Noto Sans Regular'];

export function ensureSymbolLayer(map: MapLibreMap, base: LayerBase, paint: SymbolLayerSpecification['paint'], layout: SymbolLayerSpecification['layout']): void {
    ensureLayer(map, base, 'symbol', paint, { 'text-font': SYMBOL_TEXT_FONT, ...layout });
}

/** Add a raster layer over `source` below its slot and register it there, unless a layer with that id exists. */
export function ensureRasterLayer(map: MapLibreMap, base: Pick<LayerBase, 'id' | 'source' | 'slot'>, paint: RasterLayerSpecification['paint']): void {
    if (map.getLayer(base.id)) return;
    map.addLayer({ id: base.id, type: 'raster', source: base.source, paint }, getBeforeId(map, base.slot));
    trackLayer(map, base.id, base.slot);
}

/** Remove one layer and its source if present, and drop the layer from its slot. */
export function removeSlottedLayer(map: MapLibreMap, layerId: string, sourceId: string): void {
    if (map.getLayer(layerId)) map.removeLayer(layerId);
    if (map.getSource(sourceId)) map.removeSource(sourceId);
    unregisterLayerSlot(map, layerId);
}

/**
 * Fit the camera to a [west, south, east, north] box with padding and max zoom.
 */
export function fitLngLatBounds(
    map: MapLibreMap,
    bounds: [number, number, number, number],
    options?: { padding?: number; maxZoom?: number; duration?: number },
): void {
    const padding = options?.padding ?? 100;
    const maxZoom = options?.maxZoom ?? 10;
    const duration = options?.duration ?? 1500;
    map.fitBounds(
        [
            [bounds[0], bounds[1]],
            [bounds[2], bounds[3]],
        ],
        { padding, maxZoom, duration },
    );
}
