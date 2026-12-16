'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { Circle } from 'lucide-react';
import { ToolButton } from './MapToolbar';
import { useExclusiveMapTool } from './activeMapTool';
import { useShortcuts } from '@/components/Map/keyboard/useShortcuts';
import {
    circlePolygonCoords,
    createToolMarker,
    ensureToolFillLayer,
    ensureToolLineLayer,
    removeToolLayer,
    setToolFillData,
    setToolLineData,
    type ToolLatLng,
} from '@/components/Map/maplibre/mapTools';
import { haversineMeters } from '@/utils/helpers/geo';
import { getSettings } from '@/hooks/useSettings';
import { formatDistanceMeters } from '@/utils/units/displayUnits';

interface CircleToolProps {
    map: MapLibreMap | null;
}

const CIRCLE_SOURCE_ID = 'circle-tool';
const CIRCLE_LAYER_BASE_ID = 'circle-tool';
const RADIUS_LINE_SOURCE_ID = 'circle-tool-radius';
const RADIUS_LINE_LAYER_ID = 'circle-tool-radius';
/** A second click closer than this to the centre cancels the circle. */
const MIN_RADIUS_METERS = 10;

/** The radius in the unit chosen in Settings › Units › Distance. */
function radiusLabelHtml(radiusKm: number): string {
    return `<div style="color: #ffffff; font-size: 14px; font-weight: 600; white-space: nowrap; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);">${formatDistanceMeters(radiusKm * 1000, getSettings(), 2)}</div>`;
}

export function CircleTool({ map }: CircleToolProps) {
    const [active, setActive] = useState(false);
    const radiusLabelRef = useRef<MapLibreMarker | null>(null);
    const centerRef = useRef<ToolLatLng | null>(null);
    const isDrawingRef = useRef(false);

    const clearCircle = useCallback(() => {
        if (map) {
            setToolFillData(map, CIRCLE_SOURCE_ID, []);
            setToolLineData(map, RADIUS_LINE_SOURCE_ID, []);
        }
        if (radiusLabelRef.current) {
            radiusLabelRef.current.remove();
            radiusLabelRef.current = null;
        }
        centerRef.current = null;
        isDrawingRef.current = false;
    }, [map]);

    const updateRadiusDisplay = useCallback((center: ToolLatLng, point: ToolLatLng, radius: number) => {
        if (!map) return;

        setToolLineData(map, RADIUS_LINE_SOURCE_ID, [[[center.lng, center.lat], [point.lng, point.lat]]]);

        const mid: [number, number] = [(center.lng + point.lng) / 2, (center.lat + point.lat) / 2];
        if (radiusLabelRef.current) {
            radiusLabelRef.current.setLngLat(mid);
            radiusLabelRef.current.getElement().innerHTML = radiusLabelHtml(radius / 1000);
        } else {
            void createToolMarker(map, mid, radiusLabelHtml(radius / 1000), 0, 0, 'radius-label', 'top-left').then((label) => {
                radiusLabelRef.current = label;
            });
        }
    }, [map]);

    // First click sets the centre, moving sets the radius, second click fixes it. A third click starts over.
    const handleClick = useCallback((point: ToolLatLng) => {
        if (!map) return;
        if (isDrawingRef.current && centerRef.current) {
            const radius = haversineMeters(centerRef.current, point);
            isDrawingRef.current = false;
            if (radius < MIN_RADIUS_METERS) clearCircle();
            else {
                setToolFillData(map, CIRCLE_SOURCE_ID, [circlePolygonCoords(centerRef.current, radius)]);
                updateRadiusDisplay(centerRef.current, point, radius);
            }
            return;
        }
        clearCircle();
        centerRef.current = point;
        isDrawingRef.current = true;
        setToolFillData(map, CIRCLE_SOURCE_ID, [circlePolygonCoords(point, 0)]);
    }, [map, clearCircle, updateRadiusDisplay]);

    const handleMove = useCallback((point: ToolLatLng) => {
        if (!map || !isDrawingRef.current || !centerRef.current) return;
        const radius = haversineMeters(centerRef.current, point);
        setToolFillData(map, CIRCLE_SOURCE_ID, [circlePolygonCoords(centerRef.current, radius)]);
        updateRadiusDisplay(centerRef.current, point, radius);
    }, [map, updateRadiusDisplay]);

    useEffect(() => {
        if (!map || !active) return;
        const container = map.getContainer();

        const onClick = (event: { lngLat: { lat: number; lng: number }; originalEvent?: MouseEvent }) => {
            // Toolbar button clicks bubble to the map container; ignore them.
            if (event.originalEvent?.target instanceof HTMLElement && event.originalEvent.target.closest('.ew-map-toolbar')) return;
            handleClick({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        };
        const onMove = (event: { lngLat: { lat: number; lng: number } }) => {
            handleMove({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        };

        ensureToolFillLayer(map, CIRCLE_SOURCE_ID, CIRCLE_LAYER_BASE_ID, '#ffffff', 0.08, 2, [8, 8]);
        ensureToolLineLayer(map, RADIUS_LINE_SOURCE_ID, RADIUS_LINE_LAYER_ID, { color: '#ffffff', width: 2 });
        map.on('click', onClick);
        map.on('mousemove', onMove);
        container.style.cursor = 'crosshair';

        return () => {
            map.off('click', onClick);
            map.off('mousemove', onMove);
            container.style.cursor = '';
        };
    }, [map, active, handleClick, handleMove]);

    useEffect(() => () => {
        if (radiusLabelRef.current) radiusLabelRef.current.remove();
        radiusLabelRef.current = null;
        if (map) {
            removeToolLayer(map, CIRCLE_SOURCE_ID, [`${CIRCLE_LAYER_BASE_ID}-fill`, `${CIRCLE_LAYER_BASE_ID}-line`]);
            removeToolLayer(map, RADIUS_LINE_SOURCE_ID, [RADIUS_LINE_LAYER_ID]);
        }
    }, [map]);

    useExclusiveMapTool('circle', active, () => {
        clearCircle();
        setActive(false);
    });

    const toggleTool = () => {
        if (active) {
            clearCircle();
        }
        setActive(!active);
    };
    useShortcuts({ 'tool.circle': () => { toggleTool(); } });

    return (
        <ToolButton
            icon={<Circle size={20} />}
            label="Draw Circle" shortcut="tool.circle"
            shortLabel="Range ring"
            hint="Click the centre, then click the edge"
            active={active}
            onClick={toggleTool}
        />
    );
}

