'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { Ruler } from 'lucide-react';
import { ToolButton } from './MapToolbar';
import { useExclusiveMapTool } from './activeMapTool';
import { useShortcuts } from '@/components/Map/keyboard/useShortcuts';
import {
    createToolMarker,
    ensureToolLineLayer,
    removeToolLayer,
    setToolLineData,
    toLngLat,
    type ToolLatLng,
} from '@/components/Map/maplibre/mapTools';
import { haversineMeters } from '@/utils/helpers/geo';
import { getSettings } from '@/hooks/useSettings';
import { formatDistanceMeters } from '@/utils/units/displayUnits';

interface DistanceToolProps {
    map: MapLibreMap | null;
}

const LINE_SOURCE_ID = 'distance-tool-line';
const LINE_LAYER_ID = 'distance-tool-line';
const TEMP_LINE_SOURCE_ID = 'distance-tool-temp-line';
const TEMP_LINE_LAYER_ID = 'distance-tool-temp-line';

/** The length in the unit chosen in Settings › Units › Distance. */
function segmentLabelHtml(distanceKm: number): string {
    return `<div style="color: #ffffff; font-size: 14px; font-weight: 600; white-space: nowrap; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);">${formatDistanceMeters(distanceKm * 1000, getSettings(), 2)}</div>`;
}

const VERTEX_DOT_HTML = `<div style="width: 10px; height: 10px; border-radius: 9999px; background: #ffffff; border: 1px solid rgba(255,255,255,0.9);"></div>`;

export function DistanceTool({ map }: DistanceToolProps) {
    const [active, setActive] = useState(false);
    const pointsRef = useRef<ToolLatLng[]>([]);
    const markersRef = useRef<MapLibreMarker[]>([]);
    const labelsRef = useRef<MapLibreMarker[]>([]);
    const tempLabelRef = useRef<MapLibreMarker | null>(null);

    const clearMeasurement = useCallback(() => {
        if (map) {
            setToolLineData(map, LINE_SOURCE_ID, []);
            setToolLineData(map, TEMP_LINE_SOURCE_ID, []);
        }
        for (const marker of markersRef.current) marker.remove();
        markersRef.current = [];
        for (const label of labelsRef.current) label.remove();
        labelsRef.current = [];
        pointsRef.current = [];
        if (tempLabelRef.current) {
            tempLabelRef.current.remove();
            tempLabelRef.current = null;
        }
    }, [map]);

    const handleClick = useCallback((event: { lngLat: { lat: number; lng: number }; originalEvent?: MouseEvent }) => {
        if (!map) return;
        // Toolbar button clicks bubble to the map container; ignore them.
        if (event.originalEvent?.target instanceof HTMLElement && event.originalEvent.target.closest('.ew-map-toolbar')) return;

        const point: ToolLatLng = { lat: event.lngLat.lat, lng: event.lngLat.lng };
        const prevPoint = pointsRef.current.length > 0 ? pointsRef.current[pointsRef.current.length - 1] : null;
        pointsRef.current.push(point);

        void createToolMarker(map, toLngLat(point), VERTEX_DOT_HTML, 10, 10, 'distance-vertex').then((marker) => {
            markersRef.current.push(marker);
        });

        setToolLineData(map, LINE_SOURCE_ID, [pointsRef.current.map(toLngLat)]);

        if (prevPoint) {
            const segmentDistance = haversineMeters(prevPoint, point) / 1000; // km
            const mid: [number, number] = [(prevPoint.lng + point.lng) / 2, (prevPoint.lat + point.lat) / 2];
            void createToolMarker(map, mid, segmentLabelHtml(segmentDistance), 0, 0, 'distance-label', 'top-left').then((label) => {
                labelsRef.current.push(label);
            });
        }
    }, [map]);

    const handleMouseMove = useCallback((event: { lngLat: { lat: number; lng: number } }) => {
        if (!map) return;

        if (pointsRef.current.length === 0) {
            setToolLineData(map, TEMP_LINE_SOURCE_ID, []);
            if (tempLabelRef.current) {
                tempLabelRef.current.remove();
                tempLabelRef.current = null;
            }
            return;
        }

        const lastPoint = pointsRef.current[pointsRef.current.length - 1];
        const currentPoint: ToolLatLng = { lat: event.lngLat.lat, lng: event.lngLat.lng };

        setToolLineData(map, TEMP_LINE_SOURCE_ID, [[toLngLat(lastPoint), toLngLat(currentPoint)]]);

        const dist = haversineMeters(lastPoint, currentPoint) / 1000;
        const mid: [number, number] = [(lastPoint.lng + currentPoint.lng) / 2, (lastPoint.lat + currentPoint.lat) / 2];
        if (tempLabelRef.current) {
            tempLabelRef.current.setLngLat(mid);
            const element = tempLabelRef.current.getElement();
            element.innerHTML = segmentLabelHtml(dist);
        } else {
            void createToolMarker(map, mid, segmentLabelHtml(dist), 0, 0, 'distance-temp-label', 'top-left').then((label) => {
                tempLabelRef.current = label;
            });
        }
    }, [map]);

    useEffect(() => {
        if (!map) return;

        if (active) {
            ensureToolLineLayer(map, LINE_SOURCE_ID, LINE_LAYER_ID, { color: '#ffffff', width: 3, dash: [5, 10] });
            ensureToolLineLayer(map, TEMP_LINE_SOURCE_ID, TEMP_LINE_LAYER_ID, { color: '#ffffff', width: 2, dash: [5, 8], opacity: 0.7 });
            map.on('click', handleClick);
            map.on('mousemove', handleMouseMove);
            map.getContainer().style.cursor = 'crosshair';
        } else {
            map.off('click', handleClick);
            map.off('mousemove', handleMouseMove);
            map.getContainer().style.cursor = '';
            setToolLineData(map, TEMP_LINE_SOURCE_ID, []);
            if (tempLabelRef.current) {
                tempLabelRef.current.remove();
                tempLabelRef.current = null;
            }
        }

        return () => {
            map.off('click', handleClick);
            map.off('mousemove', handleMouseMove);
            map.getContainer().style.cursor = '';
        };
    }, [map, active, handleClick, handleMouseMove]);

    useEffect(() => () => {
        for (const marker of markersRef.current) marker.remove();
        for (const label of labelsRef.current) label.remove();
        if (tempLabelRef.current) tempLabelRef.current.remove();
        markersRef.current = [];
        labelsRef.current = [];
        tempLabelRef.current = null;
        if (map) {
            removeToolLayer(map, LINE_SOURCE_ID, [LINE_LAYER_ID]);
            removeToolLayer(map, TEMP_LINE_SOURCE_ID, [TEMP_LINE_LAYER_ID]);
        }
    }, [map]);

    useExclusiveMapTool('distance', active, () => {
        clearMeasurement();
        setActive(false);
    });

    const toggleTool = () => {
        if (active) {
            clearMeasurement();
        }
        setActive(!active);
    };
    useShortcuts({ 'tool.measure': () => { toggleTool(); } });

    return (
        <ToolButton
            icon={<Ruler size={20} />}
            label="Measure Distance" shortcut="tool.measure"
            shortLabel="Measure"
            hint="Tap two points to measure"
            active={active}
            onClick={toggleTool}
        />
    );
}

