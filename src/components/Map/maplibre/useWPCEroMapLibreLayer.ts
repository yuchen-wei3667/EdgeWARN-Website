'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchWPCEro } from '@edgewarn/web-utils/net';
import type { MapClickItem } from '../utils/mapClickContent';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, removeOverlay, setOverlayData } from './geojsonOverlay';

const WPC_ERO_COLORS: Record<string, string> = {
    Marginal: '#00ff00',
    Slight: '#ffff00',
    Moderate: '#ff0000',
    High: '#ff00ff',
};

const ERO_ORDER = ['Marginal', 'Slight', 'Moderate', 'High'];
const ERO_SOURCE_ID = 'wpc-ero';

function eroCategory(properties: GeoJSON.GeoJsonProperties): string {
    return String(properties?.outlook ?? '').split(' ')[0] || 'Unknown';
}

function eroColorFor(category: string): string {
    return WPC_ERO_COLORS[category] ?? '#808080';
}

interface UseWPCEroMapLibreLayerProps {
    map: MapLibreMap | null;
    showDay1: boolean;
    showDay2: boolean;
    showDay3: boolean;
    showDay4: boolean;
    showDay5: boolean;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
}

export function useWPCEroMapLibreLayer({ map, showDay1, showDay2, showDay3, showDay4, showDay5, setClickItems, clearClickItems }: UseWPCEroMapLibreLayerProps) {
    const cacheRef = useRef(new ExpiringMap<number, GeoJSON.FeatureCollection>());

    useEffect(() => {
        if (!map) return;
        const days = [showDay1, showDay2, showDay3, showDay4, showDay5];
        let cancelled = false;
        const load = async () => {
            const features: GeoJSON.Feature[] = [];
            await Promise.all(
                days.map(async (visible, index) => {
                    const day = index + 1;
                    const source = `wpc-ero:${day}`;
                    if (!visible) {
                        clearClickItems?.(source);
                        return;
                    }
                    try {
                        let data = cacheRef.current.get(day);
                        if (!data) {
                            data = await fetchWPCEro(day as 1 | 2 | 3 | 4 | 5, { userAgent: null });
                            if (cancelled) return;
                            cacheRef.current.set(day, data);
                        }
                        const dayFeatures = (data.features ?? []).flatMap((feature): GeoJSON.Feature[] => {
                            if (feature.geometry?.type !== 'Polygon' && feature.geometry?.type !== 'MultiPolygon') return [];
                            const category = eroCategory(feature.properties);
                            return [{
                                ...feature,
                                properties: { ...(feature.properties ?? {}), _day: day, _color: eroColorFor(category), _category: category },
                            }];
                        });
                        features.push(...dayFeatures);
                        setClickItems?.(
                            source,
                            dayFeatures.flatMap((feature, featureIndex): MapClickItem[] => {
                                const category = String(feature.properties?._category ?? 'Unknown');
                                return [{
                                    id: `wpc-ero:${day}:${String(feature.id ?? featureIndex)}`,
                                    category: 'outlook',
                                    title: `WPC Day ${day} ERO`,
                                    subtitle: category,
                                    geometry: feature.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
                                    source: 'Weather Prediction Center',
                                    properties: feature.properties,
                                    priority: ERO_ORDER.indexOf(category),
                                }];
                            }),
                        );
                    } catch (err) {
                        console.warn(`Failed to load WPC ERO day ${day}:`, err);
                    }
                }),
            );
            if (cancelled) return;
            const defs = days.flatMap((visible, index) => {
                const day = index + 1;
                if (!visible) return [];
                return [
                    {
                        id: `wpc-ero-day${day}-fill`,
                        kind: 'fill' as const,
                        slot: LAYER_SLOT.outlookBackground,
                        filter: ['==', ['get', '_day'], day],
                        paint: { 'fill-color': ['get', '_color'], 'fill-opacity': 0.3 },
                    },
                    {
                        id: `wpc-ero-day${day}-outline`,
                        kind: 'line' as const,
                        slot: LAYER_SLOT.outlookBackground,
                        filter: ['==', ['get', '_day'], day],
                        paint: { 'line-color': ['get', '_color'], 'line-width': 2, 'line-opacity': 0.8 },
                    },
                ];
            });
            if (defs.length === 0) {
                removeOverlay(map, ERO_SOURCE_ID, [
                    'wpc-ero-day1-fill', 'wpc-ero-day1-outline',
                    'wpc-ero-day2-fill', 'wpc-ero-day2-outline',
                    'wpc-ero-day3-fill', 'wpc-ero-day3-outline',
                    'wpc-ero-day4-fill', 'wpc-ero-day4-outline',
                    'wpc-ero-day5-fill', 'wpc-ero-day5-outline',
                ]);
                return;
            }
            if (!ensureOverlayLayers(map, ERO_SOURCE_ID, defs)) return;
            setOverlayData(map, ERO_SOURCE_ID, { type: 'FeatureCollection', features });
        };
        void load();
        const handleStyle = () => {
            void load();
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        return () => {
            cancelled = true;
            stopStyleRecovery();
        };
    }, [map, showDay1, showDay2, showDay3, showDay4, showDay5, setClickItems, clearClickItems]);
}
