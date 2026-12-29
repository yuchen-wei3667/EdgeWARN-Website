/**
 * The river chart's geometry (a hydrograph): the observed line, the official forecast after it, and the flood
 * categories as bands behind both. Drawn by the map popup and the dashboard card, each in its own markup.
 */
import { placeInSeries, seriesPaths, type SeriesPoint, type SeriesScale } from '../helpers/series.ts';
import type { RiverCategory, RiverDetail } from './riverStage.ts';

const HOUR_MS = 60 * 60 * 1000;
/** Observed history beside a forecast, and on its own at a gauge without one. */
const PAST_WITH_FORECAST_MS = 48 * HOUR_MS;
const PAST_ALONE_MS = 5 * 24 * HOUR_MS;
/** Forecast points already passed that still show, so the two lines meet. */
const FORECAST_OVERLAP_MS = 6 * HOUR_MS;
const OBSERVED_GAP_MS = 3 * HOUR_MS;
/** Official forecasts step 6 hours, and some long ones 12 or 24. */
const FORECAST_GAP_MS = 24 * HOUR_MS;
/** Room over the highest thing drawn and under the lowest, as a part of the range. */
const HEADROOM = 0.12;
const FOOTROOM = 0.06;
/** The least range a chart spans, so a still river does not look like a wild one. */
const MIN_RANGE = 1;
/** Labels nearer than this, as a part of the plot's height, would touch. */
const LABEL_GAP = 0.16;

export interface HydrographBand {
    category: Exclude<RiverCategory, 'none'>;
    /** The value the category starts at. */
    start: number;
    /** 0..1 from the top of the plot. */
    top: number;
    bottom: number;
    labelled: boolean;
}

export interface Hydrograph {
    scale: SeriesScale;
    /** Observed then forecast, oldest first: what the pointer reads. */
    points: SeriesPoint[];
    /** The points of `points` from this time on are forecast. */
    forecastFrom: number;
    observed: { line: string; area: string };
    forecast: { line: string; area: string };
    bands: HydrographBand[];
    /** Where now falls, 0..1 from the left. */
    nowX: number;
}

/** Null when there are too few readings to draw. */
export function buildHydrograph(detail: Pick<RiverDetail, 'observed' | 'forecast' | 'thresholds'>, now: number): Hydrograph | null {
    const { thresholds } = detail;
    const newest = detail.observed[detail.observed.length - 1]?.t ?? now;
    const forecast = detail.forecast.filter((point) => point.t >= newest - FORECAST_OVERLAP_MS);
    const past = forecast.length > 0 ? PAST_WITH_FORECAST_MS : PAST_ALONE_MS;
    const observed = detail.observed.filter((point) => point.t >= now - past);
    const ahead = forecast.filter((point) => point.t > newest);
    const points = [...observed, ...ahead];
    if (points.length < 2) return null;

    const values = [...observed, ...forecast].map((point) => point.v);
    const flood = thresholds.minor ?? thresholds.action;
    const low = Math.min(...values);
    const high = Math.max(...values, ...(flood === undefined ? [] : [flood]));
    const range = Math.max(MIN_RANGE, high - low);
    const scale: SeriesScale = {
        t0: Math.min(points[0].t, forecast[0]?.t ?? points[0].t),
        t1: Math.max(now, points[points.length - 1].t),
        lo: low - range * FOOTROOM,
        hi: Math.max(high, low + range) + range * HEADROOM,
    };
    const yOf = (value: number): number => placeInSeries(scale, { t: scale.t0, v: value })[1];

    const starts = (['action', 'minor', 'moderate', 'major'] as const)
        .flatMap((category) => (thresholds[category] === undefined ? [] : [{ category, start: thresholds[category] }]))
        .filter(({ start }) => start < scale.hi);
    const bands: HydrographBand[] = starts.flatMap((band, i) => {
        const bottom = Math.min(1, yOf(band.start));
        const top = i === starts.length - 1 ? 0 : Math.min(1, yOf(starts[i + 1].start));
        return bottom > top ? [{ ...band, top, bottom, labelled: false }] : [];
    });
    // On a crowded chart flood stage keeps its label first, then the worst category.
    const placed: number[] = [];
    for (const category of ['minor', 'major', 'moderate', 'action'] as const) {
        const band = bands.find((item) => item.category === category);
        if (!band || band.start <= scale.lo || placed.some((y) => Math.abs(y - band.bottom) < LABEL_GAP)) continue;
        band.labelled = true;
        placed.push(band.bottom);
    }

    return {
        scale,
        points,
        forecastFrom: newest,
        observed: seriesPaths(observed, scale, OBSERVED_GAP_MS),
        forecast: seriesPaths(forecast, scale, FORECAST_GAP_MS),
        bands,
        nowX: placeInSeries(scale, { t: now, v: scale.lo })[0],
    };
}
