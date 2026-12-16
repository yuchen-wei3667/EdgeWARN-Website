'use client';

import { useMemo, useRef, useEffect, useState } from 'react';
import { NWSAlertFeature } from '@/types';
import { UserLocation } from './useUserLocation';
import {
    findAlertsAtPoint,
    type LocationAlert,
    type LocationAlertFeatureInput,
    type LocationAlertMinimumSeverity,
} from '@edgewarn/web-utils/alerts';


interface UseLocationAlertOptions {
    /** Minimum severity level to include (default: 'Moderate') */
    minimumSeverity?: LocationAlertMinimumSeverity;
    /** Debounce time in ms for location changes (default: 5000) */
    debounceMs?: number;
}

/**
 * Hook to detect NWS alerts at the user's current location.
 * Returns alerts with severity >= minimumSeverity that contain the user's position.
 */
export function useLocationAlert(
    location: UserLocation | null,
    alertFeatures: NWSAlertFeature[] | LocationAlertFeatureInput[],
    options: UseLocationAlertOptions = {}
): LocationAlert[] {
    const { minimumSeverity = 'Moderate', debounceMs = 5000 } = options;
    const [debouncedLocation, setDebouncedLocation] = useState<UserLocation | null>(location);
    const lastUpdateRef = useRef<number>(0);
    const timeoutRef = useRef<NodeJS.Timeout | null>(null);

    // Debounce location updates to prevent rapid recalculations when user moves
    useEffect(() => {
        const scheduleUpdate = (nextLocation: UserLocation | null, delayMs: number) => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
            }

            timeoutRef.current = setTimeout(() => {
                setDebouncedLocation(nextLocation);
                lastUpdateRef.current = Date.now();
            }, delayMs);
        };

        if (!location) {
            scheduleUpdate(null, 0);
        } else {
            const now = Date.now();
            const timeSinceLastUpdate = now - lastUpdateRef.current;
            // Update immediately if the debounce window has elapsed, else schedule.
            const delay = timeSinceLastUpdate >= debounceMs
                ? 0
                : debounceMs - timeSinceLastUpdate;
            scheduleUpdate(location, delay);
        }

        // Always return cleanup so the pending timeout is cleared on re-run or
        // unmount regardless of which branch scheduled it.
        return () => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
            }
        };
    }, [location, debounceMs]);

    return useMemo(() => {
        if (!debouncedLocation || !alertFeatures || alertFeatures.length === 0) {
            return [];
        }

        const { lat, lon } = debouncedLocation;

        return findAlertsAtPoint(lat, lon, alertFeatures, minimumSeverity);
    }, [debouncedLocation, alertFeatures, minimumSeverity]);
}
