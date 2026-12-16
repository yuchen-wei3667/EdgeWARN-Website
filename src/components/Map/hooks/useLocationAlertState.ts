'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { NWSAlertFeature } from '@/types';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { AppSettings } from '@/hooks/useSettings';
import { useUserLocation } from '@/hooks/useUserLocation';
import { useLocationAlert } from '@/hooks/useLocationAlert';
import { useManualLocation } from '@/hooks/useManualLocation';
import { useBackgroundNWSAlerts } from '@/hooks/useBackgroundNWSAlerts';
import type { LocationAlert } from '@edgewarn/web-utils/alerts';
import { getAlertIdentifier } from '../utils/alertPopup';
import { clearDismissedAlerts, getDismissedAlerts } from '../ui/LocationAlertPopup';

type AlertFeatureWithGeometry = {
    feature: NWSAlertFeature;
    geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
};

export interface LocationTrackingStatus {
    permission: 'granted' | 'denied' | 'prompt' | 'unknown';
    error: string | null;
    isTracking: boolean;
}

interface UseLocationAlertStateProps {
    settings: AppSettings;
    isConnected: boolean;
    apiUrl: string;
    showNWSAlerts: boolean;
    nwsFeatures: NWSAlertFeature[];
    nwsFeaturesWithGeometry: AlertFeatureWithGeometry[];
    apiRef: MutableRefObject<EdgeWARNAPI | null>;
}

export function useLocationAlertState({
    settings,
    isConnected,
    apiUrl,
    showNWSAlerts,
    nwsFeatures,
    nwsFeaturesWithGeometry,
    apiRef,
}: UseLocationAlertStateProps) {
    const manualLoc = useManualLocation();
    const {
        location: userLocation,
        permission: locationPermission,
        error: locationError,
        isTracking: isLocationTracking,
        startTracking,
        isManual,
    } = useUserLocation({
        manualLocation: manualLoc.settings.location,
        manualEnabled: manualLoc.isActive,
    });
    const locationTrackingStartedRef = useRef(false);

    // Opting in must trigger the browser permission prompt even from a fresh
    // 'prompt'/'unknown' state: startTracking() prompts via watchPosition.
    useEffect(() => {
        if (!settings.enableLocationAlerts) {
            locationTrackingStartedRef.current = false;
            return;
        }
        if (manualLoc.isActive) return;
        if (locationPermission === 'denied') {
            // Allow a later grant to retry instead of staying stuck.
            locationTrackingStartedRef.current = false;
            return;
        }
        if (isLocationTracking || userLocation || locationTrackingStartedRef.current) return;
        startTracking();
        locationTrackingStartedRef.current = true;
    }, [settings.enableLocationAlerts, locationPermission, manualLoc.isActive, userLocation, isLocationTracking, startTracking]);

    const locationStatus = useMemo<LocationTrackingStatus>(() => ({
        permission: locationPermission,
        error: locationError,
        isTracking: isLocationTracking,
    }), [locationPermission, locationError, isLocationTracking]);

    // Background polling is only needed when the visible NWS layer is off:
    // otherwise useNWSLayer already provides the same snapshot data and the
    // background pass would duplicate its requests while unused.
    const { alerts: backgroundNwsAlerts } = useBackgroundNWSAlerts({
        enabled: settings.enableLocationAlerts && isConnected && !showNWSAlerts,
        apiUrl,
        pollInterval: settings.locationPollMs,
    });

    const locationAlerts = useLocationAlert(
        userLocation,
        !showNWSAlerts && backgroundNwsAlerts.length > 0
            ? backgroundNwsAlerts
            : nwsFeaturesWithGeometry.length > 0
                ? nwsFeaturesWithGeometry
                : nwsFeatures,
        {
            minimumSeverity: settings.minimumAlertSeverity,
            debounceMs: 5000,
        }
    );

    // Restore dismissals persisted by LocationAlertPopup: a dismissal ends at
    // the alert's expiry or after one hour, whichever comes first.
    const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(() => {
        try {
            const now = Date.now();
            const ids = getDismissedAlerts()
                .filter(entry => {
                    const expiresAt = new Date(entry.expires).getTime();
                    return !Number.isFinite(expiresAt) || expiresAt > now;
                })
                .map(entry => entry.id);
            return new Set(ids);
        } catch {
            return new Set<string>();
        }
    });

    const handleDismissAlert = useCallback((alertId: string) => {
        const normalizedId = String(alertId || '').trim();
        if (!normalizedId) return;
        setDismissedAlertIds(prev => new Set(prev).add(normalizedId));
    }, []);

    /** Settings › Alerts › Dismissed alerts › Restore: every dismissed alert shows again. */
    const restoreDismissedAlerts = useCallback(() => {
        clearDismissedAlerts();
        setDismissedAlertIds(new Set());
    }, []);

    /** Settings › Alerts › My location › Use GPS: drop the hand-set place and track the device. */
    const { activateGPS } = manualLoc;
    const switchToGps = useCallback(() => {
        activateGPS();
        locationTrackingStartedRef.current = true;
        startTracking();
    }, [activateGPS, startTracking]);

    // Memoize so consumers get a stable array reference unless the underlying
    // alerts or dismissals change; a fresh .filter() each render defeats
    // downstream memoization.
    const activeLocationAlerts = useMemo(
        () => locationAlerts.filter(
            (a: LocationAlert) => !dismissedAlertIds.has(getAlertIdentifier(a.feature))
        ),
        [locationAlerts, dismissedAlertIds]
    );

    return {
        activeLocationAlerts,
        handleDismissAlert,
        dismissedCount: dismissedAlertIds.size,
        restoreDismissedAlerts,
        switchToGps,
        isManual,
        manualLocationName: manualLoc.settings.location.name,
        locationStatus,
        apiRef,
    };
}
