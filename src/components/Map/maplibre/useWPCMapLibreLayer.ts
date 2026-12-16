'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchWpcSurfaceAnalysis } from '@/utils/api/wpc-api';
import { popCard, popHeader, popReadings, popRow } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';
import { lngLatBoxesIntersect, type LngLatBox } from './engine';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, topFeatureAt, type OverlayClickEvent } from './geojsonOverlay';
import { ensureFrontImage, type FrontPip } from './spriteImages';
import { paddedViewportBox } from './viewportFilter';
import { tagWpcSurfaceFeature } from './wpcSurfaceFeatures';
import { getSettings } from '@/hooks/useSettings';
import { formatClock, formatPressureMb } from '@/utils/units/displayUnits';

const WPC_SOURCE_ID = 'wpc-surface';

const COLD_COLOR = '#1d4ed8';
const WARM_COLOR = '#dc2626';
const OCCLUDED_COLOR = '#7e22ce';

// WPC lists each front so that cold, warm and occluded pips sit left of the direction of its points; a
// stationary front has its cold triangles there and its warm semicircles on the other side.
const FRONT_SYMBOLS: ReadonlyArray<{ kind: string; spacing: number; pips: readonly FrontPip[] }> = [
    { kind: 'cold', spacing: 60, pips: [{ shape: 'triangle', color: COLD_COLOR, side: 'left' }] },
    { kind: 'warm', spacing: 60, pips: [{ shape: 'semicircle', color: WARM_COLOR, side: 'left' }] },
    { kind: 'occluded', spacing: 80, pips: [{ shape: 'triangle', color: OCCLUDED_COLOR, side: 'left' }, { shape: 'semicircle', color: OCCLUDED_COLOR, side: 'left' }] },
    { kind: 'stationary', spacing: 80, pips: [{ shape: 'triangle', color: COLD_COLOR, side: 'left' }, { shape: 'semicircle', color: WARM_COLOR, side: 'right' }] },
];

const frontSymbolId = (kind: string) => `wpc-surface-${kind}-symbols`;

const WPC_LAYER_IDS = [
    'wpc-surface-isobar', 'wpc-surface-trough', 'wpc-surface-cold', 'wpc-surface-warm', 'wpc-surface-occluded',
    'wpc-surface-stationary-base', 'wpc-surface-stationary', ...FRONT_SYMBOLS.map(({ kind }) => frontSymbolId(kind)),
    'wpc-surface-pressure-centers', 'wpc-surface-pressure-values',
];

interface TaggedFeature extends GeoJSON.Feature {
    geometry: GeoJSON.Geometry;
    _bbox: LngLatBox | null;
}

function featureBBox(feature: GeoJSON.Feature): LngLatBox | null {
    const geometry = feature.geometry;
    if (!geometry) return null;
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    const visit = (coords: unknown): void => {
        if (Array.isArray(coords) && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
            const [lng, lat] = coords as number[];
            if (lng < west) west = lng;
            if (lat < south) south = lat;
            if (lng > east) east = lng;
            if (lat > north) north = lat;
            return;
        }
        if (Array.isArray(coords)) for (const child of coords) visit(child);
    };
    visit((geometry as { coordinates: unknown }).coordinates);
    if (!Number.isFinite(west)) return null;
    return { west, south, east, north };
}

const SURFACE_NAMES: Readonly<Record<string, string>> = {
    high: 'High pressure center',
    low: 'Low pressure center',
    isobar: 'Isobar',
    trough: 'Trough',
    cold: 'Cold front',
    warm: 'Warm front',
    occluded: 'Occluded front',
    stationary: 'Stationary front',
    'other-line': 'Surface feature',
};

/** A front, trough or pressure center: its name, central pressure, and when the analysis was issued. */
function surfacePopupHtml(props: Record<string, unknown>): string {
    const units = getSettings();
    const issued = typeof props.issued === 'string' ? new Date(props.issued) : null;
    const hour = issued && Number.isFinite(issued.getTime()) ? formatClock(issued.getTime(), units) : null;
    const [pressure, pressureUnit] = props._pressure ? formatPressureMb(Number(props._pressure), units).split(' ') : [];
    return popCard(
        popHeader({ icon: 'front', title: SURFACE_NAMES[String(props._kind)] ?? 'Surface feature', subtitle: 'WPC surface analysis' })
        + (pressure ? popReadings([{ label: 'Central pressure', value: pressure, unit: pressureUnit }]) : '')
        + (hour ? popRow('Issued', hour) : ''),
        { size: 'md' },
    );
}

interface UseWPCMapLibreLayerProps {
    map: MapLibreMap | null;
    showWpc: boolean;
    currentTimestamp: string | null;
    onDataRendered?: () => void;
}

