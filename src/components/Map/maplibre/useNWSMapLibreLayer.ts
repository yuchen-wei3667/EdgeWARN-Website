'use client';

import { subscribeStyleRecovery } from './styleRecovery';
import { NWSFlashCanvasOverlay } from './NWSFlashCanvasOverlay';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { findClosestTimestamp } from '@edgewarn/web-utils/time';
import type { NWSAlertFeature } from '@/types';
import {
    evictAlertStore,
    getAlertFeatureSummary,
    setAlertGeometry,
    upsertAlertMetadata,
    updateAlertVisualState,
} from '@/utils/alerts/nws-alert-store';
import { getFeatureAlertCacheKey, normalizeAlertGeometry } from '@edgewarn/web-utils/alerts';
import { lngLatBoxValid } from './engine';
import { LAYER_SLOT } from './layerOrder';
import {
    ensureFillLayer,
    ensureGeoJSONSource,
    ensureLineLayer,
    fitLngLatBounds,
    isStyleReady,
    setGeoJSONData,
} from './geojsonUtils';
import {
    NWS_ALERT_RENDER_BATCH_SIZE,
    NWS_FILL_LAYER_ID,
    NWS_OUTLINE_LAYER_ID,
    NWS_OUTLINE_SEVERE_LAYER_ID,
    NWS_SOURCE_ID,
    buildNWSFeatureCollection,
    nwsFillColorExpression,
    nwsFillOpacityExpression,
    nwsLineOpacityExpression,
    nwsLineWidthExpression,
    nwsNonSevereFilterExpression,
    nwsOutlineColorExpression,
    nwsSevereFilterExpression,
    type NWSGeometryRecord,
} from './nwsMaplibreStyle';
import { debugLog } from '@/utils/helpers/debug';
import type { MapAlertSettings } from '../layers/nws/nwsLayerHelpers';
import { getSettings } from '@/hooks/useSettings';
import { prefersReducedMotion } from '@/utils/helpers/dom';

interface UseNWSMapLibreLayerProps {
    map: MapLibreMap | null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same untyped ref as `ConnectionState.apiRef`.
    apiRef: React.MutableRefObject<any>;
    showNWSAlerts: boolean;
    /** Set only while the timeline is on a historical frame: alerts then follow it. Null means the newest snapshot. */
    historicalTimestamp: string | null;
    onFeaturesLoaded?: (features: NWSAlertFeature[]) => void;
    onGeometriesLoaded?: (features: Array<{ feature: NWSAlertFeature; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon }>) => void;
    highlightedAlertId?: string | null;
    focusAlertId?: string | null;
    opacity?: number;
    filterSeverity?: string;
    filterEventType?: string;
    /** Settings › Alerts: the minimum severity and the warning groups drawn. */
    alertSettings?: MapAlertSettings;
}

const NWS_ALERT_CACHE_TTL_MS = 30 * 60 * 1000;
const NWS_ALERT_TIMESTAMP_TOLERANCE_MS = 120 * 60 * 1000;
const NWS_MAX_METADATA_ENTRIES = 600;
const NWS_MAX_GEOMETRY_ENTRIES = 220;
/** Snapshot list reuse window, and how often the layer checks for a newer snapshot. */
const NWS_TIMESTAMP_LIST_TTL_MS = 30 * 1000;

