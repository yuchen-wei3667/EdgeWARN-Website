'use client';

import { ExpiringMap } from '../helpers/expiringMap.ts';

import { NWSAlertFeature, NWSAlertProperties } from '@/types';
import { getFeatureAlertCacheKey } from '@edgewarn/web-utils/alerts';
import { lngLatBoxFromMultiPolygon, type LngLatBox } from '@/components/Map/maplibre/engine';


type GeometryState = 'missing' | 'simplified' | 'full';

interface AlertDisplayProps {
    event: string;
    severity: string;
    headline: string;
    effective: string;
    expires: string;
    areaDesc: string;
}

interface CanonicalAlertRecord {
    id: string;
    display: AlertDisplayProps;
    bounds: LngLatBox | null;
    geometryState: GeometryState;
    lastAccessedAt: number;
    isVisible: boolean;
    isHighlighted: boolean;
    isSevere: boolean;
}

interface CachedMetadataEntry {
    record: CanonicalAlertRecord;
    feature: NWSAlertFeature;
    expiresAt: number;
}

interface CachedGeometryEntry {
    bounds: LngLatBox | null;
    simplifiedGeometry: GeoJSON.MultiPolygon | null;
    fullGeometry: GeoJSON.MultiPolygon | null;
    geometryState: GeometryState;
    lastAccessedAt: number;
    expiresAt: number;
}

interface CachedDetailEntry {
    description: string;
    instruction: string;
    geocode: NWSAlertProperties['geocode'];
    affectedZones: string[];
    expiresAt: number;
}

interface SharedAlertStoreOptions {
    ttlMs: number;
    maxMetadataEntries: number;
    maxGeometryEntries: number;
}

interface SharedAlertGeometryEntry {
    bounds: LngLatBox | null;
    geometryState: GeometryState;
    geometry: GeoJSON.MultiPolygon | null;
}

const SEVERE_ALERT_EVENTS = new Set([
    'Severe Thunderstorm Watch',
    'Severe Thunderstorm Warning',
    'Tornado Watch',
    'Tornado Warning',
    'Flash Flood Warning',
    'Special Weather Statement'
]);

const metadataCache = new ExpiringMap<string, CachedMetadataEntry>();
const geometryCache = new ExpiringMap<string, CachedGeometryEntry>();
const detailCache = new ExpiringMap<string, CachedDetailEntry>();

function isCacheFresh(expiresAt: number): boolean {
    return expiresAt > Date.now();
}

function isSevereAlertEvent(event?: string | null): boolean {
    return Boolean(event && SEVERE_ALERT_EVENTS.has(event));
}

function getGeometryBounds(geometry: GeoJSON.MultiPolygon): LngLatBox | null {
    return lngLatBoxFromMultiPolygon(geometry);
}

export function upsertAlertMetadata(feature: NWSAlertFeature, ttlMs: number): CanonicalAlertRecord {
    const id = getFeatureAlertCacheKey(feature);
    const now = Date.now();
    const existing = metadataCache.get(id);
    const geometryEntry = geometryCache.get(id);

    const record: CanonicalAlertRecord = {
        id,
        display: {
            event: feature.properties.event,
            severity: feature.properties.severity || 'Unknown',
            headline: feature.properties.headline || '',
            effective: feature.properties.effective || '',
            expires: feature.properties.expires || '',
            areaDesc: feature.properties.areaDesc || ''
        },
        bounds: geometryEntry?.bounds ?? existing?.record.bounds ?? null,
        geometryState: geometryEntry?.geometryState ?? existing?.record.geometryState ?? 'missing',
        lastAccessedAt: now,
        isVisible: existing?.record.isVisible ?? false,
        isHighlighted: existing?.record.isHighlighted ?? false,
        isSevere: isSevereAlertEvent(feature.properties.event)
    };

    metadataCache.set(id, {
        record,
        feature: {
            ...feature,
            geometry: null,
            properties: {
                ...feature.properties,
                description: '',
                instruction: ''
            }
        },
        expiresAt: now + ttlMs
    });

    detailCache.set(id, {
        description: feature.properties.description || '',
        instruction: feature.properties.instruction || '',
        geocode: feature.properties.geocode,
        affectedZones: feature.properties.affectedZones || [],
        expiresAt: now + ttlMs
    });

    return record;
}

