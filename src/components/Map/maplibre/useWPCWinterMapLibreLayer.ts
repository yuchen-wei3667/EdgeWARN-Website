'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
    fetchAllSnowProbabilities,
    fetchIceProbability,
    getIceProbabilityColor,
    getSnowProbabilityColor,
} from '@/utils/api/wpc-pwpf-api';
import { popBar, popCard, popHeader, popReadings } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, topFeatureAt, type OverlayClickEvent } from './geojsonOverlay';

const SNOW_SOURCE_ID = 'wpc-winter-snow';
const ICE_SOURCE_ID = 'wpc-winter-ice';

interface SnowProbState {
    day1: { '04': boolean; '08': boolean; '12': boolean };
    day2: { '04': boolean; '08': boolean; '12': boolean };
    day3: { '04': boolean; '08': boolean; '12': boolean };
}

interface IceProbState {
    day1: boolean;
    day2: boolean;
    day3: boolean;
}

interface UseWPCWinterMapLibreLayerProps {
    map: MapLibreMap | null;
    snowProbState: SnowProbState;
    iceProbState: IceProbState;
}

function probValue(properties: GeoJSON.GeoJsonProperties): number {
    const raw = properties?.probability ?? properties?.PROBABILITY ?? properties?.prob;
    const numeric = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(numeric)) return numeric;
    const outlook = String(properties?.outlook ?? '').toLowerCase();
    if (outlook.includes('high')) return 80;
    if (outlook.includes('moderate')) return 50;
    if (outlook.includes('slight')) return 20;
    return 0;
}

function snowLayerId(day: number): { fill: string; outline: string } {
    return { fill: `wpc-snow-day${day}-fill`, outline: `wpc-snow-day${day}-outline` };
}

function iceLayerId(day: number): { fill: string; outline: string } {
    return { fill: `wpc-ice-day${day}-fill`, outline: `wpc-ice-day${day}-outline` };
}

function winterPopupHtml(props: Record<string, unknown>): string {
    const isIce = props._kind === 'ice';
    const title = isIce ? 'Ice, 0.25 inches or more' : `Snow, ${Number(props._threshold)} inches or more`;
    const color = String(props._color ?? '');
    const probability = Number(props._prob ?? props.probability);
    const valid = props.valid_time ?? props.VALID_TIME;
    return popCard(
        popHeader({
            icon: 'snow',
            tone: color || undefined,
            title,
            subtitle: [`WPC day ${props._day ?? '?'}`, valid ? `valid ${String(valid)}` : null].filter(Boolean).join(', '),
        })
        + popReadings([{ label: 'Probability', value: Number.isFinite(probability) ? `${probability}%` : '—' }])
        + (Number.isFinite(probability) ? `<div class="ew-pop__bars" data-bare>${popBar(probability, color || undefined)}</div>` : ''),
        { size: 'mdw' },
    );
}

