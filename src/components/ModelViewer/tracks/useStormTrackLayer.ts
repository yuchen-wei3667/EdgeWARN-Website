'use client';

import { useEffect } from 'react';
import type { Map as MapLibreMap, MapMouseEvent, Popup as MapLibrePopup, PointLike } from 'maplibre-gl';
import { intensityCategory, positionAt } from '@edgewarn/web-utils/models';
import { stormDotText, type StormDot } from '@/utils/models/tracks/popup';
import type { HafsModel, StormTrack } from '@edgewarn/web-utils/models';
import styles from '../ModelViewer.module.css';
import { rootFontSizePx } from '@/utils/helpers/dom';

const SOURCE = 'viewer-storm-tracks';
/** The track dots, which take a click before the point readout does. */
export const STORM_DOTS_LAYER = `${SOURCE}-points`;
const POINTS_LAYER = STORM_DOTS_LAYER;

/** A track dot read back from the properties `trackFeatures` wrote. */
function dotOf(p: GeoJSON.GeoJsonProperties): StormDot {
    const num = (v: unknown) => typeof v === 'number' ? v : null;
    return {
        model: p?.model === 'hfsb' ? 'hfsb' as HafsModel : 'hfsa',
        validMs: Number(p?.validMs), leadHours: Number(p?.lead), lat: Number(p?.lat), lon: Number(p?.lon),
        windKt: num(p?.wind), pressureHpa: num(p?.pressure),
    };
}

/** The popup body as DOM nodes, so no track text is ever parsed as HTML. */
function dotPopupContent(dot: StormDot): HTMLElement {
    const text = stormDotText(dot);
    const root = document.createElement('div');
    const title = document.createElement('p');
    title.className = styles.dotTitle;
    title.textContent = text.title;
    const list = document.createElement('dl');
    list.className = styles.dotRows;
    for (const row of text.rows) {
        const term = document.createElement('dt');
        term.textContent = row.label;
        const value = document.createElement('dd');
        value.textContent = row.value;
        list.append(term, value);
    }
    root.append(title, list);
    return root;
}

