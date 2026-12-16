'use client';

import type { Map as MapLibreMap } from 'maplibre-gl';
import { GEOGRAPHIC_BOUNDARY_STYLE } from '../../../config/geographicBoundaries.ts';

/**
 * Centralized MapLibre layer-order registry.
 *
 * Broad order:
 *
 * 1. OpenFreeMap basemap (style)
 * 2. Outlook and background polygons
 * 3. EWMRS radar and satellite imagery
 * 4. HRRR, NEXRAD, NOHRSC, and other raster/model layers
 * 5. Basemap geographic boundaries, then model isobar lines
 * 6. Alerts, discussions, and storm cells
 * 7. Reports, observations, station markers, labels, and drawing tools
 */

export const LAYER_SLOT = {
    outlookBackground: 'outlook-background',
    raster: 'raster',
    rasterModel: 'raster-model',
    boundaries: 'boundaries',
    isobars: 'isobars',
    alerts: 'alerts',
    discussions: 'discussions',
    cells: 'cells',
    reports: 'reports',
    observations: 'observations',
    stations: 'stations',
    labels: 'labels',
    draw: 'draw',
} as const;

export type LayerSlot = (typeof LAYER_SLOT)[keyof typeof LAYER_SLOT];

const SLOT_ORDER: LayerSlot[] = [
    LAYER_SLOT.outlookBackground,
    LAYER_SLOT.raster,
    LAYER_SLOT.rasterModel,
    LAYER_SLOT.boundaries,
    LAYER_SLOT.isobars,
    LAYER_SLOT.alerts,
    LAYER_SLOT.discussions,
    LAYER_SLOT.cells,
    LAYER_SLOT.reports,
    LAYER_SLOT.observations,
    LAYER_SLOT.stations,
    LAYER_SLOT.labels,
    LAYER_SLOT.draw,
];

/**
 * layerId -> slot assignment for deterministic `beforeId` decisions, per map: the split view's
 * second map uses the same layer ids, and removing a layer there must not unregister the other's.
 */
const layerSlotsByMap = new WeakMap<MapLibreMap, Map<string, LayerSlot>>();

function slotsOf(map: MapLibreMap): Map<string, LayerSlot> {
    let slots = layerSlotsByMap.get(map);
    if (!slots) {
        slots = new Map();
        layerSlotsByMap.set(map, slots);
    }
    return slots;
}

export function unregisterLayerSlot(map: MapLibreMap | null | undefined, layerId: string): void {
    if (map) layerSlotsByMap.get(map)?.delete(layerId);
}

function slotIndex(slot: LayerSlot): number {
    return SLOT_ORDER.indexOf(slot);
}

/**
 * Find the first existing layer id belonging to a later slot so a new layer
 * can be inserted before it. Returns undefined when the layer belongs on top.
 */
export function getBeforeId(map: MapLibreMap, slot: LayerSlot): string | undefined {
    const target = slotIndex(slot);
    const style = map.getStyle();
    const layers = style?.layers ?? [];
    const slots = layerSlotsByMap.get(map);
    for (const layer of layers) {
        const assigned = slots?.get(layer.id);
        if (assigned !== undefined && slotIndex(assigned) > target) {
            return layer.id;
        }
    }
    return undefined;
}

/** Insert `layerId` bookkeeping after the layer is added to the map. */
export function trackLayer(map: MapLibreMap, layerId: string, slot: LayerSlot): void {
    if (map.getLayer(layerId)) slotsOf(map).set(layerId, slot);
}

/** Lift administrative lines and outline land along the basemap's water polygons on every style load. */
export function keepGeographicBoundariesAboveImagery(map: MapLibreMap): void {
    const arrange = () => {
        for (const layer of map.getStyle()?.layers ?? []) {
            if (layer.type !== 'fill' || layer['source-layer'] !== 'water') continue;
            const id = `ew-land-boundary-${layer.id}`;
            if (map.getLayer(id)) continue;
            map.addLayer({
                id, type: 'line', source: layer.source, 'source-layer': layer['source-layer'],
                ...(layer.filter ? { filter: layer.filter } : {}),
                ...(layer.minzoom !== undefined ? { minzoom: layer.minzoom } : {}),
                ...(layer.maxzoom !== undefined ? { maxzoom: layer.maxzoom } : {}),
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': GEOGRAPHIC_BOUNDARY_STYLE.color,
                    'line-opacity': GEOGRAPHIC_BOUNDARY_STYLE.opacity,
                    'line-width': [...GEOGRAPHIC_BOUNDARY_STYLE.width],
                },
            }, getBeforeId(map, LAYER_SLOT.boundaries));
            trackLayer(map, id, LAYER_SLOT.boundaries);
        }
        const boundaries = (map.getStyle()?.layers ?? []).filter(
            (layer) => layer.type === 'line' && 'source-layer' in layer
                && (layer['source-layer'] === 'boundary' || layer['source-layer'] === 'water'),
        );
        for (const layer of boundaries) {
            map.moveLayer(layer.id, getBeforeId(map, LAYER_SLOT.boundaries));
            trackLayer(map, layer.id, LAYER_SLOT.boundaries);
        }
    };
    map.on('style.load', arrange);
    if (map.isStyleLoaded()) arrange();
}
