'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { NWSAlertFeature } from '@/types';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { createEdgeWARNClient } from '@/utils/api/clients';
import {
    getAlertGeometry,
    getAlertFeatureSummary,
    setAlertGeometry,
    upsertAlertMetadata,
} from '@/utils/alerts/nws-alert-store';
import { normalizeAlertGeometry, normalizeAlertId } from '@edgewarn/web-utils/alerts';

interface UseBackgroundNWSAlertsOptions {
    /** Whether background fetching is enabled */
    enabled: boolean;
    /** API URL for EdgeWARN */
    apiUrl: string;
    /** Poll interval in milliseconds (default: 60000 = 1 minute) */
    pollInterval?: number;
}

interface AlertWithGeometry {
    feature: NWSAlertFeature;
    geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

/**
 * Hook to fetch NWS alerts in the background for location-based alerting.
 * Works independently of the map NWS layer visibility.
 */
export function useBackgroundNWSAlerts({
    enabled,
    apiUrl,
    pollInterval = 60000,
}: UseBackgroundNWSAlertsOptions): {
    alerts: AlertWithGeometry[];
    isLoading: boolean;
    lastUpdated: Date | null;
    refresh: () => void;
} {
    const [alerts, setAlerts] = useState<AlertWithGeometry[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
    const apiRef = useRef<EdgeWARNAPI | null>(null);
    const intervalRef = useRef<NodeJS.Timeout | null>(null);

    // Initialize API client
    useEffect(() => {
        if (!apiUrl) return;
        apiRef.current = createEdgeWARNClient(apiUrl);
    }, [apiUrl]);

    const fetchAlerts = useCallback(async () => {
        if (!apiRef.current || !enabled) return;

        setIsLoading(true);
        try {
            // Fetch NWS timestamps
            const timestamps = await apiRef.current.fetchNWSTimestamps();
            if (!timestamps || timestamps.length === 0) {
                setAlerts([]);
                setLastUpdated(new Date());
                return;
            }

            // Get latest timestamp
            const latestTimestamp = timestamps[timestamps.length - 1];

            // Download NWS data
            const data = await apiRef.current.downloadNWS(latestTimestamp);
            const features: NWSAlertFeature[] = data?.data?.features || [];

            // Resolve geometries concurrently; each feature's geometry fetch is
            // independent, so awaiting them serially needlessly serialized the
            // whole batch behind the network.
            const resolved = await Promise.allSettled(
                features.map(async (feature): Promise<AlertWithGeometry | null> => {
                    const props = feature.properties;
                    if (!props) return null;

                    const alertId = normalizeAlertId(feature.id || feature.properties.id);
                    upsertAlertMetadata(feature, pollInterval * 2);

                    let geometryEntry = getAlertGeometry(alertId, false);
                    if (!geometryEntry?.geometry) {
                        const geometry = normalizeAlertGeometry(feature);
                        geometryEntry = setAlertGeometry(alertId, geometry, pollInterval * 2, false);
                    }

                    const alertFeature = getAlertFeatureSummary(alertId) ?? feature;
                    if (!geometryEntry?.geometry) return null;
                    return { feature: alertFeature, geometry: geometryEntry.geometry };
                })
            );

            const alertsWithGeometry: AlertWithGeometry[] = resolved
                .filter((r): r is PromiseFulfilledResult<AlertWithGeometry | null> => r.status === 'fulfilled')
                .map(r => r.value)
                .filter((v): v is AlertWithGeometry => v !== null);

            setAlerts(alertsWithGeometry);
            setLastUpdated(new Date());
        } catch (error) {
            console.error('Failed to fetch background NWS alerts:', error);
        } finally {
            setIsLoading(false);
        }
    }, [enabled, pollInterval]);

    // Initial fetch and polling
    useEffect(() => {
        if (!enabled) {
            setAlerts([]);
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
            return;
        }

        // Initial fetch
        fetchAlerts();

        // Set up polling
        intervalRef.current = setInterval(fetchAlerts, pollInterval);

        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        };
    }, [enabled, fetchAlerts, pollInterval]);

    const refresh = useCallback(() => {
        fetchAlerts();
    }, [fetchAlerts]);

    return {
        alerts,
        isLoading,
        lastUpdated,
        refresh,
    };
}
