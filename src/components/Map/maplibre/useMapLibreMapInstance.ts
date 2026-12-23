'use client';

import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
    CONUS_CENTER,
    CONUS_ZOOM,
    MAX_ZOOM,
    MIN_ZOOM,
} from './engine';
import { OPENFREEMAP_DARK_STYLE } from '@/config/basemap';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadMapLibre } from './loadMapLibre';
import { keepGeographicBoundariesAboveImagery } from './layerOrder';
import { resolveMapPixelRatio, type MapRenderQuality } from './mapPixelRatio';

/**
 * Native MapLibre map instance hook (replaces the Leaflet map instance hook).
 *
 * - Single camera and render loop (no Leaflet/MapLibre bridge).
 * - 2D initially: bearing 0, pitch 0, drag rotation and touch pitch disabled.
 * - `map.resize()` replaces `invalidateSize()`; ResizeObserver keeps the
 *   canvas in sync, including the animated sidebar transition.
 */
interface MapInstanceOptions {
    /** Start the model viewer's globe projection on every style load. */
    globe?: boolean;
    /** Fixed device pixel ratio instead of the render-quality one (the export map uses 1, so its canvas is the output size). */
    pixelRatio?: number;
    /** Keep the drawing buffer after compositing so the canvas can be read back (export capture). Fixed at creation. */
    preserveDrawingBuffer?: boolean;
    /** Milliseconds symbols take to fade in; 0 draws them whole in their first frame (export capture). Fixed at creation. */
    fadeDuration?: number;
}

