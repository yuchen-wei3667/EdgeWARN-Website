'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadMapLibre } from '../Map/maplibre/loadMapLibre';
import { OPENFREEMAP_DARK_STYLE } from '../Map/maplibre/engine';
import styles from './Sounding.module.css';

interface Props {
    point: { lat: number; lon: number } | null;
    /** Centre of the model cell the point snaps to, drawn as a second, smaller mark. */
    cell: { lat: number; lon: number } | null;
    onPick: (lat: number, lon: number) => void;
}

const START_VIEW = { center: [-98, 39] as [number, number], zoom: 3 };
const POINT_ZOOM = 6;

const mark = (className: string): HTMLDivElement => {
    const element = document.createElement('div');
    element.className = className;
    return element;
};

function placeMarks(map: MapLibreMap, pin: Marker, cellMark: Marker, point: Props['point'], cell: Props['cell']): void {
    if (point) {
        pin.setLngLat([point.lon, point.lat]).addTo(map);
        if (!map.getBounds().contains([point.lon, point.lat])) map.easeTo({ center: [point.lon, point.lat], duration: 0 });
    } else pin.remove();
    if (cell) cellMark.setLngLat([cell.lon, cell.lat]).addTo(map); else cellMark.remove();
}

/** A small map to click a sounding point on. It moves the marker with the point and keeps the zoom the person chose. */
export function LocationMap({ point, cell, onPick }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const pinRef = useRef<Marker | null>(null);
    const cellRef = useRef<Marker | null>(null);
    const pickRef = useRef(onPick);
    const latest = useRef({ point, cell });
    useEffect(() => { pickRef.current = onPick; });

    useEffect(() => {
        let disposed = false;
        void loadMapLibre().then(({ Map, Marker: MapMarker }) => {
            const container = containerRef.current;
            if (disposed || !container) return;
            const first = latest.current.point;
            const map = new Map({
                container, style: OPENFREEMAP_DARK_STYLE, attributionControl: false,
                center: first ? [first.lon, first.lat] : START_VIEW.center, zoom: first ? POINT_ZOOM : START_VIEW.zoom,
            });
            map.dragRotate.disable();
            map.touchZoomRotate.disableRotation();
            map.on('click', (event) => pickRef.current(event.lngLat.lat, event.lngLat.lng));
            pinRef.current = new MapMarker({ element: mark(styles.pin) });
            cellRef.current = new MapMarker({ element: mark(styles.cellMark) });
            mapRef.current = map;
            placeMarks(map, pinRef.current, cellRef.current, latest.current.point, latest.current.cell);
        });
        return () => {
            disposed = true;
            mapRef.current?.remove();
            mapRef.current = null;
        };
    }, []);

    useEffect(() => {
        latest.current = { point, cell };
        const map = mapRef.current;
        if (map && pinRef.current && cellRef.current) placeMarks(map, pinRef.current, cellRef.current, point, cell);
    }, [point, cell]);

    return <div ref={containerRef} className={styles.locationMap} role="application" aria-label="Map: click to move the sounding point" />;
}
