import { areaHistogram, summarizeArea, type AreaBox, type AreaPolygon, type AreaSamples, type AreaStats, type Histogram, type StatsArea } from '@edgewarn/web-utils/models';

/** Percentiles the panel lists. */
export const AREA_PERCENTILES = [10, 25, 50, 75, 90] as const;
/** Bars of the histogram. */
export const AREA_HISTOGRAM_BINS = 20;
/** Corners an outline needs before it can close. */
export const MIN_CORNERS = 3;
/** Decimals of a degree an area is keyed by: about 10 m. */
const KEY_DECIMALS = 4;
const MAX_LAT = 90;

/** An outline being drawn, or a closed one: corners as [lng, lat]. */
export interface AreaDraft { corners: [number, number][]; closed: boolean }

export const EMPTY_DRAFT: AreaDraft = { corners: [], closed: false };

/** One more corner of an open outline. */
export function addCorner(draft: AreaDraft, corner: [number, number]): AreaDraft {
    return draft.closed ? draft : { corners: [...draft.corners, corner], closed: false };
}

/** The open outline without its last corner. */
export function removeCorner(draft: AreaDraft): AreaDraft {
    return draft.closed ? draft : { corners: draft.corners.slice(0, -1), closed: false };
}

/** The outline closed, or null while it has too few corners. */
export function closeDraft(draft: AreaDraft): AreaDraft | null {
    return draft.corners.length >= MIN_CORNERS ? { corners: draft.corners, closed: true } : null;
}

/** A closed outline as the polygon the statistics read: one ring, first corner repeated at the end. */
export function draftPolygon(draft: AreaDraft): AreaPolygon | null {
    if (!draft.closed || draft.corners.length < MIN_CORNERS) return null;
    return { type: 'Polygon', coordinates: [[...draft.corners, draft.corners[0]]] };
}

/** The visible map as a box: longitudes in [-180, 180] (west above east across the antimeridian), the whole world when it shows more. */
export function viewBox(bounds: { west: number; south: number; east: number; north: number }): AreaBox {
    const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;
    const whole = bounds.east - bounds.west >= 360;
    return {
        west: whole ? -180 : wrap(bounds.west),
        east: whole ? 180 : wrap(bounds.east) === -180 ? 180 : wrap(bounds.east),
        south: Math.max(-MAX_LAT, bounds.south),
        north: Math.min(MAX_LAT, bounds.north),
    };
}

/** Names an area for the pipeline's dedupe. */
export function areaKey(area: StatsArea): string {
    const r = (v: number) => v.toFixed(KEY_DECIMALS);
    if ('type' in area) {
        const rings = area.type === 'Polygon' ? [area.coordinates] : area.coordinates;
        return rings.map((poly) => poly.map((ring) => ring.map(([lon, lat]) => `${r(lon)} ${r(lat)}`).join(',')).join(';')).join('|');
    }
    return `box ${r(area.west)} ${r(area.south)} ${r(area.east)} ${r(area.north)}`;
}

/** The outline on the map: the area (closed), the edges drawn so far with one to the pointer (open), and the corners. */
export function draftFeatures(draft: AreaDraft, pointer: [number, number] | null): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = [];
    const polygon = draftPolygon(draft);
    if (polygon) features.push({ type: 'Feature', geometry: polygon, properties: { part: 'area' } });
    else if (draft.corners.length) {
        const path = pointer ? [...draft.corners, pointer] : draft.corners;
        if (path.length > 1) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: path }, properties: { part: 'draft' } });
    }
    draft.corners.forEach((corner, index) => features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: corner }, properties: { part: 'corner', first: index === 0 } }));
    return { type: 'FeatureCollection', features };
}

/** A box as a closed polygon, to draw it like a drawn area. */
export function boxDraft(box: AreaBox): AreaDraft {
    const east = box.east < box.west ? box.east + 360 : box.east;
    return { corners: [[box.west, box.south], [east, box.south], [east, box.north], [box.west, box.north]], closed: true };
}

export interface AreaSummary {
    stats: AreaStats;
    histogram: Histogram | null;
    /** Share of the area at or above the threshold, 0 to 1; null without a threshold. */
    coverage: number | null;
}

/**
 * Statistics in display units: samples come from the worker in stored units, and every display transform is affine
 * (an offset, a scale, a unit change), so converting the values first leaves the area weights as they are.
 */
export function summarizeSamples(samples: AreaSamples, toDisplay: (stored: number) => number, threshold: number | null): AreaSummary {
    const values = new Float64Array(samples.values.length);
    for (let k = 0; k < values.length; k++) values[k] = toDisplay(samples.values[k]);
    const shown: AreaSamples = { ...samples, values };
    const hasThreshold = threshold !== null && Number.isFinite(threshold);
    const stats = summarizeArea(shown, { percentiles: AREA_PERCENTILES, thresholds: hasThreshold ? [threshold] : [] });
    const histogram = stats.count > 0 ? areaHistogram(shown, { bins: AREA_HISTOGRAM_BINS }) : null;
    return { stats, histogram, coverage: hasThreshold ? stats.fractionAtOrAbove[threshold] ?? 0 : null };
}

/** A statistic as the panel prints it: fewer decimals for bigger numbers. */
export function formatStat(value: number | null): string {
    if (value === null || !Number.isFinite(value)) return '–';
    const size = Math.abs(value);
    const decimals = size >= 100 ? 0 : size >= 10 ? 1 : size >= 1 ? 2 : size === 0 ? 0 : 3;
    return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
