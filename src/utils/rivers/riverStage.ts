/**
 * River flood stages in plain words and numbers, shared by the map layer and the dashboard. Pure: callers pass
 * the time and the clock. The categories and their thresholds are the National Weather Service's own.
 */
import type { SeriesPoint } from '../helpers/series.ts';

/** Lowest to highest. `none` is below the NWS action stage. */
export const RIVER_CATEGORIES = ['none', 'action', 'minor', 'moderate', 'major'] as const;
export type RiverCategory = (typeof RIVER_CATEGORIES)[number];

export const RIVER_CATEGORY_LABELS: Readonly<Record<RiverCategory, string>> = {
    none: 'No flooding',
    action: 'Near flood stage',
    minor: 'Minor flooding',
    moderate: 'Moderate flooding',
    major: 'Major flooding',
};

/** How full a gauge's tube is drawn for each category, 0..1. Flood stage is the tick between action and minor. */
export const RIVER_TUBE_LEVELS: Readonly<Record<RiverCategory, number>> = { none: 0.18, action: 0.42, minor: 0.62, moderate: 0.8, major: 1 };
export const RIVER_TUBE_FLOOD = 0.5;

export interface RiverReading {
    value: number;
    category: RiverCategory;
    /** Epoch milliseconds. */
    t: number;
}

export interface RiverGauge {
    /** The NWS gauge id ("BKWN4"). */
    lid: string;
    /** The water it stands in ("Millstone River"). */
    river: string;
    /** Where on it ("Blackwells Mills"); empty when NWS names none. */
    place: string;
    state: string;
    lat: number;
    lon: number;
    /** `ft`, or `kcfs` at the few gauges NWS forecasts by flow. */
    units: string;
    /** The newest reading, or null when the gauge has none that is current. */
    observed: RiverReading | null;
    /** The highest point of the official forecast when it reaches action stage or more; null otherwise. */
    peak: RiverReading | null;
}

/** The value each category starts at; a gauge may define only some. */
export type RiverThresholds = Partial<Record<Exclude<RiverCategory, 'none'>, number>>;

export interface RiverImpact {
    value: number;
    text: string;
}

export interface RiverDetail {
    units: string;
    thresholds: RiverThresholds;
    /** What floods at each level, highest first. */
    impacts: RiverImpact[];
    observed: SeriesPoint[];
    /** Empty at a gauge with no official forecast. */
    forecast: SeriesPoint[];
    issuedAt: number | null;
    /** The River Forecast Center that issues the forecast. */
    center: string;
}

export const riverRank = (category: RiverCategory): number => RIVER_CATEGORIES.indexOf(category);

const higher = (a: RiverCategory, b: RiverCategory): RiverCategory => (riverRank(a) >= riverRank(b) ? a : b);

/** The worse of what a gauge reads and what it is forecast to reach. */
export const worstCategory = (gauge: RiverGauge): RiverCategory => higher(gauge.observed?.category ?? 'none', gauge.peak?.category ?? 'none');

export function categoryAt(value: number, thresholds: RiverThresholds): RiverCategory {
    let category: RiverCategory = 'none';
    for (const name of ['action', 'minor', 'moderate', 'major'] as const) {
        const start = thresholds[name];
        if (start !== undefined && value >= start) category = name;
    }
    return category;
}

/** Tenths are what NWS forecasts; flows under 1 kcfs need more. */
export const formatStage = (value: number, units: string): string =>
    `${value.toLocaleString('en-US', { maximumFractionDigits: units === 'kcfs' && value < 1 ? 3 : 1 })} ${units}`;

/** "Millstone River at Blackwells Mills". NWS adds a tidal datum to some names; the units carry no datum here. */
export function gaugeName({ river, place }: Pick<RiverGauge, 'river' | 'place'>): string {
    return place ? `${river} at ${place}` : river;
}

/** The headline: what matters first, now or ahead. */
export function riverHeadline(now: RiverCategory, peak: RiverCategory): string {
    if (riverRank(peak) > riverRank(now)) {
        const ahead = peak === 'action' ? 'Nearing flood stage' : `${RIVER_CATEGORY_LABELS[peak]} forecast`;
        return now === 'none' || now === 'action' ? ahead : `${RIVER_CATEGORY_LABELS[now]} now, ${peak} forecast`;
    }
    return now === 'none' ? RIVER_CATEGORY_LABELS.none : `${RIVER_CATEGORY_LABELS[now]} now`;
}