export function useWPCMapLibreLayer({ map, showWpc, currentTimestamp, onDataRendered }: UseWPCMapLibreLayerProps) {
    const dataRef = useRef<TaggedFeature[]>([]);
    const boundsSignatureRef = useRef('');
    const renderTimerRef = useRef<number | null>(null);
    const popupRef = useRef<MapPopupHandle | null>(null);

    const publish = useCallback(() => {
        // Image registration and layer operations require a loaded style. The
        // data request may finish before MapLibre has installed one.
        if (!map || !showWpc || !map.isStyleLoaded()) return;
        for (const { kind, pips } of FRONT_SYMBOLS) ensureFrontImage(map, `wpc-front-${kind}`, pips);
        if (!ensureOverlayLayers(map, WPC_SOURCE_ID, [
            { id: 'wpc-surface-isobar', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], 'isobar'], paint: { 'line-color': '#000000', 'line-width': 1.5, 'line-opacity': 0.6 } },
            { id: 'wpc-surface-trough', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['in', ['get', '_kind'], ['literal', ['trough', 'other-line']]], paint: { 'line-color': '#8B4513', 'line-width': 2, 'line-opacity': 0.9, 'line-dasharray': [8, 6] } },
            { id: 'wpc-surface-cold', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], 'cold'], paint: { 'line-color': COLD_COLOR, 'line-width': 3, 'line-opacity': 1 } },
            { id: 'wpc-surface-warm', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], 'warm'], paint: { 'line-color': WARM_COLOR, 'line-width': 3, 'line-opacity': 1 } },
            { id: 'wpc-surface-occluded', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], 'occluded'], paint: { 'line-color': OCCLUDED_COLOR, 'line-width': 3, 'line-opacity': 1 } },
            // Alternating blue and red: red dashes over a solid blue line.
            { id: 'wpc-surface-stationary-base', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], 'stationary'], paint: { 'line-color': COLD_COLOR, 'line-width': 3, 'line-opacity': 1 } },
            { id: 'wpc-surface-stationary', kind: 'line', slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], 'stationary'], paint: { 'line-color': WARM_COLOR, 'line-width': 3, 'line-opacity': 1, 'line-dasharray': [6, 6] } },
            ...FRONT_SYMBOLS.map(({ kind, spacing }) => ({
                id: frontSymbolId(kind), kind: 'symbol' as const, slot: LAYER_SLOT.outlookBackground, filter: ['==', ['get', '_kind'], kind],
                layout: { 'icon-image': `wpc-front-${kind}`, 'symbol-placement': 'line', 'symbol-spacing': spacing, 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true } as never,
            })),
            {
                id: 'wpc-surface-pressure-centers', kind: 'symbol', slot: LAYER_SLOT.labels,
                filter: ['in', ['get', '_kind'], ['literal', ['high', 'low']]],
                layout: { 'text-field': ['get', '_symbol'], 'text-size': 30, 'text-allow-overlap': true, 'text-ignore-placement': true },
                paint: { 'text-color': ['match', ['get', '_kind'], 'high', '#2563eb', 'low', '#dc2626', '#ffffff'] },
            },
            {
                id: 'wpc-surface-pressure-values', kind: 'symbol', slot: LAYER_SLOT.labels,
                filter: ['all', ['in', ['get', '_kind'], ['literal', ['high', 'low']]], ['has', '_pressure']],
                layout: { 'text-field': ['get', '_pressure'], 'text-size': 12, 'text-offset': [0, 1.65], 'text-allow-overlap': true, 'text-ignore-placement': true },
                paint: { 'text-color': ['match', ['get', '_kind'], 'high', '#2563eb', 'low', '#dc2626', '#ffffff'] },
            },
        ])) return;
        const box = paddedViewportBox(map, 0.15);
        const signature = `${box.west.toFixed(2)},${box.south.toFixed(2)},${box.east.toFixed(2)},${box.north.toFixed(2)}`;
        if (signature === boundsSignatureRef.current) return;
        boundsSignatureRef.current = signature;
        const visible = dataRef.current.filter((feature) => !feature._bbox || lngLatBoxesIntersect(box, feature._bbox));
        setOverlayData(map, WPC_SOURCE_ID, { type: 'FeatureCollection', features: visible });
        if (dataRef.current.length > 0) onDataRendered?.();
    }, [map, showWpc, onDataRendered]);

    useEffect(() => {
        if (!map) return;
        if (!showWpc) {
            dataRef.current = [];
            boundsSignatureRef.current = '';
            removeOverlay(map, WPC_SOURCE_ID, WPC_LAYER_IDS);
            if (popupRef.current) {
                popupRef.current.remove();
                popupRef.current = null;
            }
            return;
        }
        let cancelled = false;
        const load = async () => {
            try {
                const data = await fetchWpcSurfaceAnalysis(currentTimestamp ?? undefined);
                if (cancelled) return;
                dataRef.current = (data.features ?? []).flatMap((feature): TaggedFeature[] => {
                    const tagged = tagWpcSurfaceFeature(feature);
                    return tagged ? [{ ...tagged, geometry: tagged.geometry!, _bbox: featureBBox(tagged) }] : [];
                });
                boundsSignatureRef.current = '';
                publish();
            } catch (err) {
                console.warn('Failed to load WPC surface analysis:', err);
            }
        };
        void load();

        const scheduleRender = () => {
            if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
            renderTimerRef.current = window.setTimeout(() => {
                renderTimerRef.current = null;
                publish();
            }, 200);
        };
        const handleStyle = () => {
            boundsSignatureRef.current = '';
            publish();
        };
        const handleMapClick = (event: OverlayClickEvent) => {
            const feature = topFeatureAt(map, event, ['wpc-surface-isobar', 'wpc-surface-trough', 'wpc-surface-cold', 'wpc-surface-warm', 'wpc-surface-occluded', 'wpc-surface-stationary', 'wpc-surface-pressure-centers', 'wpc-surface-pressure-values']);
            if (!feature) return;
            const props = (feature.properties ?? {}) as Record<string, unknown>;
            openOverlayPopup(map, popupRef, event.lngLat, () => surfacePopupHtml(props));
        };
        map.on('moveend', scheduleRender);
        map.on('zoomend', scheduleRender);
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        map.on('click', handleMapClick as never);
        publish();
        return () => {
            cancelled = true;
            if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
            map.off('moveend', scheduleRender);
            map.off('zoomend', scheduleRender);
            stopStyleRecovery();
            map.off('click', handleMapClick as never);
        };
    }, [map, showWpc, currentTimestamp, publish]);
}
