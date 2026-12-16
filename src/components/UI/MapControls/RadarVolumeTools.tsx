'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MapLibreMap, MapMouseEvent, Marker as MapLibreMarker } from 'maplibre-gl';
import { Box, ChartArea } from 'lucide-react';
import { ToolButton } from './MapToolbar';
import { useExclusiveMapTool } from './activeMapTool';
import { useShortcuts } from '@/components/Map/keyboard/useShortcuts';
import type { RadarVolumeApi, VolumeTool } from '@/components/Map/hooks/useRadarVolume';
import { isVolumeSupported } from '@/components/Map/layers/mrmsVolume/volumeClientSingleton';
import {
    ensureToolFillLayer, ensureToolLineLayer, removeToolLayer, setToolFillData, setToolLineData,
} from '@/components/Map/maplibre/mapTools';
import styles from '@/components/Map/ui/radarVolume/radarVolume.module.css';
import { readVolumeMapTokens } from '@/components/Map/ui/radarVolume/volumeTokens';
import { VOLUME_MAX_BOX_MILES, VOLUME_MAX_MILES } from '@/config/mrmsVolume';
import { clampBox, clampLine, milesOf, type LatLng, type VolumeBox, type VolumeLine } from '@edgewarn/web-utils/mrms';

interface RadarVolumeToolsProps {
    map: MapLibreMap | null;
    volume: RadarVolumeApi;
    /** The open NEXRAD station's loaded volume count, or null when no station is open. */
    stationVolumes: number | null;
}

const LINE_SOURCE = 'radar-volume-line';
const LINE_HALO_LAYER = 'radar-volume-line-halo';
const LINE_LAYER = 'radar-volume-line';
const BOX_SOURCE = 'radar-volume-box';
const BOX_LAYER = 'radar-volume-box';
const BOX_FILL_OPACITY = 0.16;
/** A press that moves less than this is a click, not a drawing. */
const MIN_DRAG_PX = 4;
/** How near (px) a press must be to a handle to pick it up. */
const HANDLE_HIT_PX = 14;
/** Shapes smaller than this are discarded. */
const MIN_SHAPE_MILES = 0.5;

type DragKind = 'line' | 'box';
interface Drag {
    kind: DragKind;
    /** The end that stays put. */
    anchor: LatLng;
    /** Whether the press picked up an existing handle (A or B of the line). */
    movesA: boolean;
    startX: number;
    startY: number;
    moved: boolean;
    line: VolumeLine | null;
    box: VolumeBox | null;
}

const lineTag = (line: VolumeLine) => `${milesOf(line.lengthM).toFixed(1)} mi${line.clamped ? ` · max ${VOLUME_MAX_MILES}` : ''}`;
const boxTag = (box: VolumeBox) => `${milesOf(box.widthM).toFixed(1)} × ${milesOf(box.heightM).toFixed(1)} mi${box.clamped ? ` · max ${VOLUME_MAX_BOX_MILES}` : ''}`;

/**
 * Two map tools: Vertical profile (press and drag a line, V) and 3D volume (press and drag a box, B).
 * The map holds at most one of each; drawing again replaces the old shape, and the ends of a finished
 * shape can be dragged while its tool is on. The line and each box side stop at 96 mi while dragging.
 */
