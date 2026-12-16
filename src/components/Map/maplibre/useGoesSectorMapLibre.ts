'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { GeoJSONSource, LineLayerSpecification, Map as MapLibreMap, SymbolLayerSpecification } from 'maplibre-gl';
import { getGoesSector } from '@edgewarn/web-utils/goes';
import { goesSectorStore } from '../layers/goes/goesSectorStore';
import { fitLngLatBounds } from './geojsonUtils';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from './layerOrder';
import { subscribeStyleRecovery } from './styleRecovery';

const SOURCE_ID = 'goes-sector-footprint';
const LINE_ID = 'goes-sector-outline';
const LABEL_ID = 'goes-sector-label';
// The basemap's own font: the default fontstack is not hosted by OpenFreeMap.
const LABEL_FONT = ['Noto Sans Regular'];
const ROOT_FONT_PX = 16;

/** Read the sector tokens from :root so the map uses the same colours and sizes as the stylesheet. */
function sectorTokens() {
    const style = getComputedStyle(document.documentElement);
    const read = (name: string) => style.getPropertyValue(name).trim();
    const px = (value: string) => (value.endsWith('rem') ? parseFloat(value) * ROOT_FONT_PX : parseFloat(value));
    return {
        M1: read('--goes-sector-m1'),
        M2: read('--goes-sector-m2'),
        halo: read('--goes-sector-halo'),
        line: px(read('--goes-sector-line')),
        label: px(read('--goes-sector-label')),
    };
}

function removeOutline(map: MapLibreMap): void {
    for (const id of [LABEL_ID, LINE_ID]) {
        try { if (map.getLayer(id)) map.removeLayer(id); } catch { /* style mid-teardown */ }
        unregisterLayerSlot(map, id);
    }
    try { if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID); } catch { /* style mid-teardown */ }
}

/**
 * Map side of the GOES sector switch: publishes the view for the off-screen notice, lets the panel's
 * "Show on map" move the camera, and outlines the drawn mesoscale frame, labelled with its name.
 * CONUS and Full Disk get no outline. The outline follows each frame's own box, so a moved sector visibly jumps.
 */
export function useGoesSectorMapLibre({ map, active }: { map: MapLibreMap | null; active: boolean }) {
    const { footprint } = useSyncExternalStore(goesSectorStore.subscribe, goesSectorStore.getSnapshot, goesSectorStore.getSnapshot);

    useEffect(() => {
        if (!map) return;
        const publish = () => {
            const b = map.getBounds();
            goesSectorStore.setView({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() });
        };
        publish();
        map.on('moveend', publish);
        goesSectorStore.registerFitter((b) => fitLngLatBounds(map, [b.west, b.south, b.east, b.north], { padding: 64, maxZoom: 7 }));
        return () => {
            map.off('moveend', publish);
            goesSectorStore.registerFitter(null);
        };
    }, [map]);

    useEffect(() => {
        if (!map) return;
        const draw = () => {
            if (!map.isStyleLoaded()) return;
            if (!active || !footprint || !getGoesSector(footprint.sector).meso || footprint.ring.length < 3) { removeOutline(map); return; }
            const tokens = sectorTokens();
            const color = tokens[footprint.sector as 'M1' | 'M2'];
            const ring = footprint.ring.map((p) => [p.lon, p.lat]);
            const data: GeoJSON.FeatureCollection = {
                type: 'FeatureCollection',
                features: [
                    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ring } },
                    // The ring starts at the box's north-west corner.
                    { type: 'Feature', properties: { label: getGoesSector(footprint.sector).label }, geometry: { type: 'Point', coordinates: ring[0] } },
                ],
            };
            const source = map.getSource(SOURCE_ID) as GeoJSONSource | undefined;
            if (source) source.setData(data);
            else map.addSource(SOURCE_ID, { type: 'geojson', data });
            if (!map.getLayer(LINE_ID)) {
                map.addLayer({
                    id: LINE_ID, type: 'line', source: SOURCE_ID, filter: ['==', ['geometry-type'], 'LineString'],
                    paint: { 'line-color': color, 'line-width': tokens.line },
                } as LineLayerSpecification, getBeforeId(map, LAYER_SLOT.rasterModel));
                trackLayer(map, LINE_ID, LAYER_SLOT.rasterModel);
            } else {
                map.setPaintProperty(LINE_ID, 'line-color', color);
            }
            if (!map.getLayer(LABEL_ID)) {
                map.addLayer({
                    id: LABEL_ID, type: 'symbol', source: SOURCE_ID, filter: ['==', ['geometry-type'], 'Point'],
                    layout: {
                        'text-field': ['get', 'label'], 'text-font': LABEL_FONT, 'text-size': tokens.label,
                        'text-anchor': 'top-left', 'text-offset': [0.4, 0.3], 'text-allow-overlap': true,
                    },
                    paint: { 'text-color': color, 'text-halo-color': tokens.halo, 'text-halo-width': tokens.line },
                } as SymbolLayerSpecification, getBeforeId(map, LAYER_SLOT.rasterModel));
                trackLayer(map, LABEL_ID, LAYER_SLOT.rasterModel);
            } else {
                map.setPaintProperty(LABEL_ID, 'text-color', color);
            }
        };
        draw();
        const stop = subscribeStyleRecovery(map, draw);
        return () => {
            stop();
        };
    }, [map, footprint, active]);

    useEffect(() => () => { if (map) removeOutline(map); }, [map]);
}
