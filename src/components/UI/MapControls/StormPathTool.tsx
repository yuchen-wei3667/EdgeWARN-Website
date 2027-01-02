'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { Navigation } from 'lucide-react';
import { ToolButton, useToolLayout } from './MapToolbar';
import { useExclusiveMapTool } from './activeMapTool';
import { useShortcuts } from '@/components/Map/keyboard/useShortcuts';
import { calculateDestination, calculateBearing } from '@edgewarn/web-utils/geo';
import {
    containerPointToLngLat,
    createToolMarker,
    ensureToolCircleLayer,
    ensureToolFillLayer,
    ensureToolLineLayer,
    removeToolLayer,
    setToolCircleData,
    setToolFillData,
    setToolLineData,
    toLngLat,
    type ToolLatLng,
} from '@/components/Map/maplibre/mapTools';
import { haversineMeters } from '@/utils/helpers/geo';

interface StormPathToolProps {
    map: MapLibreMap | null;
}

const PATH_SOURCE_ID = 'storm-path-cone';
const PATH_LAYER_BASE_ID = 'storm-path-cone';
const CENTER_LINE_SOURCE_ID = 'storm-path-center';
const CENTER_LINE_LAYER_ID = 'storm-path-center';
const AHEAD_SOURCE_ID = 'storm-path-ahead';
const AHEAD_LAYER_ID = 'storm-path-ahead';
const DOTS_SOURCE_ID = 'storm-path-dots';
const DOTS_LAYER_ID = 'storm-path-dots';
const DRAG_LINE_SOURCE_ID = 'storm-path-drag';
const DRAG_LINE_LAYER_ID = 'storm-path-drag';

const TIME_STEPS_MINUTES = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60];
const KNOTS_TO_MS = 0.514444;
/** The solid arrow ends at this position; the track runs on dashed past it. */
const ARROW_MINUTES = 30;
const TAG_EVERY_MINUTES = 15;
const PATH_ARROW_COLOR = '#ef4444';

/**
 * A tag pointing along the track with the clock time the storm gets there. Tags alternate sides of
 * the track, and flip end for end on westward tracks so their words stay upright.
 */