/** The highest forecast point from `after` on, and whether it is the last one (the river may still be rising). */
export function forecastPeak(forecast: readonly SeriesPoint[], after: number): { point: SeriesPoint; atEnd: boolean } | null {
    const ahead = forecast.filter((point) => point.t >= after);
    if (ahead.length === 0) return null;
    const point = ahead.reduce((best, next) => (next.v > best.v ? next : best));
    return { point, atEnd: ahead.length > 1 && point === ahead[ahead.length - 1] };
}

/** When the line first gets from one side of `level` to the other, between two points as a straight line. */
function crossing(points: readonly SeriesPoint[], level: number, direction: 'up' | 'down'): number | null {
    for (let i = 1; i < points.length; i += 1) {
        const from = points[i - 1];
        const to = points[i];
        const crossed = direction === 'up' ? from.v < level && to.v >= level : from.v >= level && to.v < level;
        if (crossed) return from.t + ((level - from.v) / (to.v - from.v)) * (to.t - from.t);
    }
    return null;
}

/** The level at `t` on the observed and forecast lines, or null outside them. */
export function stageAt(detail: Pick<RiverDetail, 'observed' | 'forecast'>, t: number): number | null {
    for (const points of [detail.observed, detail.forecast]) {
        for (let i = 1; i < points.length; i += 1) {
            const from = points[i - 1];
            const to = points[i];
            if (t < from.t || t > to.t) continue;
            return to.t === from.t ? to.v : from.v + ((t - from.t) / (to.t - from.t)) * (to.v - from.v);
        }
    }
    return null;
}

/** Differences smaller than this (feet, or thousand cubic feet a second) are not worth a sentence. */
const LEVEL = 0.05;
const HOUR_MS = 60 * 60 * 1000;

const sayHour = (t: number): number => Math.round(t / HOUR_MS) * HOUR_MS;

/**
 * What the official forecast says, in one or two sentences: when the river passes flood stage, how high it gets
 * and when, or when it drops back. `when` writes a time in the page's own clock.
 */
export function riverOutlook(detail: RiverDetail, now: number, when: (t: number) => string): string {
    const { forecast, observed, thresholds, units } = detail;
    const latest = observed[observed.length - 1] ?? null;
    const peak = forecastPeak(forecast, now);
    if (!peak) return forecast.length > 0 ? 'The official forecast has run out. A new one is not posted yet.' : 'NWS does not post a forecast for this gauge.';

    const ahead = [...(latest ? [latest] : []), ...forecast.filter((point) => point.t > (latest?.t ?? now))];
    const flood = thresholds.minor;
    const top = formatStage(peak.point.v, units);
    const at = when(peak.point.t);
    const rising = latest === null || peak.point.v > latest.v + LEVEL;

    if (flood === undefined) {
        if (!rising) return 'Steady or falling through the forecast.';
        return peak.atEnd ? `Reaches ${top} ${at} and is still rising when the forecast ends.` : `Crests near ${top} ${at}.`;
    }

    const inFlood = latest !== null && latest.v >= flood;
    const drops = crossing(ahead, flood, 'down');
    const recovery = drops === null ? 'Stays above flood stage through the forecast.' : `Falls below flood stage about ${when(sayHour(drops))}.`;
    const margin = Math.abs(peak.point.v - flood);
    const against = margin < LEVEL ? 'right at flood stage' : `${formatStage(margin, units)} ${peak.point.v > flood ? 'above' : 'below'} flood stage`;
    const crest = peak.atEnd
        ? `Reaches ${top} ${at}, ${against}, and is still rising when the forecast ends.`
        : `Crests near ${top} ${at}, ${against}.`;

    if (inFlood) return rising ? `${crest} ${recovery}` : recovery;
    if (!rising) return `Steady or falling, ${against}.`;
    const reaches = peak.point.v >= flood ? crossing(ahead, flood, 'up') : null;
    return reaches === null ? crest : `Passes flood stage about ${when(sayHour(reaches))}. ${crest}`;
}

/** The highest impact NWS lists at or under `value`: what is flooded when the water gets there. */
export const impactAt = (impacts: readonly RiverImpact[], value: number): RiverImpact | null =>
    impacts.filter((impact) => impact.value <= value).sort((a, b) => b.value - a.value)[0] ?? null;
