'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import { subscribeStyleRecovery } from './styleRecovery';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { AVAILABLE_OUTLOOK_TYPES, fetchSPCOutlook, type SPCDay, type SPCOutlookType } from '@edgewarn/web-utils/net';
import type { MapClickItem } from '../utils/mapClickContent';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, removeOverlay, setOverlayData, type OverlayLayerDef } from './geojsonOverlay';
import { ensureHatchImage } from './spriteImages';
import { createHatchImageId, processOutlookFeatures } from './spcMaplibreGeo';

interface SPCOutlookConfig {
    categorical: boolean;
    tornado: boolean;
    hail: boolean;
    wind: boolean;
}

interface UseSPCMapLibreLayerProps {
    map: MapLibreMap | null;
    activeDay: SPCDay | null;
    config: SPCOutlookConfig;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
}

function getLayerKey(day: SPCDay, type: SPCOutlookType): string {
    return `day${day}${type}`;
}

function sourceIdForKey(key: string): string {
    return `spc-outlook-${key}`;
}

function layerDefsForKey(key: string): OverlayLayerDef[] {
    const prefix = `spc-outlook-${key}`;
    return [
        {
            id: `${prefix}-fill`,
            kind: 'fill',
            slot: LAYER_SLOT.outlookBackground,
            paint: {
                'fill-color': ['case', ['==', ['get', '_cig'], 1], 'rgba(0,0,0,0)', ['get', '_color']],
                'fill-opacity': ['case', ['==', ['get', '_cig'], 1], 0, 0.4],
            },
        },
        {
            id: `${prefix}-hatch`,
            kind: 'fill',
            slot: LAYER_SLOT.outlookBackground,
            filter: ['==', ['get', '_cig'], 1],
            paint: { 'fill-pattern': ['get', '_hatch'], 'fill-opacity': 1 },
        },
        {
            id: `${prefix}-outline`,
            kind: 'line',
            slot: LAYER_SLOT.outlookBackground,
            paint: { 'line-color': '#000000', 'line-width': 1, 'line-opacity': 1 },
        },
        {
            id: `${prefix}-label`,
            kind: 'symbol',
            slot: LAYER_SLOT.labels,
            paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0, 0, 0, 0.8)', 'text-halo-width': 1.5 },
            layout: { 'text-field': ['get', '_label'], 'text-size': 11, 'text-allow-overlap': false, 'text-ignore-placement': false },
        },
    ];
}

/** The outlook keys one day and type selection draws: only `day`'s, only the types switched on that the day has. */
export function wantedSpcKeys(day: SPCDay | null, config: Partial<Record<SPCOutlookType, boolean>>): string[] {
    if (day === null) return [];
    return (['categorical', 'tornado', 'hail', 'wind'] as SPCOutlookType[])
        .filter((type) => config[type] && AVAILABLE_OUTLOOK_TYPES[day].includes(type))
        .map((type) => getLayerKey(day, type));
}

export function useSPCMapLibreLayer({ map, activeDay, config, setClickItems, clearClickItems }: UseSPCMapLibreLayerProps) {
    const loadedRef = useRef(new Set<string>());
    const dataRef = useRef(new ExpiringMap<string, Awaited<ReturnType<typeof fetchSPCOutlook>>>());
    // The keys that should be on the map now; a fetch that lands after the day changed is dropped.
    const wantedRef = useRef(new Set<string>());
    useEffect(() => { wantedRef.current = new Set(wantedSpcKeys(activeDay, config)); }, [activeDay, config]);

    const removeKey = useCallback((day: SPCDay, type: SPCOutlookType) => {
        if (!map) return;
        const key = getLayerKey(day, type);
        removeOverlay(map, sourceIdForKey(key), layerDefsForKey(key).map((def) => def.id));
        loadedRef.current.delete(key);
        dataRef.current.delete(key);
        clearClickItems?.(`spc:${key}`);
    }, [map, clearClickItems]);

    const loadOutlook = useCallback(async (day: SPCDay, type: SPCOutlookType) => {
        if (!map || loadedRef.current.has(getLayerKey(day, type))) return;
        if (!AVAILABLE_OUTLOOK_TYPES[day].includes(type)) return;
        const key = getLayerKey(day, type);
        try {
            const cached = dataRef.current.get(key);
            const data = cached ?? await fetchSPCOutlook(day, type, { userAgent: null });
            if (!cached) dataRef.current.set(key, data);
            if (!map.getContainer() || !wantedRef.current.has(key)) return;
            const isCategorical = day <= 3 && type === 'categorical';
            const dayLabel = `Day ${day}`;
            const typeLabel = type.charAt(0).toUpperCase() + type.slice(1);
            const { features, items } = processOutlookFeatures(data.features, isCategorical, dayLabel, typeLabel, day >= 4);
            for (const feature of features) {
                if (feature.properties?._cig === 1 && typeof feature.properties?._color === 'string') {
                    ensureHatchImage(map, createHatchImageId(feature.properties._color), feature.properties._color);
                }
            }
            const sourceId = sourceIdForKey(key);
            if (!ensureOverlayLayers(map, sourceId, layerDefsForKey(key))) return;
            setOverlayData(map, sourceId, { ...data, features });
            loadedRef.current.add(key);
            setClickItems?.(
                `spc:${key}`,
                items.flatMap(({ feature, label, priority, index }): MapClickItem => ({
                    id: `spc:${key}:${String((feature as GeoJSON.Feature).id ?? index)}:${label}`,
                    category: 'outlook',
                    title: `SPC ${dayLabel} ${typeLabel}`,
                    subtitle: label,
                    geometry: feature.geometry,
                    source: 'Storm Prediction Center',
                    properties: feature.properties,
                    priority,
                })),
            );
        } catch (err) {
            console.error(`Failed to load SPC Day ${day} ${type} layer:`, err);
        }
    }, [map, setClickItems]);

    useEffect(() => {
        if (!map) return;
        if (activeDay === null) {
            for (const key of [...loadedRef.current]) {
                const match = key.match(/^day(\d)([a-z]+)$/);
                if (!match) continue;
                removeOverlay(map, sourceIdForKey(key), layerDefsForKey(key).map((def) => def.id));
                clearClickItems?.(`spc:${key}`);
            }
            loadedRef.current.clear();
            dataRef.current.clear();
            return;
        }
        // Days are one at a time: whatever another day (or a type switched off) left on the map goes first.
        const wanted = new Set(wantedSpcKeys(activeDay, config));
        for (const key of [...loadedRef.current]) {
            const match = key.match(/^day(\d)([a-z]+)$/);
            if (match && !wanted.has(key)) removeKey(Number(match[1]) as SPCDay, match[2] as SPCOutlookType);
        }
        (['categorical', 'tornado', 'hail', 'wind'] as SPCOutlookType[]).forEach((type) => {
            if (wanted.has(getLayerKey(activeDay, type)) && !loadedRef.current.has(getLayerKey(activeDay, type))) void loadOutlook(activeDay, type);
        });
    }, [map, activeDay, config, loadOutlook, removeKey, clearClickItems]);

    useEffect(() => {
        if (!map) return;
        const handleStyle = () => {
            // Style replacement drops sources; republish cached active keys.
            loadedRef.current.clear();
            if (activeDay === null) return;
            (['categorical', 'tornado', 'hail', 'wind'] as SPCOutlookType[]).forEach((type) => {
                if (config[type]) void loadOutlook(activeDay, type);
            });
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        return () => {
            stopStyleRecovery();
        };
    }, [map, activeDay, config, loadOutlook, clearClickItems]);
}
