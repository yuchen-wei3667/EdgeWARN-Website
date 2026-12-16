'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { ManualLocation } from './useManualLocation';

export interface UserLocation {
    lat: number;
    lon: number;
    accuracy: number;
    timestamp: number;
    isManual?: boolean;
}

interface UseUserLocationReturn {
    location: UserLocation | null;
    permission: 'granted' | 'denied' | 'prompt' | 'unknown';
    error: string | null;
    isTracking: boolean;
    startTracking: () => void;
    stopTracking: () => void;
    isManual: boolean;
    manualLocation: ManualLocation | null;
}

interface UseUserLocationOptions {
    /** Manual location to use instead of real GPS when enabled */
    manualLocation?: ManualLocation | null;
    /** Whether manual location is enabled */
    manualEnabled?: boolean;
}

/**
 * Hook for tracking user location using the browser's Geolocation API.
 * Provides continuous location updates with permission handling.
 * 
 * When manual location is enabled, it takes priority over real GPS.
 */
export function useUserLocation(options: UseUserLocationOptions = {}): UseUserLocationReturn {
    const { manualLocation, manualEnabled } = options;

    const [location, setLocation] = useState<UserLocation | null>(null);
    const [permission, setPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
    const [error, setError] = useState<string | null>(null);
    const [isTracking, setIsTracking] = useState(false);
    const watchIdRef = useRef<number | null>(null);

    const isManual = !!(manualEnabled && manualLocation);

    // Check initial permission status
    useEffect(() => {
        if (typeof navigator === 'undefined' || !navigator.permissions) return;

        let disposed = false;
        let permissionStatus: PermissionStatus | null = null;
        const handlePermissionChange = () => {
            if (permissionStatus && !disposed) {
                setPermission(permissionStatus.state as 'granted' | 'denied' | 'prompt');
            }
        };

        navigator.permissions.query({ name: 'geolocation' as PermissionName })
            .then((result) => {
                if (disposed) return;
                permissionStatus = result;
                setPermission(result.state as 'granted' | 'denied' | 'prompt');
                result.addEventListener('change', handlePermissionChange);
            })
            .catch(() => {
                if (!disposed) setPermission('unknown');
            });

        return () => {
            disposed = true;
            permissionStatus?.removeEventListener('change', handlePermissionChange);
        };
    }, []);

    const startTracking = useCallback(() => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            setError('Geolocation is not supported by this browser');
            return;
        }

        // Don't start GPS tracking if manual location is active
        if (isManual) {
            return;
        }

        // Clear any existing watch
        if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
        }

        wantedRef.current = true;
        setIsTracking(true);
        setError(null);

        watchIdRef.current = navigator.geolocation.watchPosition(
            (position) => {
                setLocation({
                    lat: position.coords.latitude,
                    lon: position.coords.longitude,
                    accuracy: position.coords.accuracy,
                    timestamp: position.timestamp,
                });
                setPermission('granted');
            },
            (err) => {
                let errorMessage = 'Unable to retrieve location';

                switch (err.code) {
                    case err.PERMISSION_DENIED:
                        errorMessage = 'Location access denied. Please allow location access in your browser settings.';
                        setPermission('denied');
                        break;
                    case err.POSITION_UNAVAILABLE:
                        errorMessage = 'Location information unavailable. Please check your network or GPS.';
                        break;
                    case err.TIMEOUT:
                        errorMessage = 'Location request timed out. Please try again.';
                        break;
                }

                setError(errorMessage);
                setIsTracking(false);
            },
            {
                enableHighAccuracy: true,
                timeout: 10000,
                maximumAge: 30000, // Allow 30-second cached positions
            }
        );
    }, [isManual]);

    useEffect(() => { startRef.current = startTracking; }, [startTracking]);

    const stopTracking = useCallback(() => {
        wantedRef.current = false;
        if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
        }
        setIsTracking(false);
    }, []);

    // The watch stops on unmount and resumes on a remount if tracking was asked for. React's dev double-mount (and
    // any real remount) ran this cleanup after the caller had started tracking; the caller then saw `isTracking`
    // and never asked again, so the position stayed null and "Alerts at my location" never fired.
    const wantedRef = useRef(false);
    const startRef = useRef<() => void>(() => {});
    useEffect(() => {
        if (wantedRef.current && watchIdRef.current === null) startRef.current();
        return () => {
            if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
                watchIdRef.current = null;
            }
        };
    }, []);

    const wasManualRef = useRef(isManual);

    // Handle manual location - overrides real GPS when enabled
    useEffect(() => {
        if (isManual && manualLocation) {
            // Stop real GPS tracking when manual location is active
            if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
                watchIdRef.current = null;
            }
            setIsTracking(false);
            setError(null);
            setPermission('granted');

            // Set the manual location
            setLocation({
                lat: manualLocation.lat,
                lon: manualLocation.lon,
                accuracy: manualLocation.accuracy ?? 10,
                timestamp: Date.now(),
                isManual: true,
            });
        } else if (!isManual && wasManualRef.current) {
            // Manual location was just disabled — resume GPS tracking so the
            // user isn't left frozen on the stale manual fix.
            startTracking();
        }

        wasManualRef.current = isManual;
    }, [isManual, manualLocation, startTracking]);

    return {
        location,
        permission,
        error,
        isTracking,
        startTracking,
        stopTracking,
        isManual,
        manualLocation: manualLocation || null,
    };
}
