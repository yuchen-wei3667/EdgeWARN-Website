'use client';

import { difference } from '@turf/difference';
import { featureCollection, multiPolygon, polygon as turfPolygon } from '@turf/helpers';
import { SPC_D48_COLORS, SPC_OUTLOOK_COLORS, SPC_PROB_COLORS } from '../constants';

const THREAT_LEVEL_ORDER: Record<string, number> = {
    TSTM: 0,
    MRGL: 1,
    SLGT: 2,
    ENH: 3,
    MDT: 4,
    HIGH: 5,
};

function normalizeRiskLabel(value: unknown): string {
    if (typeof value !== 'string' && typeof value !== 'number') return 'Unknown';
    const text = String(value).trim();
    if (!text) return 'Unknown';
    const normalized = text.replace(/\s+risk%?$/i, '').trim();
    if (/^general\s+thunderstorms$/i.test(normalized)) return 'General';
    return normalized;
}

function getConditionalIntensityGroupNumber(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const text = String(value).trim();
    if (!text) return null;
    const match = text.match(/conditional\s+intensity\s+group\s*(\d+)/i);
    return match ? match[1] : null;
}

function formatSPCDisplayLabel(value: unknown, isCategorical: boolean): string {
    const cigNumber = getConditionalIntensityGroupNumber(value);
    if (cigNumber) return `CIG${cigNumber}`;
    if (isCategorical) return normalizeRiskLabel(value);
    return String(value ?? 'Unknown').trim() || 'Unknown';
}

function formatSPCProbabilityLabel(value: unknown, fallbackValue?: unknown): string {
    const raw = String(value ?? fallbackValue ?? 'Unknown').trim();
    if (!raw) return 'Unknown';
    if (/predictability too low/i.test(raw)) return 'Predictability Too Low';
    if (/^\d+%$/.test(raw)) return raw;
    if (/^0?\.\d+$/.test(raw)) return `${Math.round(Number(raw) * 100)}%`;
    if (/^\d+$/.test(raw)) return `${raw}%`;
    return raw;
}

function resolveSpcFeatureColor(properties: GeoJSON.GeoJsonProperties | undefined, isCategorical: boolean, probColors: Record<string, string>): string {
    const label = properties?.LABEL;
    const dn = properties?.DN;
    if (isCategorical && typeof label === 'string' && SPC_OUTLOOK_COLORS[label]) return SPC_OUTLOOK_COLORS[label];
    if (!isCategorical) {
        if (typeof label === 'string' && probColors[label]) return probColors[label];
        if ((typeof dn === 'string' || typeof dn === 'number') && probColors[String(dn)]) return probColors[String(dn)];
    }
    if (typeof properties?.stroke === 'string' && properties.stroke.trim()) return properties.stroke;
    if (typeof properties?.fill === 'string' && properties.fill.trim()) return properties.fill;
    return '#808080';
}

function getThreatOrder(feature: GeoJSON.Feature): number {
    const label = feature.properties?.LABEL;
    if (typeof label === 'string' && THREAT_LEVEL_ORDER[label] !== undefined) return THREAT_LEVEL_ORDER[label];
    const dn = feature.properties?.DN;
    if (typeof dn === 'number' && Number.isFinite(dn)) return dn;
    if (typeof dn === 'string') {
        const numericDn = Number(dn);
        if (Number.isFinite(numericDn)) return numericDn;
    }
    return 0;
}

function featureToTurfPoly(feature: GeoJSON.Feature): ReturnType<typeof turfPolygon> | ReturnType<typeof multiPolygon> | null {
    const geom = feature.geometry;
    if (geom.type === 'Polygon') return turfPolygon(geom.coordinates);
    if (geom.type === 'MultiPolygon') return multiPolygon(geom.coordinates);
    return null;
}

function isPolygonFeature(value: unknown): value is GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<GeoJSON.Feature>;
    if (candidate.type !== 'Feature' || !candidate.geometry) return false;
    return candidate.geometry.type === 'Polygon' || candidate.geometry.type === 'MultiPolygon';
}