function pathTagHtml(minutes: number, bearing: number, now: number): string {
    const along = ((bearing - 90 + 540) % 360) - 180;
    const flipped = along > 90 || along < -90;
    const angle = flipped ? along + 180 : along;
    const side = (minutes / TAG_EVERY_MINUTES) % 2 === 1 ? 1 : -1;
    const clock = new Date(now + minutes * 60_000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
    return `<div class="ew-path-tag" style="--pp-deg:${angle}deg;--pp-side:${side}"${flipped ? ' data-flip' : ''}${minutes === ARROW_MINUTES ? ' data-current' : ''}>`
        + `<b>${clock}</b> <span>${minutes} min</span></div>`;
}

export function StormPathTool({ map }: StormPathToolProps) {
    const { layout, classes, panelSlot } = useToolLayout();
    const [active, setActive] = useState(false);
    const [speed, setSpeed] = useState<number>(30); // knots
    const [isDragging, setIsDragging] = useState(false);

    const originRef = useRef<ToolLatLng | null>(null);
    const directionRef = useRef<number | null>(null);
    const speedRef = useRef<number>(speed);
    const labelsRef = useRef<MapLibreMarker[]>([]);

    const clearLabels = useCallback(() => {
        for (const label of labelsRef.current) label.remove();
        labelsRef.current = [];
    }, []);

    const drawPath = useCallback((origin: ToolLatLng, bearing: number, currentSpeed: number) => {
        if (!map) return;

        clearLabels();

        const speedMs = currentSpeed * KNOTS_TO_MS;
        const centerLine: Array<[number, number]> = [toLngLat(origin)];
        const now = Date.now();
        const leftPoints: ToolLatLng[] = [];
        const rightPoints: ToolLatLng[] = [];

        TIME_STEPS_MINUTES.forEach((minutes) => {
            const distance = speedMs * minutes * 60;
            const [destLat, destLon] = calculateDestination(origin.lat, origin.lng, distance, bearing);
            const destPoint: ToolLatLng = { lat: destLat, lng: destLon };
            centerLine.push(toLngLat(destPoint));

            // Expanding cone edges (radius grows by 15% of distance traveled)
            const spreadRadius = distance * 0.15;
            const [lLat, lLon] = calculateDestination(destLat, destLon, spreadRadius, bearing - 90);
            const [rLat, rLon] = calculateDestination(destLat, destLon, spreadRadius, bearing + 90);
            leftPoints.push({ lat: lLat, lng: lLon });
            rightPoints.push({ lat: rLat, lng: rLon });

            const markers: string[] = [];
            if (minutes === ARROW_MINUTES) markers.push(`<div class="ew-path-head" style="--pp-deg:${bearing}deg"></div>`);
            if (minutes % TAG_EVERY_MINUTES === 0) markers.push(pathTagHtml(minutes, bearing, now));
            for (const html of markers) {
                void createToolMarker(map, toLngLat(destPoint), html, 0, 0, 'ew-path-marker').then((marker) => {
                    marker.setRotationAlignment('map');
                    labelsRef.current.push(marker);
                });
            }
        });

        const coneRing: Array<[number, number]> = [
            toLngLat(origin),
            ...leftPoints.map(toLngLat),
            ...rightPoints.reverse().map(toLngLat),
            toLngLat(origin),
        ];
        setToolFillData(map, PATH_SOURCE_ID, [coneRing]);
        const arrowEnd = TIME_STEPS_MINUTES.indexOf(ARROW_MINUTES) + 1;
        setToolLineData(map, AHEAD_SOURCE_ID, [centerLine.slice(0, arrowEnd + 1)]);
        setToolLineData(map, CENTER_LINE_SOURCE_ID, [centerLine.slice(arrowEnd)]);
        setToolCircleData(map, DOTS_SOURCE_ID, [{ lngLat: toLngLat(origin), radius: 9 }]);
    }, [map, clearLabels]);

    useEffect(() => {
        speedRef.current = speed;
        if (active && originRef.current && directionRef.current !== null) {
            drawPath(originRef.current, directionRef.current, speed);
        }
    }, [speed, active, drawPath]);

    const clearDrawingVisuals = useCallback(() => {
        if (!map) return;
        setToolLineData(map, DRAG_LINE_SOURCE_ID, []);
        setToolFillData(map, PATH_SOURCE_ID, []);
        setToolLineData(map, CENTER_LINE_SOURCE_ID, []);
        setToolLineData(map, AHEAD_SOURCE_ID, []);
        setToolCircleData(map, DOTS_SOURCE_ID, []);
        clearLabels();
        originRef.current = null;
        directionRef.current = null;
    }, [map, clearLabels]);

    const clearDrawing = useCallback(() => {
        clearDrawingVisuals();
        setIsDragging(false);
    }, [clearDrawingVisuals]);

    const handleMouseDown = useCallback((point: ToolLatLng, button: number) => {
        if (!map || button !== 0) return; // Only left click

        // If we click again, start fresh
        clearDrawing();

        originRef.current = point;
        setIsDragging(true);
        map.dragPan.disable(); // Prevent map panning while drawing vector
    }, [map, clearDrawing]);

    const handleMouseMove = useCallback((point: ToolLatLng) => {
        if (!map || !isDragging || !originRef.current) return;
        setToolLineData(map, DRAG_LINE_SOURCE_ID, [[toLngLat(originRef.current), toLngLat(point)]]);
    }, [map, isDragging]);

    const handleMouseUp = useCallback((point: ToolLatLng) => {
        if (!map || !isDragging || !originRef.current) return;

        setIsDragging(false);
        map.dragPan.enable();
        setToolLineData(map, DRAG_LINE_SOURCE_ID, []);

        // Don't draw if the user just clicked without dragging (or dragged very little)
        if (haversineMeters(originRef.current, point) < 10) {
            originRef.current = null;
            return;
        }

        const bearing = calculateBearing(originRef.current.lat, originRef.current.lng, point.lat, point.lng);
        directionRef.current = bearing;
        drawPath(originRef.current, bearing, speedRef.current);
    }, [map, isDragging, drawPath]);

    const getLatLngFromTouch = useCallback((event: TouchEvent): ToolLatLng | null => {
        if (!map || event.touches.length === 0) return null;
        const touch = event.touches[0];
        return containerPointToLngLat(map, touch.clientX, touch.clientY);
    }, [map]);

    useEffect(() => {
        if (!map) return;

        const container = map.getContainer();

        const onMouseDown = (event: { originalEvent: MouseEvent; lngLat: { lat: number; lng: number } }) => {
            handleMouseDown({ lat: event.lngLat.lat, lng: event.lngLat.lng }, event.originalEvent.button);
        };
        const onMouseMove = (event: { lngLat: { lat: number; lng: number } }) => {
            handleMouseMove({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        };
        const onMouseUp = (event: { lngLat: { lat: number; lng: number } }) => {
            handleMouseUp({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        };

        const onTouchStart = (event: TouchEvent) => {
            if (event.touches.length > 1) return;
            event.preventDefault();
            const point = getLatLngFromTouch(event);
            if (point) handleMouseDown(point, 0);
        };

        const onTouchMove = (event: TouchEvent) => {
            if (!isDragging) return;
            event.preventDefault();
            const point = getLatLngFromTouch(event);
            if (point) handleMouseMove(point);
        };

        const onTouchEnd = (event: TouchEvent) => {
            if (!isDragging || !originRef.current) return;
            if (event.changedTouches && event.changedTouches.length > 0) {
                const touch = event.changedTouches[0];
                handleMouseUp(containerPointToLngLat(map, touch.clientX, touch.clientY));
            } else {
                handleMouseUp(originRef.current);
            }
        };

        if (active) {
            ensureToolFillLayer(map, PATH_SOURCE_ID, PATH_LAYER_BASE_ID, '#ffffff', 0.06, 1.5);
            ensureToolLineLayer(map, CENTER_LINE_SOURCE_ID, CENTER_LINE_LAYER_ID, { color: '#e2e8f0', width: 1.5, dash: [2, 3], opacity: 0.55 });
            ensureToolLineLayer(map, AHEAD_SOURCE_ID, AHEAD_LAYER_ID, { color: PATH_ARROW_COLOR, width: 3.5 });
            ensureToolCircleLayer(map, DOTS_SOURCE_ID, DOTS_LAYER_ID, PATH_ARROW_COLOR, 1);
            ensureToolLineLayer(map, DRAG_LINE_SOURCE_ID, DRAG_LINE_LAYER_ID, { color: '#ffffff', width: 2, dash: [4, 4], opacity: 0.6 });
            map.on('mousedown', onMouseDown);
            map.on('mousemove', onMouseMove);
            map.on('mouseup', onMouseUp);

            container.addEventListener('touchstart', onTouchStart, { passive: false });
            container.addEventListener('touchmove', onTouchMove, { passive: false });
            container.addEventListener('touchend', onTouchEnd);
            container.addEventListener('touchcancel', onTouchEnd);

            map.getContainer().style.cursor = 'crosshair';
        } else {
            map.off('mousedown', onMouseDown);
            map.off('mousemove', onMouseMove);
            map.off('mouseup', onMouseUp);

            container.removeEventListener('touchstart', onTouchStart);
            container.removeEventListener('touchmove', onTouchMove);
            container.removeEventListener('touchend', onTouchEnd);
            container.removeEventListener('touchcancel', onTouchEnd);

            map.getContainer().style.cursor = '';
            map.dragPan.enable();
            clearDrawingVisuals();
        }

        return () => {
            map.off('mousedown', onMouseDown);
            map.off('mousemove', onMouseMove);
            map.off('mouseup', onMouseUp);

            container.removeEventListener('touchstart', onTouchStart);
            container.removeEventListener('touchmove', onTouchMove);
            container.removeEventListener('touchend', onTouchEnd);
            container.removeEventListener('touchcancel', onTouchEnd);

            map.getContainer().style.cursor = '';
            map.dragPan.enable();
        };
    }, [map, active, isDragging, handleMouseDown, handleMouseMove, handleMouseUp, clearDrawingVisuals, getLatLngFromTouch]);

    useEffect(() => () => {
        clearLabels();
        if (map) {
            removeToolLayer(map, PATH_SOURCE_ID, [`${PATH_LAYER_BASE_ID}-fill`, `${PATH_LAYER_BASE_ID}-line`]);
            removeToolLayer(map, CENTER_LINE_SOURCE_ID, [CENTER_LINE_LAYER_ID]);
            removeToolLayer(map, AHEAD_SOURCE_ID, [AHEAD_LAYER_ID]);
            removeToolLayer(map, DOTS_SOURCE_ID, [DOTS_LAYER_ID]);
            removeToolLayer(map, DRAG_LINE_SOURCE_ID, [DRAG_LINE_LAYER_ID]);
        }
    }, [map, clearLabels]);

    useExclusiveMapTool('storm-path', active, () => {
        clearDrawing();
        setActive(false);
    });

    const toggleTool = () => {
        if (active) {
            clearDrawing();
        }
        setActive(!active);
    };
    useShortcuts({ 'tool.path': () => { toggleTool(); } });

    const speedId = 'storm-path-speed';

    if (layout === 'chips' && classes) {
        return (
            <>
                <ToolButton
                    icon={<Navigation size={20} />}
                    label="Storm Path Projection" shortcut="tool.path"
                    shortLabel="Storm path"
                    hint="Drag along a storm's motion"
                    active={active}
                    onClick={toggleTool}
                />
                {active && panelSlot && createPortal(
                    <div className={`${classes.panel} ${classes.field}`}>
                        <label htmlFor={speedId}>Storm speed (kt)</label>
                        <input
                            id={speedId}
                            type="number"
                            inputMode="numeric"
                            min="0"
                            max="200"
                            value={speed}
                            onChange={(e) => setSpeed(Number(e.target.value) || 0)}
                            className={classes.fieldInput}
                        />
                    </div>,
                    panelSlot,
                )}
            </>
        );
    }

    return (
        <div className="relative flex items-center">
            <ToolButton
                icon={<Navigation size={20} className={active ? 'text-white' : ''} />}
                label="Storm Path Projection" shortcut="tool.path"
                shortLabel="Storm path"
                active={active}
                onClick={toggleTool}
            />

            {/* Above the tool strip and the map credits, so it covers no other tool. */}
            {active && (
                <div className="absolute bottom-full right-0 mb-11 bg-gray-900/95 border border-gray-700/50 rounded-xl p-2 shadow-xl backdrop-blur-sm flex flex-col gap-1 items-center z-50 animate-in fade-in slide-in-from-bottom-2 duration-200">
                    <label htmlFor={speedId} className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold px-1 whitespace-nowrap">Speed (kts)</label>
                    <input
                        id={speedId}
                        type="number"
                        min="0"
                        max="200"
                        value={speed}
                        onChange={(e) => setSpeed(Number(e.target.value) || 0)}
                        className="w-16 bg-gray-800 border border-gray-600 rounded text-white text-center text-sm py-1 focus:outline-none focus:border-fuchsia-500 focus:ring-1 focus:ring-fuchsia-500 transition-colors"
                    />
                </div>
            )}
        </div>
    );
}

