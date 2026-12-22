'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { ChartArea } from 'lucide-react';
import { ToolButton } from '../../UI/MapControls/MapToolbar';
import { useExclusiveMapTool } from '../../UI/MapControls/activeMapTool';
import { createToolMarker, ensureToolLineLayer, removeToolLayer, setToolLineData, toLngLat, type ToolLatLng } from '../../Map/maplibre/mapTools';
import type { SectionLine } from '@/utils/models/crossSection';
import { wrap180 } from '@/utils/helpers/geo';

const LINE_SOURCE_ID = 'cross-section-line';
const LINE_LAYER_ID = 'cross-section-line';
const TEMP_SOURCE_ID = 'cross-section-temp-line';
const TEMP_LAYER_ID = 'cross-section-temp-line';

/** The two ends, lettered as the section's left and right edges are. */
const endHtml = (letter: string) => `<div style="display:grid;place-items:center;width:18px;height:18px;border-radius:9999px;background:#22d3ee;color:#060c1a;font:600 11px Sora,system-ui,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,0.6);">${letter}</div>`;

interface Props {
    map: MapLibreMap | null;
    line: SectionLine | null;
    onLine: (line: SectionLine) => void;
}

/**
 * The cross-section tool on the model viewer's toolbar: press it, tap the start and the end of the line on the map,
 * and the section opens. The line stays on the map, A to B, while the section is open; pressing the tool again draws
 * a new one.
 */
export function CrossSectionTool({ map, line, onLine }: Props) {
    const [active, setActive] = useState(false);
    const startRef = useRef<ToolLatLng | null>(null);
    const startMarkerRef = useRef<MapLibreMarker | null>(null);

    const clearPick = useCallback(() => {
        startRef.current = null;
        startMarkerRef.current?.remove();
        startMarkerRef.current = null;
        if (map) setToolLineData(map, TEMP_SOURCE_ID, []);
    }, [map]);

    // The chosen line and its lettered ends.
    useEffect(() => {
        if (!map || !line) return;
        ensureToolLineLayer(map, LINE_SOURCE_ID, LINE_LAYER_ID, { color: '#22d3ee', width: 3 });
        setToolLineData(map, LINE_SOURCE_ID, [[toLngLat(line.a), toLngLat(line.b)]]);
        const markers: MapLibreMarker[] = [];
        let gone = false;
        for (const [point, letter] of [[line.a, 'A'], [line.b, 'B']] as const) {
            void createToolMarker(map, toLngLat(point), endHtml(letter), 18, 18, 'cross-section-end').then((marker) => {
                if (gone) marker.remove(); else markers.push(marker);
            });
        }
        return () => {
            gone = true;
            for (const marker of markers) marker.remove();
            removeToolLayer(map, LINE_SOURCE_ID, [LINE_LAYER_ID]);
        };
    }, [map, line]);

    const handleClick = useCallback((event: { lngLat: { lat: number; lng: number }; originalEvent?: MouseEvent }) => {
        if (!map) return;
        // Toolbar presses bubble to the map container; they are not points.
        if (event.originalEvent?.target instanceof HTMLElement && event.originalEvent.target.closest('.ew-map-toolbar')) return;
        const point: ToolLatLng = { lat: event.lngLat.lat, lng: event.lngLat.lng };
        if (!startRef.current) {
            startRef.current = point;
            void createToolMarker(map, toLngLat(point), endHtml('A'), 18, 18, 'cross-section-end').then((marker) => {
                if (startRef.current === point) startMarkerRef.current = marker; else marker.remove();
            });
            return;
        }
        const a = startRef.current;
        clearPick();
        setActive(false);
        // The shorter way round the world, as the section is cut, so the line on the map matches it.
        onLine({ a, b: { lat: point.lat, lng: a.lng + wrap180(point.lng - a.lng) } });
    }, [map, onLine, clearPick]);

    const handleMove = useCallback((event: { lngLat: { lat: number; lng: number } }) => {
        if (!map || !startRef.current) return;
        setToolLineData(map, TEMP_SOURCE_ID, [[toLngLat(startRef.current), [event.lngLat.lng, event.lngLat.lat]]]);
    }, [map]);

    useEffect(() => {
        if (!map || !active) return;
        ensureToolLineLayer(map, TEMP_SOURCE_ID, TEMP_LAYER_ID, { color: '#22d3ee', width: 2, dash: [4, 6], opacity: 0.8 });
        map.on('click', handleClick);
        map.on('mousemove', handleMove);
        map.getContainer().style.cursor = 'crosshair';
        return () => {
            map.off('click', handleClick);
            map.off('mousemove', handleMove);
            map.getContainer().style.cursor = '';
            removeToolLayer(map, TEMP_SOURCE_ID, [TEMP_LAYER_ID]);
        };
    }, [map, active, handleClick, handleMove]);

    useExclusiveMapTool('cross-section', active, () => {
        clearPick();
        setActive(false);
    });

    const toggle = () => {
        if (active) clearPick();
        setActive(!active);
    };

    return (
        <ToolButton
            icon={<ChartArea size={20} />}
            label="Cross section"
            shortLabel="Section"
            hint="Tap the start and end of the line"
            active={active}
            onClick={toggle}
        />
    );
}