function ensureNWSLayers(map: MapLibreMap): boolean {
    if (!isStyleReady(map)) return false;
    try {
        ensureGeoJSONSource(map, NWS_SOURCE_ID, { type: 'FeatureCollection', features: [] });
        ensureFillLayer(
            map,
            { id: NWS_FILL_LAYER_ID, source: NWS_SOURCE_ID, slot: LAYER_SLOT.alerts },
            { 'fill-color': nwsFillColorExpression() as never, 'fill-opacity': nwsFillOpacityExpression() as never },
        );
        ensureLineLayer(
            map,
            { id: NWS_OUTLINE_LAYER_ID, source: NWS_SOURCE_ID, slot: LAYER_SLOT.alerts, filter: nwsNonSevereFilterExpression() },
            {
                'line-color': nwsOutlineColorExpression() as never,
                'line-width': nwsLineWidthExpression() as never,
                'line-opacity': nwsLineOpacityExpression() as never,
            },
        );
        ensureLineLayer(
            map,
            { id: NWS_OUTLINE_SEVERE_LAYER_ID, source: NWS_SOURCE_ID, slot: LAYER_SLOT.alerts, filter: nwsSevereFilterExpression() },
            {
                'line-color': nwsOutlineColorExpression() as never,
                'line-width': nwsLineWidthExpression() as never,
                'line-opacity': nwsLineOpacityExpression() as never,
            },
        );
        return true;
    } catch {
        return false;
    }
}