/** GeoJSON coordinates are longitude, latitude in WGS84; split at the antimeridian. */
function trackFeatures(tracks: readonly StormTrack[], validMs: number | null) {
    return tracks.flatMap(track => {
        const lines: number[][][] = [[]];
        for (const point of track.points) {
            const line = lines[lines.length - 1];
            if (line.length && Math.abs(point.lon - line[line.length - 1][0]) > 180) lines.push([]);
            lines[lines.length - 1].push([point.lon, point.lat]);
        }
        const features: GeoJSON.Feature[] = lines.filter(line => line.length > 1).map(line => ({ type: 'Feature', properties: { kind: 'line', model: track.storm.model }, geometry: { type: 'LineString', coordinates: line } }));
        for (const p of track.points) features.push({ type: 'Feature', properties: { kind: 'point', category: intensityCategory(p.maxWindKt) ?? 'unknown', model: track.storm.model, lead: p.leadMinutes / 60, validMs: p.validMs, lat: p.lat, lon: p.lon, wind: p.maxWindKt, pressure: p.minPressureHpa }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
        const current = validMs === null ? null : positionAt(track.points, validMs);
        if (current) features.push({ type: 'Feature', properties: { kind: 'current', model: track.storm.model }, geometry: { type: 'Point', coordinates: [current.lon, current.lat] } });
        return features;
    });
}

export function useStormTrackLayer(map: MapLibreMap | null, tracks: readonly StormTrack[], validMs: number | null) {
    useEffect(() => {
        if (!map || !tracks.length) return;
        const source = SOURCE;
        const ids = [`${source}-lines`, POINTS_LAYER, `${source}-current`];
        const add = () => {
            if (!map.isStyleLoaded()) return;
            const root = map.getContainer().closest(`.${styles.root}`);
            if (!root) return;
            const token = (name: string) => getComputedStyle(root).getPropertyValue(name).trim();
            const rem = rootFontSizePx();
            if (!map.getSource(source)) map.addSource(source, { type: 'geojson', data: { type: 'FeatureCollection', features: trackFeatures(tracks, validMs) } });
            if (!map.getLayer(ids[0])) map.addLayer({ id: ids[0], type: 'line', source, filter: ['==', ['get', 'kind'], 'line'], paint: { 'line-color': ['match', ['get', 'model'], 'hfsa', token('--mv-track-hafsa'), token('--mv-track-hafsb')], 'line-width': parseFloat(token('--mv-track-width')) * rem } });
            if (!map.getLayer(ids[1])) map.addLayer({ id: ids[1], type: 'circle', source, filter: ['==', ['get', 'kind'], 'point'], paint: { 'circle-radius': parseFloat(token('--mv-track-dot')) * rem, 'circle-color': ['match', ['get', 'category'], 'td', token('--mv-cat-td'), 'ts', token('--mv-cat-ts'), '1', token('--mv-cat-1'), '2', token('--mv-cat-2'), '3', token('--mv-cat-3'), '4', token('--mv-cat-4'), '5', token('--mv-cat-5'), token('--mv-cat-td')], 'circle-stroke-color': token('--mv-surface'), 'circle-stroke-width': parseFloat(token('--mv-track-halo')) * rem } });
            if (!map.getLayer(ids[2])) map.addLayer({ id: ids[2], type: 'circle', source, filter: ['==', ['get', 'kind'], 'current'], paint: { 'circle-radius': parseFloat(token('--mv-track-dot')) * rem * 1.8, 'circle-color': token('--mv-surface'), 'circle-stroke-color': token('--mv-accent'), 'circle-stroke-width': parseFloat(token('--mv-track-halo')) * rem * 2 } });
        };
        add();
        map.on('styledata', add);
        return () => { map.off('styledata', add); for (const id of ids.reverse()) if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(source)) map.removeSource(source); };
    }, [map, tracks, validMs]);

    // Hover and click on a dot. Kept apart from the layer effect so a popup stays open while the playhead moves.
    useEffect(() => {
        if (!map || !tracks.length) return;
        const root = map.getContainer().closest(`.${styles.root}`);
        if (!root) return;
        const rem = rootFontSizePx();
        const token = (name: string) => parseFloat(getComputedStyle(root).getPropertyValue(name)) * rem;
        const hitRadius = token('--mv-dot-hit') / 2;
        const popupOffset = token('--mv-dot-popup-offset');
        let popup: MapLibrePopup | null = null;
        let closed = false;
        // A dot is a few pixels wide, so a tap or click anywhere inside the hit box counts; the nearest dot wins.
        const nearestDot = (point: PointLike) => {
            if (!map.getLayer(POINTS_LAYER)) return null;
            const { x, y } = Array.isArray(point) ? { x: point[0], y: point[1] } : point;
            const found = map.queryRenderedFeatures([[x - hitRadius, y - hitRadius], [x + hitRadius, y + hitRadius]], { layers: [POINTS_LAYER] });
            let best: { dot: StormDot; at: [number, number]; d: number } | null = null;
            for (const f of found) {
                if (f.geometry.type !== 'Point') continue;
                const [lng, lat] = f.geometry.coordinates as [number, number];
                const screen = map.project([lng, lat]);
                const d = Math.hypot(screen.x - x, screen.y - y);
                if (!best || d < best.d) best = { dot: dotOf(f.properties), at: [lng, lat], d };
            }
            return best;
        };
        const onMove = (event: MapMouseEvent) => { map.getCanvas().style.cursor = nearestDot(event.point) ? 'pointer' : ''; };
        const onClick = (event: MapMouseEvent) => {
            const hit = nearestDot(event.point);
            if (!hit) return;
            void import('maplibre-gl').then(({ Popup }) => {
                if (closed) return;
                popup?.remove();
                popup = new Popup({ closeButton: false, maxWidth: 'none', offset: popupOffset, className: styles.dotPopup })
                    .setLngLat(hit.at)
                    .setDOMContent(dotPopupContent(hit.dot))
                    .addTo(map);
            });
        };
        map.on('mousemove', onMove);
        map.on('click', onClick);
        return () => {
            closed = true;
            popup?.remove();
            map.off('mousemove', onMove);
            map.off('click', onClick);
            map.getCanvas().style.cursor = '';
        };
    }, [map, tracks]);
}