export function useMapLibreMapInstance(mapRenderQuality: MapRenderQuality, { globe = false, pixelRatio, preserveDrawingBuffer = false, fadeDuration }: MapInstanceOptions = {}) {
    const mapContainerRef = useRef<HTMLDivElement | null>(null);
    const mapInstanceRef = useRef<MapLibreMap | null>(null);
    const sidebarRafRef = useRef<number | null>(null);
    const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null);
    const [currentZoom, setCurrentZoom] = useState<number>(CONUS_ZOOM);
    const mapRenderQualityRef = useRef(mapRenderQuality);
    const globeRef = useRef(globe);
    const preserveDrawingBufferRef = useRef(preserveDrawingBuffer);
    const fadeDurationRef = useRef(fadeDuration);
    const pixelRatioRef = useRef(pixelRatio);
    useEffect(() => {
        pixelRatioRef.current = pixelRatio;
    }, [pixelRatio]);

    useEffect(() => {
        mapRenderQualityRef.current = mapRenderQuality;
    }, [mapRenderQuality]);

    useEffect(() => {
        if (mapInstanceRef.current) return;

        let resizeObserver: ResizeObserver | null = null;
        let disposed = false;
        let map: MapLibreMap | null = null;
        let attempts = 0;

        const MAX_INIT_ATTEMPTS = 50; // ~10s at 200ms intervals
        const RETRY_INTERVAL_MS = 200;

        const tryInit = () => {
            if (disposed || mapInstanceRef.current) return;
            const container = mapContainerRef.current;
            if (!container) return;
            if (!container.offsetWidth || !container.offsetHeight) {
                attempts += 1;
                if (attempts < MAX_INIT_ATTEMPTS) {
                    initTimer = window.setTimeout(tryInit, RETRY_INTERVAL_MS);
                } else {
                    console.error('[MapLibre] Map container never gained size; map not initialized.');
                }
                return;
            }

            void loadMapLibre().then(
                (module) => {
                    if (disposed || mapInstanceRef.current) return;
                    const MapLibre = module.Map;
                    let instance: MapLibreMap;
                    try {
                        instance = new MapLibre({
                            container,
                            style: OPENFREEMAP_DARK_STYLE,
                            center: CONUS_CENTER,
                            zoom: CONUS_ZOOM,
                            minZoom: MIN_ZOOM,
                            maxZoom: MAX_ZOOM,
                            bearing: 0,
                            pitch: 0,
                            dragRotate: false,
                            touchPitch: false,
                            attributionControl: { compact: true },
                            pixelRatio: pixelRatioRef.current ?? resolveMapPixelRatio(
                                mapRenderQualityRef.current,
                                window.devicePixelRatio,
                            ),
                            ...(fadeDurationRef.current !== undefined ? { fadeDuration: fadeDurationRef.current } : {}),
                            ...(preserveDrawingBufferRef.current ? { canvasContextAttributes: { preserveDrawingBuffer: true } } : {}),
                        }) as MapLibreMap;
                    } catch (error) {
                        console.error('[MapLibre] Failed to create map instance:', error);
                        return;
                    }

                keepGeographicBoundariesAboveImagery(instance);

                            // Keep interaction 2D-only during the migration.
                try {
                    instance.dragRotate?.disable();
                    instance.touchPitch?.disable();
                    instance.touchZoomRotate?.disableRotation();
                    instance.keyboard?.disableRotation();
                } catch {
                    // Optional controls may not exist on every build.
                }

                // Only the model viewer asks for a globe; every other map stays web mercator.
                if (globeRef.current) {
                    const setGlobe = () => instance.setProjection({ type: 'globe' });
                    if (instance.isStyleLoaded()) setGlobe();
                    instance.on('style.load', setGlobe);
                }

                instance.on('zoom', () => {
                    setCurrentZoom(instance.getZoom());
                });

                instance.on('moveend', () => {
                    setCurrentZoom(instance.getZoom());
                });

                instance.on('error', (event) => {
                    console.error('[MapLibre] Map error:', (event as { error?: unknown }).error ?? event);
                });

                map = instance;
                mapInstanceRef.current = instance;
                setMapInstance(instance);

                resizeObserver = new ResizeObserver(() => {
                    if (!instance.getContainer()) return;
                    // Schedule resize work through rAF; the observer fires
                    // continuously during the animated sidebar transition.
                    if (sidebarRafRef.current !== null) cancelAnimationFrame(sidebarRafRef.current);
                    sidebarRafRef.current = requestAnimationFrame(() => {
                        sidebarRafRef.current = null;
                        try {
                            instance.resize();
                        } catch {
                            // Map may be mid-teardown.
                        }
                    });
                });
                resizeObserver.observe(container);
                // The container may have gained size between the check and
                // map creation; sync the canvas immediately and on next frame.
                try {
                    instance.resize();
                } catch {
                    // Map may be mid-teardown.
                }
                window.requestAnimationFrame(() => {
                    try {
                        if (!disposed) instance.resize();
                    } catch {
                        // Map may be mid-teardown.
                    }
                });
                },
                (error) => {
                    console.error('[MapLibre] Failed to load maplibre-gl:', error);
                },
            );
        };

        // First attempt at once: a container without a size yet retries above.
        let initTimer: number | undefined;
        tryInit();

        return () => {
            window.clearTimeout(initTimer);
            disposed = true;
            if (sidebarRafRef.current !== null) cancelAnimationFrame(sidebarRafRef.current);
            resizeObserver?.disconnect();
            if (map) {
                map.remove();
                map = null;
            }
            mapInstanceRef.current = null;
            setMapInstance(null);
        };
    }, []);

    useEffect(() => {
        if (!mapInstance) return;

        const applyPixelRatio = () => {
            const nextPixelRatio = pixelRatio ?? resolveMapPixelRatio(mapRenderQuality, window.devicePixelRatio);
            if (mapInstance.getPixelRatio() === nextPixelRatio) return;
            mapInstance.setPixelRatio(nextPixelRatio);
        };

        applyPixelRatio();
        // Browser zoom and moving the window between displays can change DPR.
        window.addEventListener('resize', applyPixelRatio);
        return () => window.removeEventListener('resize', applyPixelRatio);
    }, [mapInstance, mapRenderQuality, pixelRatio]);

    return {
        mapContainerRef,
        mapInstanceRef,
        mapInstance,
        currentZoom,
    };
}
