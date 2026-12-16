'use client';

import type { NWSAlertFeature } from '@/types';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import { shouldRenderFeature, type MapAlertSettings } from '../layers/nws/nwsLayerHelpers';
import type { LngLatBox } from './engine';

export const NWS_SOURCE_ID = 'nws-alerts';
export const NWS_FILL_LAYER_ID = 'nws-alerts-fill';
export const NWS_OUTLINE_LAYER_ID = 'nws-alerts-outline';
export const NWS_OUTLINE_SEVERE_LAYER_ID = 'nws-alerts-outline-severe';

export const NWS_ALERT_RENDER_BATCH_SIZE = 20;

export const THICK_BORDER_EVENTS = new Set([
    'Flash Flood Warning',
    'Severe Thunderstorm Watch',
    'Tornado Watch',
    'Severe Thunderstorm Warning',
    'Tornado Warning',
]);

export const FLASH_BORDER_EVENTS = new Set([
    'Flash Flood Warning',
    'Severe Thunderstorm Warning',
    'Tornado Warning',
]);

export function getAlertBorderWeight(event: string, isSelected: boolean): number {
    const baseWeight = (isSelected ? 2 : 0.5) + (THICK_BORDER_EVENTS.has(event) ? 1.5 : 0);
    return FLASH_BORDER_EVENTS.has(event) ? baseWeight * 2 : baseWeight;
}

interface AlertPaintProps {
    _fillColor: string;
    _fillOpacity: number;
    _borderColor: string;
    _borderOpacity: number;
    _weight: number;
    _flash: number;
}

/**
 * Per-feature paint properties. MapLibre style layers read these through
 * `['get', ...]` expressions; hover/selection use feature-state on top.
 */
export function buildAlertPaintProps(feature: NWSAlertFeature, opacity: number, isSelected: boolean): AlertPaintProps {
    const props = feature.properties;
    const colors = getEventColors(props.event, props.severity || 'Unknown');
    const isFlashingWarning = FLASH_BORDER_EVENTS.has(props.event);
    return {
        _fillColor: colors.dot,
        _fillOpacity: isFlashingWarning ? 0 : opacity * 0.2,
        _borderColor: isSelected ? '#ffffff' : colors.border,
        _borderOpacity: THICK_BORDER_EVENTS.has(props.event) ? 1 : isSelected ? 1 : opacity,
        _weight: getAlertBorderWeight(props.event, isSelected),
        _flash: isFlashingWarning ? 1 : 0,
    };
}

interface NWSAlertRecord {
    id: string;
    feature: NWSAlertFeature;
    geometry: GeoJSON.MultiPolygon;
}

export interface NWSGeometryRecord extends NWSAlertRecord {
    bounds: LngLatBox | null;
}

/**
 * Build the rendered FeatureCollection from the accumulated dataset.
 * Feature ids are stable alert ids so selection survives `setData()` calls.
 */
export function buildNWSFeatureCollection(
    records: NWSAlertRecord[],
    options: { opacity: number; filterSeverity: string; filterEventType: string; highlightedAlertId: string | null; settings?: MapAlertSettings },
): GeoJSON.FeatureCollection<GeoJSON.MultiPolygon> {
    const features: Array<GeoJSON.Feature<GeoJSON.MultiPolygon>> = [];
    for (const record of records) {
        if (!shouldRenderFeature(record.feature, options.filterSeverity, options.filterEventType, options.settings)) continue;
        const isSelected = Boolean(options.highlightedAlertId && record.id === options.highlightedAlertId);
        features.push({
            type: 'Feature',
            id: record.id,
            geometry: record.geometry,
            properties: {
                event: record.feature.properties.event,
                severity: record.feature.properties.severity,
                headline: record.feature.properties.headline,
                ...buildAlertPaintProps(record.feature, options.opacity, isSelected),
            },
        });
    }
    return { type: 'FeatureCollection', features };
}

/** Outline color: white when the feature-state `selected` flag is set. */
export function nwsOutlineColorExpression(): unknown[] {
    return ['case', ['boolean', ['feature-state', 'selected'], false], '#ffffff', ['get', '_borderColor']];
}

export function nwsFillColorExpression(): unknown[] {
    return ['get', '_fillColor'];
}

export function nwsFillOpacityExpression(): unknown[] {
    return ['get', '_fillOpacity'];
}

export function nwsLineWidthExpression(): unknown[] {
    return ['get', '_weight'];
}

export function nwsLineOpacityExpression(): unknown[] {
    return ['get', '_borderOpacity'];
}

/** Filter matching only flashing severe-warning events. */
export function nwsSevereFilterExpression(): unknown[] {
    return ['==', ['get', '_flash'], 1];
}

export function nwsNonSevereFilterExpression(): unknown[] {
    return ['!=', ['get', '_flash'], 1];
}
