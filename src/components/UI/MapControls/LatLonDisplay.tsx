'use client';

import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

interface LatLonDisplayProps {
    map: MapLibreMap | null;
}

export function LatLonDisplay({ map }: LatLonDisplayProps) {
    const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
    const rafRef = useRef<number | null>(null);
    const pendingRef = useRef<{ lat: number; lng: number } | null>(null);

    useEffect(() => {
        if (!map) return;

        // Throttle to one state update per animation frame: mousemove fires far
        // more often than the display needs to repaint.
        const handleMouseMove = (event: { lngLat: { lat: number; lng: number } }) => {
            const { lat } = event.lngLat;
            const lng = ((event.lngLat.lng + 180) % 360 + 360) % 360 - 180;

            pendingRef.current = { lat, lng };
            if (rafRef.current !== null) return;
            rafRef.current = window.requestAnimationFrame(() => {
                rafRef.current = null;
                if (pendingRef.current) setPosition(pendingRef.current);
            });
        };

        const handleMouseOut = () => {
            if (rafRef.current !== null) {
                window.cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
            pendingRef.current = null;
            setPosition(null);
        };

        map.on('mousemove', handleMouseMove);
        map.on('mouseout', handleMouseOut);

        return () => {
            map.off('mousemove', handleMouseMove);
            map.off('mouseout', handleMouseOut);
            if (rafRef.current !== null) {
                window.cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [map]);

    if (!position) return null;

    // Format: 34.56° N, 12.34° W
    const latDir = position.lat >= 0 ? 'N' : 'S';
    const lngDir = position.lng >= 0 ? 'E' : 'W';

    // Using 3 decimal places for reasonable precision
    const latStr = Math.abs(position.lat).toFixed(3);
    const lngStr = Math.abs(position.lng).toFixed(3);

    return (
        // Return plain text/div for embedding
        <div className="ew-map-latlon-display">
            {latStr}° {latDir}, {lngStr}° {lngDir}
        </div>
    );
}