export function useWPCWinterMapLibreLayer({ map, snowProbState, iceProbState }: UseWPCWinterMapLibreLayerProps) {
    const snowCacheRef = useRef(new ExpiringMap<number, GeoJSON.FeatureCollection>());
    const iceCacheRef = useRef(new ExpiringMap<number, GeoJSON.FeatureCollection>());
    const popupRef = useRef<MapPopupHandle | null>(null);

    useEffect(() => {
        if (!map) return;
        let cancelled = false;

        const activeThresholds = (day: 1 | 2 | 3): string[] => {
            const state = day === 1 ? snowProbState.day1 : day === 2 ? snowProbState.day2 : snowProbState.day3;
            return (['04', '08', '12'] as const).filter((threshold) => state[threshold]);
        };
        const snowActive = [1, 2, 3].some((day) => activeThresholds(day as 1 | 2 | 3).length > 0);
        const iceActive = iceProbState.day1 || iceProbState.day2 || iceProbState.day3;

        const load = async () => {
            const snowFeatures: GeoJSON.Feature[] = [];
            const iceFeatures: GeoJSON.Feature[] = [];
            await Promise.all([
                ...([1, 2, 3] as const).map(async (day) => {
                    const thresholds = activeThresholds(day);
                    if (thresholds.length === 0) return;
                    try {
                        let data = snowCacheRef.current.get(day);
                        if (!data) {
                            data = await fetchAllSnowProbabilities(day, { userAgent: null });
                            if (cancelled) return;
                            data.features.sort((a, b) => probValue(a.properties) - probValue(b.properties));
                            snowCacheRef.current.set(day, data);
                        }
                        for (const feature of data.features ?? []) {
                            if (feature.geometry?.type !== 'Polygon' && feature.geometry?.type !== 'MultiPolygon') continue;
                            const prob = probValue(feature.properties);
                            snowFeatures.push({
                                ...feature,
                                properties: {
                                    ...(feature.properties ?? {}),
                                    _day: day,
                                    _kind: 'snow',
                                    _threshold: String(feature.properties?.threshold ?? ''),
                                    _prob: prob,
                                    _color: getSnowProbabilityColor(prob),
                                },
                            });
                        }
                    } catch (err) {
                        console.warn(`Failed to load WPC snow day ${day}:`, err);
                    }
                }),
                ...([1, 2, 3] as const).map(async (day) => {
                    const active = day === 1 ? iceProbState.day1 : day === 2 ? iceProbState.day2 : iceProbState.day3;
                    if (!active) return;
                    try {
                        let data = iceCacheRef.current.get(day);
                        if (!data) {
                            data = await fetchIceProbability(day, { userAgent: null });
                            if (cancelled) return;
                            data.features.sort((a, b) => probValue(a.properties) - probValue(b.properties));
                            iceCacheRef.current.set(day, data);
                        }
                        for (const feature of data.features ?? []) {
                            if (feature.geometry?.type !== 'Polygon' && feature.geometry?.type !== 'MultiPolygon') continue;
                            const prob = probValue(feature.properties);
                            iceFeatures.push({
                                ...feature,
                                properties: {
                                    ...(feature.properties ?? {}),
                                    _day: day,
                                    _kind: 'ice',
                                    _prob: prob,
                                    _color: getIceProbabilityColor(prob),
                                },
                            });
                        }
                    } catch (err) {
                        console.warn(`Failed to load WPC ice day ${day}:`, err);
                    }
                }),
            ]);
            if (cancelled) return;

            if (snowActive) {
                const defs = [1, 2, 3].flatMap((day) => {
                    const ids = snowLayerId(day);
                    const thresholds = activeThresholds(day as 1 | 2 | 3);
                    const filter: unknown[] = ['all', ['==', ['get', '_day'], day], ['in', ['get', '_threshold'], ['literal', thresholds]]];
                    return [
                        { id: ids.fill, kind: 'fill' as const, slot: LAYER_SLOT.outlookBackground, filter, paint: { 'fill-color': ['get', '_color'], 'fill-opacity': 0.4 } },
                        { id: ids.outline, kind: 'line' as const, slot: LAYER_SLOT.outlookBackground, filter, paint: { 'line-color': ['get', '_color'], 'line-width': 2, 'line-opacity': 0.9 } },
                    ];
                });
                if (ensureOverlayLayers(map, SNOW_SOURCE_ID, defs)) {
                    setOverlayData(map, SNOW_SOURCE_ID, { type: 'FeatureCollection', features: snowFeatures });
                }
            } else {
                removeOverlay(map, SNOW_SOURCE_ID, [1, 2, 3].flatMap((day) => [snowLayerId(day).fill, snowLayerId(day).outline]));
            }

            if (iceActive) {
                const defs = [1, 2, 3]
                    .filter((day) => (day === 1 ? iceProbState.day1 : day === 2 ? iceProbState.day2 : iceProbState.day3))
                    .flatMap((day) => {
                        const ids = iceLayerId(day);
                        const filter: unknown[] = ['==', ['get', '_day'], day];
                        return [
                            { id: ids.fill, kind: 'fill' as const, slot: LAYER_SLOT.outlookBackground, filter, paint: { 'fill-color': ['get', '_color'], 'fill-opacity': 0.4 } },
                            { id: ids.outline, kind: 'line' as const, slot: LAYER_SLOT.outlookBackground, filter, paint: { 'line-color': ['get', '_color'], 'line-width': 2, 'line-opacity': 0.9 } },
                        ];
                    });
                if (ensureOverlayLayers(map, ICE_SOURCE_ID, defs)) {
                    setOverlayData(map, ICE_SOURCE_ID, { type: 'FeatureCollection', features: iceFeatures });
                }
            } else {
                removeOverlay(map, ICE_SOURCE_ID, [1, 2, 3].flatMap((day) => [iceLayerId(day).fill, iceLayerId(day).outline]));
            }
        };
        void load();

        const handleMapClick = (event: OverlayClickEvent) => {
            const feature = topFeatureAt(map, event, [1, 2, 3].flatMap((day) => [snowLayerId(day).fill, iceLayerId(day).fill]));
            if (!feature) return;
            const props = (feature.properties ?? {}) as Record<string, unknown>;
            openOverlayPopup(map, popupRef, event.lngLat, () => winterPopupHtml(props));
        };
        const handleStyle = () => {
            void load();
        };
        map.on('click', handleMapClick as never);
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        return () => {
            cancelled = true;
            map.off('click', handleMapClick as never);
            stopStyleRecovery();
        };
    }, [map, snowProbState, iceProbState]);
}
