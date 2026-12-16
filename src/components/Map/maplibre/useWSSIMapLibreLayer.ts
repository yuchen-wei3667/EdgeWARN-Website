'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchWSSI } from '@edgewarn/web-utils/net';
import { popCard, popHeader, popRow, popScale } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, topFeatureAt, type OverlayClickEvent } from './geojsonOverlay';

const WSSI_COLORS: Record<string, string> = {
    'WINTER WEATHER AREA': '#d2dfe7',
    MINOR: '#faf5a3',
    MODERATE: '#f7962f',
    MAJOR: '#e61f26',
    EXTREME: '#7853a1',
    None: 'rgba(0,0,0,0)',
    Unknown: '#999999',
};

const WSSI_SOURCE_ID = 'wpc-wssi';
const WSSI_LAYER_IDS = [
    'wpc-wssi-day1-fill', 'wpc-wssi-day1-outline',
    'wpc-wssi-day2-fill', 'wpc-wssi-day2-outline',
    'wpc-wssi-day3-fill', 'wpc-wssi-day3-outline',
];

function wssiColorFor(impact: unknown): string {
    return WSSI_COLORS[String(impact ?? 'Unknown')] ?? WSSI_COLORS.Unknown;
}

const WSSI_SCALE = ['WINTER WEATHER AREA', 'MINOR', 'MODERATE', 'MAJOR', 'EXTREME'] as const;
const WSSI_SCALE_LABELS = ['Area', 'Minor', 'Moderate', 'Major', 'Extreme'] as const;

/** "18Z 12/03/26 - 18Z 12/04/26" as "until Fri 1:00 PM" in local time; any other text stays as sent. */
function wssiValidity(validTime: unknown): string | null {
    if (!validTime) return null;
    const end = String(validTime).match(/-\s*(\d{2})Z\s+(\d{2})\/(\d{2})\/(\d{2})\s*$/);
    if (!end) return `valid ${String(validTime)}`;
    const [, hour, month, day, year] = end.map(Number);
    const until = new Date(Date.UTC(2000 + year, month - 1, day, hour));
    return `until ${until.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
}

function wssiPopupHtml(props: Record<string, unknown>): string {
    const impact = String(props.impact ?? 'Unknown');
    const step = WSSI_SCALE.indexOf(impact as typeof WSSI_SCALE[number]);
    const name = step < 0 ? 'Winter' : step === 0 ? 'Winter weather area' : `${WSSI_SCALE_LABELS[step]} winter`;
    return popCard(
        popHeader({
            icon: 'snow',
            tone: wssiColorFor(impact),
            title: step === 0 ? name : `${name} impacts`,
            subtitle: [`WSSI day ${props._day}`, wssiValidity(props.valid_time)].filter(Boolean).join(', '),
        })
        + (step < 0 ? '' : popScale(WSSI_SCALE.map((key, i) => ({ label: WSSI_SCALE_LABELS[i], color: WSSI_COLORS[key] })), step, impact))
        + (props.component ? popRow('Driven by', String(props.component)) : ''),
        { size: 'lg' },
    );
}

interface UseWSSIMapLibreLayerProps {
    map: MapLibreMap | null;
    showDay1: boolean;
    showDay2: boolean;
    showDay3: boolean;
}

export function useWSSIMapLibreLayer({ map, showDay1, showDay2, showDay3 }: UseWSSIMapLibreLayerProps) {
    const cacheRef = useRef(new ExpiringMap<number, GeoJSON.FeatureCollection>());
    const popupRef = useRef<MapPopupHandle | null>(null);

    useEffect(() => {
        if (!map) return;
        const days = [showDay1, showDay2, showDay3];
        if (!days.some(Boolean)) {
            removeOverlay(map, WSSI_SOURCE_ID, WSSI_LAYER_IDS);
            if (popupRef.current) {
                popupRef.current.remove();
                popupRef.current = null;
            }
            return;
        }
        let cancelled = false;
        const load = async () => {
            const features: GeoJSON.Feature[] = [];
            await Promise.all(
                days.map(async (visible, index) => {
                    const day = index + 1;
                    if (!visible) return;
                    try {
                        let data = cacheRef.current.get(day);
                        if (!data) {
                            data = await fetchWSSI(day as 1 | 2 | 3, { userAgent: null });
                            if (cancelled) return;
                            cacheRef.current.set(day, data);
                        }
                        for (const feature of data.features ?? []) {
                            if (feature.geometry?.type !== 'Polygon' && feature.geometry?.type !== 'MultiPolygon') continue;
                            features.push({
                                ...feature,
                                properties: { ...(feature.properties ?? {}), _day: day, _color: wssiColorFor(feature.properties?.impact) },
                            });
                        }
                    } catch (err) {
                        console.warn(`Failed to load WSSI day ${day}:`, err);
                    }
                }),
            );
            if (cancelled) return;
            if (!ensureOverlayLayers(map, WSSI_SOURCE_ID, [1, 2, 3].flatMap((day) => [
                {
                    id: `wpc-wssi-day${day}-fill`,
                    kind: 'fill' as const,
                    slot: LAYER_SLOT.outlookBackground,
                    filter: ['==', ['get', '_day'], day],
                    paint: { 'fill-color': ['get', '_color'], 'fill-opacity': 0.6 },
                },
                {
                    id: `wpc-wssi-day${day}-outline`,
                    kind: 'line' as const,
                    slot: LAYER_SLOT.outlookBackground,
                    filter: ['==', ['get', '_day'], day],
                    paint: { 'line-color': '#666666', 'line-width': 0.5, 'line-opacity': 0.8 },
                },
            ]))) return;
            setOverlayData(map, WSSI_SOURCE_ID, { type: 'FeatureCollection', features });
        };
        void load();

        const handleMapClick = (event: OverlayClickEvent) => {
            const feature = topFeatureAt(map, event, WSSI_LAYER_IDS.filter((id) => id.endsWith('-fill')));
            if (!feature) return;
            const props = (feature.properties ?? {}) as Record<string, unknown>;
            openOverlayPopup(map, popupRef, event.lngLat, () => wssiPopupHtml(props));
        };
        const handleStyle = () => {
            void load();
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        map.on('click', handleMapClick as never);
        return () => {
            cancelled = true;
            stopStyleRecovery();
            map.off('click', handleMapClick as never);
        };
    }, [map, showDay1, showDay2, showDay3]);
}