export function useNWSMapLibreLayer({
    map,
    apiRef,
    showNWSAlerts,
    historicalTimestamp,
    onFeaturesLoaded,
    onGeometriesLoaded,
    highlightedAlertId,
    focusAlertId,
    opacity = 0.4,
    filterSeverity = 'All',
    filterEventType = 'All',
    alertSettings,
}: UseNWSMapLibreLayerProps) {
    // Compared by value: a new settings object with the same choices does not repaint the layer.
    const alertSettingsKey = alertSettings ? alertSettings.severities.join(',') : '';
    const alertSettingsRef = useRef(alertSettings);
    const datasetOrderRef = useRef<string[]>([]);
    const datasetFeaturesRef = useRef<Map<string, NWSAlertFeature>>(new Map());
    const geometryRecordsRef = useRef<Map<string, NWSGeometryRecord>>(new Map());
    const loadRequestIdRef = useRef(0);
    const highlightedAlertIdRef = useRef<string | null>(highlightedAlertId ?? null);
    const selectedFeatureRef = useRef<string | null>(null);
    const opacityRef = useRef(opacity);
    const filterSeverityRef = useRef(filterSeverity);
    const filterEventTypeRef = useRef(filterEventType);
    const flashOverlayRef = useRef<NWSFlashCanvasOverlay | null>(null);
    // The alert snapshot on the map, so frames that resolve to it do not reload it.
    const shownSnapshotRef = useRef<string | null>(null);
    const timestampListRef = useRef<{ at: number; list: string[] } | null>(null);
    // What was last sent to the map; identical data is not re-sent, which would repaint the layer.
    const publishedRef = useRef<{ records: NWSGeometryRecord[]; signature: string } | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    // Stays set through the retries, until a load works or the layer is turned off.
    const [loadFailed, setLoadFailed] = useState(false);

    useEffect(() => {
        if (!map) return;
        const overlay = new NWSFlashCanvasOverlay(map, () => getSettings().warningFlash && !prefersReducedMotion());
        flashOverlayRef.current = overlay;
        return () => {
            overlay.dispose();
            if (flashOverlayRef.current === overlay) flashOverlayRef.current = null;
        };
    }, [map]);

    const stopSevereWarningFlash = useCallback(() => {
        flashOverlayRef.current?.clear();
    }, []);

    const publish = useCallback(() => {
        if (!map || !showNWSAlerts) return;
        if (!ensureNWSLayers(map)) return;
        const records = datasetOrderRef.current
            .map((id) => geometryRecordsRef.current.get(id))
            .filter((record): record is NWSGeometryRecord => Boolean(record));
        const settings = alertSettingsRef.current;
        const signature = [opacityRef.current, filterSeverityRef.current, filterEventTypeRef.current, highlightedAlertIdRef.current,
            settings ? settings.severities.join(',') : ''].join('|');
        const previous = publishedRef.current;
        const unchanged = previous !== null && previous.signature === signature && previous.records.length === records.length
            && previous.records.every((record, i) => record.id === records[i].id && record.geometry === records[i].geometry
                && record.feature.properties?.sent === records[i].feature.properties?.sent);
        if (unchanged && map.getSource(NWS_SOURCE_ID)) return;
        publishedRef.current = { records, signature };
        const collection = buildNWSFeatureCollection(records, {
            opacity: opacityRef.current,
            filterSeverity: filterSeverityRef.current,
            filterEventType: filterEventTypeRef.current,
            highlightedAlertId: highlightedAlertIdRef.current,
            settings,
        });
        setGeoJSONData(map, NWS_SOURCE_ID, collection);
        flashOverlayRef.current?.setData(collection);
    }, [map, showNWSAlerts]);

    const emitFeaturesLoaded = useCallback(() => {
        if (!onFeaturesLoaded) return;
        const features = datasetOrderRef.current
            .map((id) => getAlertFeatureSummary(id) ?? datasetFeaturesRef.current.get(id) ?? null)
            .filter((feature): feature is NWSAlertFeature => Boolean(feature));
        onFeaturesLoaded(features);
    }, [onFeaturesLoaded]);

    const emitGeometriesLoaded = useCallback(() => {
        if (!onGeometriesLoaded) return;
        const featuresWithGeometry = datasetOrderRef.current
            .map((id) => {
                const record = geometryRecordsRef.current.get(id);
                if (!record) return null;
                return { feature: getAlertFeatureSummary(id) ?? record.feature, geometry: record.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon };
            })
            .filter((item): item is { feature: NWSAlertFeature; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon } => Boolean(item));
        onGeometriesLoaded(featuresWithGeometry);
    }, [onGeometriesLoaded]);

    const republish = publish;

    const clearDatasetState = useCallback((removeLayers: boolean) => {
        loadRequestIdRef.current += 1;
        shownSnapshotRef.current = null;
        publishedRef.current = null;
        datasetOrderRef.current = [];
        datasetFeaturesRef.current.clear();
        geometryRecordsRef.current.clear();
        stopSevereWarningFlash();
        if (map) {
            if (removeLayers) {
                for (const layerId of [NWS_OUTLINE_SEVERE_LAYER_ID, NWS_OUTLINE_LAYER_ID, NWS_FILL_LAYER_ID]) {
                    try {
                        if (map.getLayer(layerId)) map.removeLayer(layerId);
                    } catch {
                        // Already removed.
                    }
                }
                try {
                    if (map.getSource(NWS_SOURCE_ID)) map.removeSource(NWS_SOURCE_ID);
                } catch {
                    // Already removed.
                }
            } else if (ensureNWSLayers(map)) {
                setGeoJSONData(map, NWS_SOURCE_ID, { type: 'FeatureCollection', features: [] });
            }
        }
        selectedFeatureRef.current = null;
        onFeaturesLoaded?.([]);
        onGeometriesLoaded?.([]);
    }, [map, onFeaturesLoaded, onGeometriesLoaded, stopSevereWarningFlash]);

    const getTimestampList = useCallback(async (): Promise<string[]> => {
        if (!apiRef.current) return [];
        const cached = timestampListRef.current;
        if (cached && Date.now() - cached.at < NWS_TIMESTAMP_LIST_TTL_MS) return cached.list;
        const timestamps = await apiRef.current.fetchNWSTimestamps();
        const list = Array.isArray(timestamps) ? [...timestamps].sort() : [];
        timestampListRef.current = { at: Date.now(), list };
        return list;
    }, [apiRef]);

    const loadAlertsFromTimestampEndpoint = useCallback(async (timestamp: string, requestId: number): Promise<void> => {
        if (!apiRef.current || requestId !== loadRequestIdRef.current) return;
        try {
            const features: NWSAlertFeature[] = await apiRef.current.fetchNWSAlertList(timestamp);
            if (requestId !== loadRequestIdRef.current) return;

            // Keep the previous snapshot visible while the replacement is in
            // flight. Swap to the new accumulation after the first valid batch,
            // then append later batches without blocking the first paint.
            const nextOrder: string[] = [];
            const nextFeatures = new Map<string, NWSAlertFeature>();
            const nextRecords = new Map<string, NWSGeometryRecord>();
            const seenIds = new Set<string>();
            let alertsSinceRender = 0;
            let swapped = false;
            // Only an empty map fills in batch by batch. A different snapshot replaces the shown
            // one in a single swap, so the map never shows part of a snapshot.
            const progressive = datasetOrderRef.current.length === 0;

            const swap = () => {
                datasetOrderRef.current = [...nextOrder];
                datasetFeaturesRef.current = new Map(nextFeatures);
                geometryRecordsRef.current = new Map(nextRecords);
                swapped = true;
                emitFeaturesLoaded();
                emitGeometriesLoaded();
                republish();
            };

            for (const feature of features) {
                if (requestId !== loadRequestIdRef.current) return;
                const resolvedId = getFeatureAlertCacheKey(feature);
                if (!resolvedId || seenIds.has(resolvedId)) continue;
                seenIds.add(resolvedId);

                upsertAlertMetadata(feature, NWS_ALERT_CACHE_TTL_MS);
                const geometry = normalizeAlertGeometry(feature);
                const sharedGeometry = setAlertGeometry(resolvedId, geometry, NWS_ALERT_CACHE_TTL_MS, false);
                if (!sharedGeometry.geometry) continue;

                nextOrder.push(resolvedId);
                nextFeatures.set(resolvedId, feature);
                nextRecords.set(resolvedId, { id: resolvedId, feature, geometry: sharedGeometry.geometry, bounds: sharedGeometry.bounds });

                alertsSinceRender++;
                if (alertsSinceRender >= NWS_ALERT_RENDER_BATCH_SIZE) {
                    alertsSinceRender = 0;
                    if (progressive && !swapped) {
                        swap();
                    } else if (progressive) {
                        datasetOrderRef.current = [...nextOrder];
                        datasetFeaturesRef.current = new Map(nextFeatures);
                        geometryRecordsRef.current = new Map(nextRecords);
                        emitFeaturesLoaded();
                        emitGeometriesLoaded();
                        republish();
                    }
                    // Yield either way so a long list does not block the frame.
                    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
                    if (requestId !== loadRequestIdRef.current) return;
                }
            }

            if (requestId !== loadRequestIdRef.current) return;
            if (!swapped) {
                swap();
            } else {
                datasetOrderRef.current = [...nextOrder];
                datasetFeaturesRef.current = new Map(nextFeatures);
                geometryRecordsRef.current = new Map(nextRecords);
                emitFeaturesLoaded();
                emitGeometriesLoaded();
                republish();
            }
            shownSnapshotRef.current = timestamp;
            setLoadFailed(false);
            evictAlertStore({ ttlMs: NWS_ALERT_CACHE_TTL_MS, maxMetadataEntries: NWS_MAX_METADATA_ENTRIES, maxGeometryEntries: NWS_MAX_GEOMETRY_ENTRIES });
            if (process.env.NODE_ENV !== 'production') {
                debugLog('NWSLayer', 'loadAlertsFromTimestampEndpoint complete', { totalAlerts: features.length, loadedAlerts: nextOrder.length });
            }
        } catch (err) {
            console.warn('[NWSLayer] Failed to load alerts from timestamp endpoint:', err);
            if (requestId === loadRequestIdRef.current) setLoadFailed(true);
        }
    }, [apiRef, emitFeaturesLoaded, emitGeometriesLoaded, republish]);

    useEffect(() => {
        highlightedAlertIdRef.current = highlightedAlertId ?? null;
        if (highlightedAlertId) updateAlertVisualState(highlightedAlertId, { isHighlighted: true });
        if (map) {
            const previous = selectedFeatureRef.current;
            if (previous && previous !== highlightedAlertId) {
                try {
                    map.setFeatureState({ source: NWS_SOURCE_ID, id: previous }, { selected: false });
                } catch {
                    // Source may not be ready yet.
                }
            }
            if (highlightedAlertId) {
                try {
                    map.setFeatureState({ source: NWS_SOURCE_ID, id: highlightedAlertId }, { selected: true });
                } catch {
                    // Feature may arrive with a later batch.
                }
                selectedFeatureRef.current = highlightedAlertId;
            } else {
                selectedFeatureRef.current = null;
            }
        }
        republish();
    }, [highlightedAlertId, map, republish]);

    useEffect(() => {
        opacityRef.current = opacity;
        republish();
    }, [opacity, republish]);

    useEffect(() => {
        filterSeverityRef.current = filterSeverity;
        filterEventTypeRef.current = filterEventType;
        alertSettingsRef.current = alertSettings;
        republish();
    // `alertSettingsKey` stands for `alertSettings` by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filterEventType, filterSeverity, alertSettingsKey, republish]);

    useEffect(() => {
        if (!map || !focusAlertId) return;
        const directMatch = geometryRecordsRef.current.get(focusAlertId);
        const matchedRecord = directMatch ?? [...geometryRecordsRef.current.values()].find(
            (record) => record.feature.id === focusAlertId || record.feature.properties.id === focusAlertId,
        );
        if (!matchedRecord?.bounds || !lngLatBoxValid(matchedRecord.bounds)) return;
        const box = matchedRecord.bounds;
        fitLngLatBounds(map, [box.west, box.south, box.east, box.north], { padding: 100, maxZoom: 10, duration: 1500 });
    }, [focusAlertId, map]);

    useEffect(() => {
        if (!map) return;
        const handleStyle = () => {
            if (!showNWSAlerts) return;
            republish();
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        return () => {
            stopStyleRecovery();
        };
    }, [map, republish, showNWSAlerts]);

    useEffect(() => {
        if (!map) return;
        if (!showNWSAlerts) {
            setIsLoading(false);
            setLoadFailed(false);
            clearDatasetState(true);
            return;
        }
        if (!apiRef.current) {
            setIsLoading(false);
            setLoadFailed(false);
            clearDatasetState(false);
            return;
        }
        ensureNWSLayers(map);
        // Alerts show the newest snapshot, and follow the timeline only while it is on a historical frame.
        const renderNWS = async () => {
            const requestId = ++loadRequestIdRef.current;
            try {
                const timestamps = await getTimestampList();
                if (requestId !== loadRequestIdRef.current) return;
                const latest = historicalTimestamp
                    ? findClosestTimestamp(historicalTimestamp, timestamps, NWS_ALERT_TIMESTAMP_TOLERANCE_MS)
                    : timestamps[timestamps.length - 1];
                if (!latest) {
                    setLoadFailed(false);
                    if (shownSnapshotRef.current !== null || datasetOrderRef.current.length > 0) clearDatasetState(false);
                    return;
                }
                if (latest === shownSnapshotRef.current) {
                    setLoadFailed(false);
                    return;
                }
                setIsLoading(true);
                await loadAlertsFromTimestampEndpoint(latest, requestId);
            } catch (err) {
                console.warn('Failed to load NWS', err);
                if (requestId === loadRequestIdRef.current) setLoadFailed(true);
            } finally {
                if (requestId === loadRequestIdRef.current) setIsLoading(false);
            }
        };
        void renderNWS();
        const interval = window.setInterval(() => void renderNWS(), NWS_TIMESTAMP_LIST_TTL_MS);
        return () => window.clearInterval(interval);
    }, [apiRef, clearDatasetState, getTimestampList, historicalTimestamp, loadAlertsFromTimestampEndpoint, map, showNWSAlerts]);

    useEffect(() => () => {
        loadRequestIdRef.current += 1;
    }, []);

    useEffect(() => {
        if (!showNWSAlerts) stopSevereWarningFlash();
        return () => stopSevereWarningFlash();
    }, [showNWSAlerts, stopSevereWarningFlash]);

    return { isLoading, loadFailed };
}
