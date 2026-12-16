'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { RaobStation } from '@edgewarn/web-utils/met';
import { LAYER_SLOT } from '../../Map/maplibre/layerOrder';
import { ensureOverlayLayers, removeOverlay, setOverlayData, type OverlayLayerDef } from '../../Map/maplibre/geojsonOverlay';
import styles from '../ModelViewer.module.css';
import { rootFontSizePx } from '@/utils/helpers/dom';

const SOURCE = 'viewer-raob';
/** The stations' tap target, which takes a click before the point readout does. */
export const RAOB_HIT_LAYER = `${SOURCE}-hit`;
const HIT = RAOB_HIT_LAYER;
const DOTS = `${SOURCE}-dots`;
const LABELS = `${SOURCE}-labels`;
const LABEL_MIN_ZOOM = 4;
const LABEL_FONT = ['Noto Sans Regular'];

interface Options {
    stations: readonly RaobStation[];
    selectedId: string | null;
    hoverId: string | null;
    onPick(id: string): void;
}

const code = (station: RaobStation): string => station.id.replace(/^_/, '');

function collection({ stations, selectedId, hoverId }: Options): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: stations.map((s) => ({
            type: 'Feature',
            properties: { id: s.id, code: code(s), state: s.id === selectedId ? 2 : s.id === hoverId ? 1 : 0 },
            geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        })),
    };
}

/**
 * The radiosonde sites drawn on every visible viewer map while the RAOB menu is open: a dot and a code for each, the hovered
 * and chosen ones larger. Clicking a dot picks the site, the same as its row in the list.
 */
export function useRaobMapLayer(maps: readonly MapLibreMap[], enabled: boolean, options: Options) {
    const latest = useRef(options);
    useEffect(() => { latest.current = options; });

    useEffect(() => {
        if (!enabled) return;
        const cleanups = maps.map((map) => {
            const root = map.getContainer().closest(`.${styles.root}`);
            if (!root) return () => {};
            const rem = rootFontSizePx();
            const read = (name: string) => getComputedStyle(root).getPropertyValue(name).trim();
            const size = (name: string) => parseFloat(read(name)) * rem;
            const state = ['get', 'state'];
            const defs: OverlayLayerDef[] = [
                { id: HIT, kind: 'circle', slot: LAYER_SLOT.stations, paint: { 'circle-radius': size('--mv-dot-hit') / 2, 'circle-opacity': 0 } },
                {
                    id: DOTS, kind: 'circle', slot: LAYER_SLOT.stations,
                    paint: {
                        'circle-radius': ['match', state, 2, size('--mv-raob-dot-chosen'), 1, size('--mv-raob-dot-hover'), size('--mv-raob-dot')],
                        'circle-color': ['match', state, 2, read('--mv-text'), read('--mv-accent')],
                        'circle-stroke-color': ['match', state, 2, read('--mv-accent'), read('--mv-surface')],
                        'circle-stroke-width': size('--mv-raob-halo'),
                    },
                },
                {
                    id: LABELS, kind: 'symbol', slot: LAYER_SLOT.labels, minzoom: LABEL_MIN_ZOOM,
                    layout: { 'text-field': ['get', 'code'], 'text-font': LABEL_FONT, 'text-size': size('--mv-text-xs'), 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-allow-overlap': false },
                    paint: { 'text-color': read('--mv-text'), 'text-halo-color': read('--mv-surface'), 'text-halo-width': size('--mv-raob-halo') },
                },
            ];
            const add = () => {
                if (!map.isStyleLoaded()) return;
                if (!map.getSource(SOURCE) || !map.getLayer(DOTS)) ensureOverlayLayers(map, SOURCE, defs, collection(latest.current));
            };
            const click = (event: { features?: GeoJSON.Feature[] }) => {
                const id = event.features?.[0]?.properties?.id;
                if (typeof id === 'string') latest.current.onPick(id);
            };
            const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
            const leave = () => { map.getCanvas().style.cursor = ''; };
            add();
            map.on('styledata', add);
            map.on('click', HIT, click);
            map.on('mouseenter', HIT, enter);
            map.on('mouseleave', HIT, leave);
            return () => {
                map.off('styledata', add);
                map.off('click', HIT, click);
                map.off('mouseenter', HIT, enter);
                map.off('mouseleave', HIT, leave);
                leave();
                removeOverlay(map, SOURCE, [LABELS, DOTS, HIT]);
            };
        });
        return () => { for (const stop of cleanups) stop(); };
    }, [maps, enabled]);

    const { stations, selectedId, hoverId } = options;
    useEffect(() => {
        if (!enabled) return;
        const data = collection({ stations, selectedId, hoverId } as Options);
        for (const map of maps) setOverlayData(map, SOURCE, data);
    }, [maps, enabled, stations, selectedId, hoverId]);
}
