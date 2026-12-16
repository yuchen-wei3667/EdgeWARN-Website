'use client';

import { useEffect, useMemo, useRef, useState, memo } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useMapContext } from './context/MapContext';
import { DEFAULT_PRODUCT } from './constants';
import { useRadarMapLibreLayer } from './maplibre/useRadarMapLibreLayer';
import { CONUS_CENTER, CONUS_ZOOM, OPENFREEMAP_DARK_STYLE } from './maplibre/engine';
import { loadMapLibre } from './maplibre/loadMapLibre';
import { keepGeographicBoundariesAboveImagery } from './maplibre/layerOrder';

const HOMEPAGE_REFERENCE_WIDTH = 1024;
const HOMEPAGE_MIN_ZOOM = 2.25;

function getHomepageZoom(width: number) {
    // Keep the established desktop framing, while widening the geographic
    // view on narrower screens so the map does not feel cropped on mobile.
    const widthAdjustedZoom = CONUS_ZOOM + Math.log2(width / HOMEPAGE_REFERENCE_WIDTH);
    return Math.min(CONUS_ZOOM, Math.max(HOMEPAGE_MIN_ZOOM, widthAdjustedZoom));
}

/**
 * HomepageMap — A lightweight, non-interactive MapLibre map used as the
 * homepage visual backdrop. Renders a dark basemap with a live radar
 * reflectivity overlay that updates whenever the global timestamp changes.
 *
 * All user interaction is permanently disabled. The container also carries
 * `pointer-events: none` as a CSS-level safety net.
 */
function HomepageMap() {
    const mapContainerRef = useRef<HTMLDivElement>(null);
    const mapInstanceRef = useRef<MapLibreMap | null>(null);
    const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null);

    const {
        isConnected,
        timestamps,
        currentIndex,
        productTimestamps,
        colormaps,
    } = useMapContext();

    const currentTimestamp = timestamps[currentIndex] || null;
    const homepageLayerState = useMemo(
        () => ({
            [DEFAULT_PRODUCT]: {
                visible: true,
                opacity: 0.42,
            },
        }),
        [],
    );

    useRadarMapLibreLayer({
        map: mapInstance,
        activeLayers: homepageLayerState,
        productTimestamps,
        currentTimestamp: isConnected ? currentTimestamp : null,
        crisp: true,
        colormaps,
    });

    // Initialize map — runs once
    useEffect(() => {
        if (mapInstanceRef.current) return;
        const container = mapContainerRef.current;
        if (!container) return;

        let disposed = false;
        let map: MapLibreMap | null = null;
        let resizeObserver: ResizeObserver | null = null;
        let attempts = 0;

        const tryInit = () => {
            if (disposed || mapInstanceRef.current) return;
            if (!container.offsetWidth || !container.offsetHeight) {
                attempts += 1;
                if (attempts < 50) {
                    initTimer = window.setTimeout(tryInit, 200);
                } else {
                    console.error('[MapLibre] Homepage container never gained size; map not initialized.');
                }
                return;
            }
            void loadMapLibre().then(
                ({ Map: MapLibre }) => {
                    if (disposed || mapInstanceRef.current) return;
                    try {
                        map = new MapLibre({
                            container,
                            style: OPENFREEMAP_DARK_STYLE,
                            center: CONUS_CENTER,
                            zoom: getHomepageZoom(container.clientWidth),
                            minZoom: HOMEPAGE_MIN_ZOOM,
                            maxZoom: CONUS_ZOOM,
                            interactive: false,
                            attributionControl: { compact: true },
                        }) as MapLibreMap;
                    } catch (error) {
                        console.error('[MapLibre] Failed to create homepage map:', error);
                        return;
                    }
                    keepGeographicBoundariesAboveImagery(map);
                    map.dragRotate.disable();
                    map.touchZoomRotate.disableRotation();
                    map.keyboard.disableRotation();
                    map.on('error', (event) => {
                        console.error('[MapLibre] Homepage map error:', (event as { error?: unknown }).error ?? event);
                    });
                    mapInstanceRef.current = map;
                    setMapInstance(map);
                    resizeObserver = new ResizeObserver(() => {
                        try {
                            map?.resize();
                            if (map) map.setZoom(getHomepageZoom(container.clientWidth));
                        } catch {
                            // Map may be mid-teardown.
                        }
                    });
                    resizeObserver.observe(container);
                },
                (error) => {
                    console.error('[MapLibre] Failed to load maplibre-gl:', error);
                },
            );
        };

        let initTimer = window.setTimeout(tryInit, 100);

        return () => {
            disposed = true;
            window.clearTimeout(initTimer);
            resizeObserver?.disconnect();
            map?.remove();
            map = null;
            mapInstanceRef.current = null;
            setMapInstance(null);
        };
    }, []);

    return (
        <div className="homepage-map-container">
            <div
                ref={mapContainerRef}
                className="w-full h-full"
                style={{ pointerEvents: 'none' }}
            />
        </div>
    );
}

export default memo(HomepageMap);