/**
 * Cut holes in lower-threat polygons where higher-threat polygons exist so
 * semi-transparent fills do not visually stack.
 */
function cutOverlappingPolygons(features: GeoJSON.Feature[]): GeoJSON.Feature[] {
    const sorted = [...features].sort((a, b) => getThreatOrder(a) - getThreatOrder(b));
    const result: GeoJSON.Feature[] = [];
    for (let i = 0; i < sorted.length; i++) {
        let current = { ...sorted[i], geometry: { ...sorted[i].geometry } } as GeoJSON.Feature;
        for (let j = i + 1; j < sorted.length; j++) {
            const higherPoly = featureToTurfPoly(sorted[j]);
            const currentPoly = featureToTurfPoly(current);
            if (!currentPoly || !higherPoly) continue;
            try {
                const diff = difference(
                    featureCollection([currentPoly as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>, higherPoly as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>]),
                );
                if (diff && isPolygonFeature(diff)) {
                    current = { ...current, geometry: diff.geometry };
                } else {
                    current = { ...current, geometry: { type: 'Polygon', coordinates: [] } as GeoJSON.Polygon };
                    break;
                }
            } catch {
                // Keep the original geometry when the difference fails.
            }
        }
        if (current.geometry.type === 'Polygon' && (current.geometry as GeoJSON.Polygon).coordinates.length > 0) result.push(current);
        else if (current.geometry.type === 'MultiPolygon' && (current.geometry as GeoJSON.MultiPolygon).coordinates.length > 0) result.push(current);
    }
    return result;
}

export function createHatchImageId(color: string): string {
    return `spc-hatch-${color.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'default'}`;
}

interface ProcessedOutlookFeature extends GeoJSON.Feature {
    geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

/** De-overlap + attach MapLibre paint properties to outlook features. */
export function processOutlookFeatures(
    features: GeoJSON.Feature[],
    isCategorical: boolean,
    dayLabel: string,
    typeLabel: string,
    /** Day 4-8 areas take their own two colours; days 1-2 hazards the probability scale. */
    dayFourToEight = false,
): { features: ProcessedOutlookFeature[]; items: Array<{ feature: ProcessedOutlookFeature; label: string; priority: number; index: number }> } {
    const nonOverlapping = cutOverlappingPolygons(features);
    const out: ProcessedOutlookFeature[] = [];
    const items: Array<{ feature: ProcessedOutlookFeature; label: string; priority: number; index: number }> = [];
    nonOverlapping.forEach((feature, index) => {
        if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') return;
        const processed = feature as ProcessedOutlookFeature;
        const rawLabel = feature.properties?.LABEL2 ?? feature.properties?.LABEL;
        const label = isCategorical ? formatSPCDisplayLabel(rawLabel, true) : formatSPCProbabilityLabel(rawLabel, feature.properties?.DN);
        const color = resolveSpcFeatureColor(feature.properties, isCategorical, dayFourToEight ? SPC_D48_COLORS : SPC_PROB_COLORS);
        const cigNumber = getConditionalIntensityGroupNumber(typeof rawLabel === 'string' || typeof rawLabel === 'number' ? rawLabel : feature.properties?.LABEL);
        const tooltipText = isCategorical ? `${dayLabel}: ${formatSPCDisplayLabel(rawLabel, true)}` : `${dayLabel} ${typeLabel}: ${formatSPCDisplayLabel(label, false)}`;
        processed.properties = {
            ...(feature.properties ?? {}),
            _color: color,
            _cig: cigNumber ? 1 : 0,
            _label: cigNumber ? `CIG${cigNumber}` : tooltipText,
            _hatch: createHatchImageId(color),
        };
        out.push(processed);
        items.push({ feature: processed, label, priority: getThreatOrder(feature), index });
    });
    return { features: out, items };
}
