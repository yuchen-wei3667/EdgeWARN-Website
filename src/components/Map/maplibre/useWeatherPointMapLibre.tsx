'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { openMapPopup, type MapPopupHandle } from '../popups/mapPopup';
import { createRoot, type Root } from 'react-dom/client';
import type { NWSForecastPeriod } from '@edgewarn/web-utils/net';
import { nwsClient } from '@/utils/api/clients';
import { WeatherPopup } from '../ui/WeatherPopup';

interface UseWeatherPointMapLibreProps {
    map: MapLibreMap | null;
    /** The popup's "Open sounding here" link for a point; null when the map has no model that can give one. */
    soundingLink?: (lat: number, lon: number) => { href: string; label: string } | null;
}

function wrapLongitude(lng: number): number {
    let wrapped = lng % 360;
    if (wrapped > 180) wrapped -= 360;
    if (wrapped < -180) wrapped += 360;
    return wrapped;
}

/** Long-press (1s) anywhere on the map opens an NWS point-forecast popup. */
export function useWeatherPointMapLibre({ map, soundingLink }: UseWeatherPointMapLibreProps) {
    const soundingLinkRef = useRef(soundingLink);
    useEffect(() => { soundingLinkRef.current = soundingLink; });
    const longPressTimerRef = useRef<number | null>(null);
    const isPressingRef = useRef(false);
    const longPressFiredRef = useRef(false);
    const startPosRef = useRef<{ x: number; y: number } | null>(null);
    const popupRef = useRef<{ popup: MapPopupHandle; root: Root } | null>(null);
    /** The press whose forecast the popup waits for; an older answer is dropped. */
    const requestRef = useRef(0);

    const cleanupPopup = useCallback(() => {
        const held = popupRef.current;
        popupRef.current = null;
        held?.popup.remove();
    }, []);

    const handleLongPress = useCallback(
        async (lat: number, lng: number) => {
            if (!map) return;
            cleanupPopup();
            const request = ++requestRef.current;
            const { Popup } = await import('maplibre-gl');
            if (request !== requestRef.current || !map.getContainer()) return;

            let root: Root | null = null;
            const popup = openMapPopup(map, Popup, [lng, lat], {
                html: '<div data-pop-root></div>',
                onClose: () => {
                    if (popupRef.current?.popup === popup) popupRef.current = null;
                    // After React's own click handling, which may be what closed the popup.
                    window.setTimeout(() => root?.unmount(), 0);
                },
            });
            root = createRoot(popup.element.querySelector('[data-pop-root]')!);
            popupRef.current = { popup, root };

            const coordinates = { lat, lon: wrapLongitude(lng) };
            const render = (state: { loading: boolean; error: string | null; forecast: NWSForecastPeriod[]; locationName?: string }) => {
                if (popupRef.current?.popup !== popup) return;
                popupRef.current.root.render(
                    <WeatherPopup
                        {...state}
                        coordinates={coordinates}
                        sounding={soundingLinkRef.current?.(coordinates.lat, coordinates.lon) ?? null}
                        onRetry={() => void load()}
                    />,
                );
            };
            const load = async () => {
                render({ loading: true, error: null, forecast: [] });
                try {
                    const metadata = await nwsClient.getPoint(coordinates.lat, coordinates.lon);
                    const place = metadata.properties.relativeLocation.properties;
                    const response = await nwsClient.getForecast(metadata.properties.forecast);
                    render({ loading: false, error: null, forecast: response.properties.periods, locationName: `${place.city}, ${place.state}` });
                } catch (err) {
                    console.error('Failed to fetch weather', err);
                    render({ loading: false, error: 'The National Weather Service did not answer.', forecast: [] });
                }
            };
            await load();
        },
        [map, cleanupPopup],
    );

    useEffect(() => cleanupPopup, [map, cleanupPopup]);

    useEffect(() => {
        if (!map) return;
        const mapContainer = map.getContainer();

        const handleMouseDown = (event: { originalEvent: MouseEvent; point: { x: number; y: number } }) => {
            if (event.originalEvent.button !== 0) return;
            isPressingRef.current = true;
            longPressFiredRef.current = false;
            const containerPt = { x: event.point.x, y: event.point.y };
            startPosRef.current = containerPt;
            longPressTimerRef.current = window.setTimeout(() => {
                if (isPressingRef.current) {
                    longPressFiredRef.current = true;
                    isPressingRef.current = false;
                    const lngLat = map.unproject([containerPt.x, containerPt.y]);
                    void handleLongPress(lngLat.lat, lngLat.lng);
                }
            }, 1000);
        };

        const handleMouseUp = () => {
            isPressingRef.current = false;
            if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
            }
        };

        const handleMouseMove = (event: { point: { x: number; y: number } }) => {
            if (isPressingRef.current && startPosRef.current) {
                const dist = Math.hypot(event.point.x - startPosRef.current.x, event.point.y - startPosRef.current.y);
                if (dist > 10) {
                    isPressingRef.current = false;
                    if (longPressTimerRef.current !== null) {
                        window.clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                    }
                }
            }
        };

        const handleNativeClick = (event: MouseEvent) => {
            if (longPressFiredRef.current) {
                event.stopPropagation();
                event.preventDefault();
                longPressFiredRef.current = false;
            }
        };

        map.on('mousedown', handleMouseDown as never);
        map.on('mouseup', handleMouseUp);
        map.on('mousemove', handleMouseMove as never);
        map.on('dragstart', handleMouseUp);
        map.on('zoomstart', handleMouseUp);
        mapContainer.addEventListener('click', handleNativeClick, true);

        return () => {
            map.off('mousedown', handleMouseDown as never);
            map.off('mouseup', handleMouseUp);
            map.off('mousemove', handleMouseMove as never);
            map.off('dragstart', handleMouseUp);
            map.off('zoomstart', handleMouseUp);
            mapContainer.removeEventListener('click', handleNativeClick, true);
            if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
        };
    }, [map, handleLongPress]);
}