export function setAlertGeometry(id: string, geometry: GeoJSON.MultiPolygon | null, ttlMs: number, keepFullGeometry: boolean): SharedAlertGeometryEntry {
    const now = Date.now();
    const geometryEntry: CachedGeometryEntry = {
        bounds: geometry ? getGeometryBounds(geometry) : null,
        simplifiedGeometry: geometry,
        fullGeometry: keepFullGeometry ? geometry : null,
        geometryState: geometry ? (keepFullGeometry ? 'full' : 'simplified') : 'missing',
        lastAccessedAt: now,
        expiresAt: now + ttlMs
    };

    geometryCache.set(id, geometryEntry);

    const metadata = metadataCache.get(id);
    if (metadata) {
        metadata.record.bounds = geometryEntry.bounds;
        metadata.record.geometryState = geometryEntry.geometryState;
        metadata.record.lastAccessedAt = now;
    }

    return {
        bounds: geometryEntry.bounds,
        geometryState: geometryEntry.geometryState,
        geometry: keepFullGeometry ? geometryEntry.fullGeometry : geometryEntry.simplifiedGeometry
    };
}

export function getAlertFeatureSummary(id: string): NWSAlertFeature | null {
    const metadata = metadataCache.get(id);
    if (!metadata || !isCacheFresh(metadata.expiresAt)) {
        return null;
    }

    metadata.record.lastAccessedAt = Date.now();
    return metadata.feature;
}

export function getAlertGeometry(id: string, requireFullGeometry = false): SharedAlertGeometryEntry | null {
    const geometryEntry = geometryCache.get(id);
    if (!geometryEntry || !isCacheFresh(geometryEntry.expiresAt)) {
        return null;
    }

    geometryEntry.lastAccessedAt = Date.now();

    if (requireFullGeometry) {
        return {
            bounds: geometryEntry.bounds,
            geometryState: geometryEntry.fullGeometry ? 'full' : geometryEntry.geometryState,
            geometry: geometryEntry.fullGeometry
        };
    }

    return {
        bounds: geometryEntry.bounds,
        geometryState: geometryEntry.geometryState,
        geometry: geometryEntry.simplifiedGeometry ?? geometryEntry.fullGeometry
    };
}

export function updateAlertVisualState(id: string, updates: Partial<Pick<CanonicalAlertRecord, 'isVisible' | 'isHighlighted' | 'lastAccessedAt'>>): void {
    const metadata = metadataCache.get(id);
    if (!metadata) {
        return;
    }

    metadata.record = {
        ...metadata.record,
        ...updates,
        lastAccessedAt: updates.lastAccessedAt ?? Date.now()
    };
}

function dehydrateAlertGeometry(id: string): void {
    const geometryEntry = geometryCache.get(id);
    if (!geometryEntry) {
        return;
    }

    geometryEntry.fullGeometry = null;
    if (geometryEntry.simplifiedGeometry) {
        geometryEntry.geometryState = 'simplified';
    } else {
        geometryEntry.geometryState = 'missing';
    }

    const metadata = metadataCache.get(id);
    if (metadata) {
        metadata.record.geometryState = geometryEntry.geometryState;
    }
}

export function evictAlertStore(options: SharedAlertStoreOptions): void {
    const now = Date.now();

    for (const [id, entry] of metadataCache) {
        if (!isCacheFresh(entry.expiresAt)) {
            metadataCache.delete(id);
            detailCache.delete(id);
        }
    }

    for (const [id, entry] of geometryCache) {
        if (!isCacheFresh(entry.expiresAt)) {
            geometryCache.delete(id);
        }
    }

    const metadataOverflow = metadataCache.size - options.maxMetadataEntries;
    if (metadataOverflow > 0) {
        const candidates = [...metadataCache.entries()]
            .filter(([, entry]) => !entry.record.isVisible && !entry.record.isHighlighted)
            .sort((a, b) => a[1].record.lastAccessedAt - b[1].record.lastAccessedAt);

        for (const [id] of candidates.slice(0, metadataOverflow)) {
            metadataCache.delete(id);
            detailCache.delete(id);
            geometryCache.delete(id);
        }
    }

    const geometryOverflow = geometryCache.size - options.maxGeometryEntries;
    if (geometryOverflow > 0) {
        const candidates = [...geometryCache.entries()]
            .map(([id, entry]) => ({
                id,
                entry,
                record: metadataCache.get(id)?.record ?? null
            }))
            .filter(item => !item.record?.isVisible && !item.record?.isHighlighted)
            .sort((a, b) => {
                const severeDelta = Number(Boolean(a.record?.isSevere)) - Number(Boolean(b.record?.isSevere));
                if (severeDelta !== 0) {
                    return severeDelta;
                }
                return a.entry.lastAccessedAt - b.entry.lastAccessedAt;
            });

        for (const candidate of candidates.slice(0, geometryOverflow)) {
            geometryCache.delete(candidate.id);
            const metadata = metadataCache.get(candidate.id);
            if (metadata) {
                metadata.record.geometryState = 'missing';
                metadata.record.bounds = candidate.entry.bounds;
            }
        }
    }

    for (const metadata of metadataCache.values()) {
        if (!metadata.record.isVisible && !metadata.record.isHighlighted && metadata.record.lastAccessedAt + options.ttlMs < now) {
            dehydrateAlertGeometry(metadata.record.id);
        }
    }
}