export function RadarVolumeTools({ map, volume, stationVolumes }: RadarVolumeToolsProps) {
    const { tool, setTool, line, box, commitLine, commitBox, hover } = volume;
    const supported = isVolumeSupported();
    // In radar mode with no sweeps loaded there is nothing to read yet, so the buttons wait with the sheet.
    const waitingForStation = supported && stationVolumes === 0;
    const available = supported && !waitingForStation;
    const disabledReason = !supported
        ? 'Not supported in this browser'
        : waitingForStation ? 'Waiting for station data' : undefined;
    const [ready, setReady] = useState(false);
    const markerClass = useRef<typeof MapLibreMarker | null>(null);
    const markers = useRef(new Map<string, MapLibreMarker>());
    const drag = useRef<Drag | null>(null);
    const dragPanWasOn = useRef(false);
    // Handlers read the current shapes from here, so committing a shape never re-registers them.
    const shapes = useRef({ line, box });
    useEffect(() => {
        shapes.current = { line, box };
    });

    useExclusiveMapTool('radar-volume', tool !== null, () => setTool(null));

    useEffect(() => {
        let alive = true;
        void import('maplibre-gl').then((mod) => {
            if (!alive) return;
            markerClass.current = mod.Marker;
            setReady(true);
        });
        return () => { alive = false; };
    }, []);

    const putMarker = useCallback((key: string, at: LatLng | null, className: string, text: string, anchor: 'center' | 'top-left' | 'bottom-left' = 'center', data?: string) => {
        const Marker = markerClass.current;
        const existing = markers.current.get(key);
        if (!map || !Marker || !at) {
            existing?.remove();
            markers.current.delete(key);
            return;
        }
        if (existing) {
            existing.setLngLat([at.lng, at.lat]);
            const element = existing.getElement();
            if (element.textContent !== text) element.textContent = text;
            element.dataset.clamped = data ?? '';
            return;
        }
        const element = document.createElement('div');
        element.className = `${styles.marker} ${className}`;
        element.textContent = text;
        if (data) element.dataset.clamped = data;
        const marker = new Marker({ element, anchor }).setLngLat([at.lng, at.lat]).addTo(map);
        markers.current.set(key, marker);
    }, [map]);

    // Adds the map layers if they are missing (style not ready at mount, or the style was reloaded).
    const ensureLayers = useCallback(() => {
        if (!map || (map.getLayer(LINE_LAYER) && map.getLayer(`${BOX_LAYER}-line`))) return;
        const tokens = readVolumeMapTokens();
        ensureToolLineLayer(map, LINE_SOURCE, LINE_HALO_LAYER, { color: tokens.halo, width: tokens.haloWidth });
        ensureToolLineLayer(map, LINE_SOURCE, LINE_LAYER, { color: tokens.draw, width: tokens.lineWidth });
        ensureToolFillLayer(map, BOX_SOURCE, BOX_LAYER, tokens.draw, BOX_FILL_OPACITY, tokens.outlineWidth, tokens.dash);
    }, [map]);

    const renderLine = useCallback((shape: VolumeLine | null) => {
        if (!map) return;
        ensureLayers();
        setToolLineData(map, LINE_SOURCE, shape ? [[[shape.a.lng, shape.a.lat], [shape.b.lng, shape.b.lat]]] : []);
        putMarker('line-a', shape?.a ?? null, styles.pin, 'A');
        putMarker('line-b', shape?.b ?? null, styles.pin, 'B');
        const mid = shape ? { lat: (shape.a.lat + shape.b.lat) / 2, lng: (shape.a.lng + shape.b.lng) / 2 } : null;
        putMarker('line-tag', mid, styles.tag, shape ? lineTag(shape) : '', 'bottom-left', shape?.clamped ? 'true' : '');
    }, [map, putMarker, ensureLayers]);

    const renderBox = useCallback((shape: VolumeBox | null) => {
        if (!map) return;
        ensureLayers();
        const ring: Array<[number, number]> | null = shape
            ? [[shape.west, shape.north], [shape.east, shape.north], [shape.east, shape.south], [shape.west, shape.south], [shape.west, shape.north]]
            : null;
        setToolFillData(map, BOX_SOURCE, ring ? [ring] : []);
        putMarker('box-nw', shape ? { lat: shape.north, lng: shape.west } : null, styles.corner, '');
        putMarker('box-ne', shape ? { lat: shape.north, lng: shape.east } : null, styles.corner, '');
        putMarker('box-se', shape ? { lat: shape.south, lng: shape.east } : null, styles.corner, '');
        putMarker('box-sw', shape ? { lat: shape.south, lng: shape.west } : null, styles.corner, '');
        putMarker('box-tag', shape ? { lat: shape.south, lng: shape.west } : null, styles.tag, shape ? boxTag(shape) : '', 'top-left', shape?.clamped ? 'true' : '');
    }, [map, putMarker, ensureLayers]);

    // The map layers exist for the life of the tools.
    useEffect(() => {
        if (!map) return;
        ensureLayers();
        map.on('style.load', ensureLayers);
        const created = markers.current;
        return () => {
            map.off('style.load', ensureLayers);
            for (const marker of created.values()) marker.remove();
            created.clear();
            removeToolLayer(map, LINE_SOURCE, [LINE_LAYER, LINE_HALO_LAYER]);
            removeToolLayer(map, BOX_SOURCE, [`${BOX_LAYER}-fill`, `${BOX_LAYER}-line`]);
        };
    }, [map, ensureLayers]);

    // Committed shapes (and removals from the window) are drawn from state.
    useEffect(() => {
        if (drag.current) return;
        renderLine(line);
        renderBox(box);
    }, [line, box, renderLine, renderBox, ready]);

    useEffect(() => {
        const point = hover ? { lat: hover.lat, lng: hover.lng } : null;
        putMarker('hover', point, styles.hoverRing, '');
    }, [hover, putMarker, ready]);

    const cancelDrag = useCallback(() => {
        if (!drag.current) return;
        drag.current = null;
        renderLine(shapes.current.line);
        renderBox(shapes.current.box);
    }, [renderLine, renderBox]);

    // Tool on: crosshair, no panning. Off: put both back.
    useEffect(() => {
        if (!map || !tool) return;
        const container = map.getContainer();
        dragPanWasOn.current = map.dragPan.isEnabled();
        map.dragPan.disable();
        container.style.cursor = 'crosshair';
        return () => {
            if (dragPanWasOn.current) map.dragPan.enable();
            container.style.cursor = '';
            cancelDrag();
        };
    }, [map, tool, cancelDrag]);

    // Press, drag and release on the map.
    useEffect(() => {
        if (!map || !tool) return;

        const handleAt = (point: LatLng, shapePoints: LatLng[]): number => {
            const screen = map.project([point.lng, point.lat]);
            let best = -1, bestDistance = HANDLE_HIT_PX;
            shapePoints.forEach((p, i) => {
                const at = map.project([p.lng, p.lat]);
                const distance = Math.hypot(at.x - screen.x, at.y - screen.y);
                if (distance <= bestDistance) { bestDistance = distance; best = i; }
            });
            return best;
        };

        const onDown = (event: MapMouseEvent) => {
            const original = event.originalEvent;
            if (original.button !== 0) return;
            const target = original.target as HTMLElement | null;
            if (target?.closest('.ew-map-toolbar') || !target?.closest('.maplibregl-canvas-container')) return;
            const point = { lat: event.lngLat.lat, lng: event.lngLat.lng };
            const { line, box } = shapes.current;
            let anchor = point;
            let movesA = false;
            if (tool === 'profile' && line) {
                const hit = handleAt(point, [line.a, line.b]);
                if (hit === 0) { anchor = line.b; movesA = true; } else if (hit === 1) anchor = line.a;
            } else if (tool === 'box' && box) {
                const corners: LatLng[] = [{ lat: box.north, lng: box.west }, { lat: box.north, lng: box.east }, { lat: box.south, lng: box.east }, { lat: box.south, lng: box.west }];
                const hit = handleAt(point, corners);
                if (hit >= 0) anchor = corners[(hit + 2) % 4];
            }
            drag.current = { kind: tool === 'profile' ? 'line' : 'box', anchor, movesA, startX: event.point.x, startY: event.point.y, moved: false, line: null, box: null };
            original.preventDefault();
        };

        const onMove = (event: MapMouseEvent) => {
            const current = drag.current;
            if (!current) return;
            if (!current.moved && Math.hypot(event.point.x - current.startX, event.point.y - current.startY) < MIN_DRAG_PX) return;
            current.moved = true;
            const point = { lat: event.lngLat.lat, lng: event.lngLat.lng };
            if (current.kind === 'line') {
                const next = clampLine(current.anchor, point);
                current.line = current.movesA ? { ...next, a: next.b, b: next.a } : next;
                renderLine(current.line);
            } else {
                current.box = clampBox(current.anchor, point);
                renderBox(current.box);
            }
        };

        const onUp = () => {
            const current = drag.current;
            if (!current) return;
            drag.current = null;
            if (current.moved && current.line && milesOf(current.line.lengthM) >= MIN_SHAPE_MILES) commitLine(current.line);
            else if (current.moved && current.box && Math.min(milesOf(current.box.widthM), milesOf(current.box.heightM)) >= MIN_SHAPE_MILES) commitBox(current.box);
            else { renderLine(shapes.current.line); renderBox(shapes.current.box); }
        };

        map.on('mousedown', onDown);
        map.on('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        return () => {
            map.off('mousedown', onDown);
            map.off('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
    }, [map, tool, commitLine, commitBox, renderLine, renderBox]);

    // Esc cancels a drawing in progress before anything else sees it.
    useEffect(() => {
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || !drag.current) return;
            event.preventDefault();
            event.stopPropagation();
            cancelDrag();
        };
        document.addEventListener('keydown', onEscape, true);
        return () => document.removeEventListener('keydown', onEscape, true);
    }, [cancelDrag]);

    // V and B switch the tools; a key press and a click on the same tool do the same thing.
    const pickTool = (next: VolumeTool) => {
        if (!available) return false;
        setTool(tool === next ? null : next);
    };
    useShortcuts({ 'tool.profile': () => pickTool('profile'), 'tool.box': () => pickTool('box') });

    return (
        <>
            <ToolButton
                icon={<ChartArea size={20} />}
                label="Vertical profile" shortcut="tool.profile" disabledReason={disabledReason}
                shortLabel="Profile"
                hint="Drag a line across the storm"
                active={tool === 'profile'}
                disabled={!available}
                onClick={() => setTool(tool === 'profile' ? null : 'profile')}
            />
            <ToolButton
                icon={<Box size={20} />}
                label="3D volume" shortcut="tool.box" disabledReason={disabledReason}
                shortLabel="3D"
                hint="Drag a box around the storm"
                active={tool === 'box'}
                disabled={!available}
                onClick={() => setTool(tool === 'box' ? null : 'box')}
            />
            {map && tool && createPortal(
                <div className={styles.hint} role="status">
                    {tool === 'profile'
                        ? `Drag a line across the storm · up to ${VOLUME_MAX_MILES} mi · Esc cancels`
                        : `Drag a box around the storm · up to ${VOLUME_MAX_BOX_MILES} × ${VOLUME_MAX_BOX_MILES} mi · Esc cancels`}
                </div>,
                map.getContainer(),
            )}
        </>
    );
}

