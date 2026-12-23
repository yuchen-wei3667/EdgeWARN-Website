/**
 * Official river stages and forecasts from NOAA's National Water Prediction Service, read in the browser (both
 * hosts send CORS headers, so there is no proxy).
 *
 * - The map service has every gauge in the country as one light table: a layer of newest readings and a layer
 *   per forecast day. The NWPS API's own list of gauges times out for a country-wide request, so it is not used.
 * - The NWPS API has one gauge in full: its flood stages, what floods at each level, and both time series.
 */
import type { SeriesPoint } from '@/utils/helpers/series';
import type { RiverCategory, RiverDetail, RiverGauge, RiverImpact, RiverReading, RiverThresholds } from '@/utils/rivers/riverStage';

const FEED_URL = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer';
const GAUGE_URL = 'https://api.water.noaa.gov/nwps/v1/gauges';

/** The map service's layers: newest readings, the highest level within N days (layer N), and of the whole forecast. */
const OBSERVED_LAYER = 0;
const WHOLE_FORECAST_LAYER = 15;

/** Over the service's own page size limit nothing more is sent; the country has about 7,300 current gauges. */
const MAX_FEATURES = 10_000;

/** The feed's words for a level. Gauges with no flood stages, or no current reading, are left out. */
const CATEGORY_OF: Readonly<Record<string, RiverCategory>> = {
    low_threshold: 'none', no_flooding: 'none', action: 'action', minor: 'minor', moderate: 'moderate', major: 'major',
};
const statusIn = (statuses: readonly string[]): string => `status IN (${statuses.map((status) => `'${status}'`).join(',')})`;
const CURRENT = statusIn(Object.keys(CATEGORY_OF));
const ELEVATED = statusIn(['action', 'minor', 'moderate', 'major']);

const PLACE_FIELDS = 'gaugelid,status,latitude,longitude,waterbody,location,state,units';

export interface RiverArea {
    west: number;
    south: number;
    east: number;
    north: number;
}

type Attributes = Record<string, string | number | null | undefined>;

/** NOAA writes "no value" as -999 or -9999. */
function measured(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > -999 ? parsed : null;
}

/** "2026-12-25 06:00:00" in the feed is UTC without saying so. */
function feedTime(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const parsed = Date.parse(`${value.trim().replace(' ', 'T')}Z`);
    return Number.isFinite(parsed) ? parsed : null;
}

const word = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Tide gauges name their datum in the place: "Annapolis (IN MLLW)". */
const placeName = (value: unknown): string => word(value).replace(/\s*\(in [a-z0-9 ]+\)$/i, '');

function reading(row: Attributes, valueKey: string, timeKey: string): RiverReading | null {
    const value = measured(row[valueKey]);
    const t = feedTime(row[timeKey]);
    const category = CATEGORY_OF[word(row.status)];
    return value === null || t === null || category === undefined ? null : { value, category, t };
}

function gaugeOf(row: Attributes, readings: Pick<RiverGauge, 'observed' | 'peak'>): RiverGauge | null {
    const lid = word(row.gaugelid);
    const lat = measured(row.latitude);
    const lon = measured(row.longitude);
    const river = word(row.waterbody);
    if (!lid || lat === null || lon === null) return null;
    return { lid, lat, lon, river: river || lid, place: placeName(row.location), state: word(row.state), units: word(row.units) || 'ft', ...readings };
}

const rowsOf = (json: unknown): Attributes[] => {
    const body = json as { features?: Array<{ attributes?: Attributes }>; error?: { message?: string } } | null;
    // The service answers a failed query with 200 and an `error`.
    if (body?.error) throw new Error(`NOAA river feed: ${body.error.message ?? 'query failed'}`);
    return (body?.features ?? []).flatMap((feature) => (feature.attributes ? [feature.attributes] : []));
};

/** The two layers joined by gauge. A gauge forecast to flood shows even while its reading is out of date. */
export function joinRiverGauges(observed: unknown, forecast: unknown): RiverGauge[] {
    const gauges = new Map<string, RiverGauge>();
    for (const row of rowsOf(observed)) {
        const gauge = gaugeOf(row, { observed: reading(row, 'observed', 'obstime'), peak: null });
        if (gauge?.observed) gauges.set(gauge.lid, gauge);
    }
    for (const row of rowsOf(forecast)) {
        const peak = reading(row, 'forecast', 'fcsttime');
        if (!peak) continue;
        const known = gauges.get(word(row.gaugelid));
        const gauge = known ? { ...known, peak } : gaugeOf(row, { observed: null, peak });
        if (gauge) gauges.set(gauge.lid, gauge);
    }
    return [...gauges.values()];
}

function feedUrl(layer: number, where: string, fields: string, area?: RiverArea): string {
    const params = new URLSearchParams({
        where, outFields: fields, returnGeometry: 'false', resultRecordCount: String(MAX_FEATURES), f: 'json',
    });
    if (area) {
        params.set('geometry', [area.west, area.south, area.east, area.north].map((value) => value.toFixed(4)).join(','));
        params.set('geometryType', 'esriGeometryEnvelope');
        params.set('inSR', '4326');
        params.set('spatialRel', 'esriSpatialRelIntersects');
    }
    return `${FEED_URL}/${layer}/query?${params.toString()}`;
}

async function readJson(url: string, signal?: AbortSignal): Promise<unknown> {
    const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`NOAA rivers ${response.status}`);
    return response.json();
}

/** Every gauge with a current reading or a flood forecast, in the country or inside `area`. */
export async function fetchRiverGauges(signal?: AbortSignal, area?: RiverArea): Promise<RiverGauge[]> {
    const [observed, forecast] = await Promise.all([
        readJson(feedUrl(OBSERVED_LAYER, CURRENT, `${PLACE_FIELDS},observed,obstime`, area), signal),
        readJson(feedUrl(WHOLE_FORECAST_LAYER, ELEVATED, `${PLACE_FIELDS},forecast,fcsttime`, area), signal),
    ]);
    return joinRiverGauges(observed, forecast);
}

/** The highest level each gauge reaches within `day` days, for the gauges that reach action stage by then. */
export type RiverHorizon = ReadonlyMap<string, RiverReading>;

export function parseRiverHorizon(json: unknown): RiverHorizon {
    return new Map(rowsOf(json).flatMap((row): Array<[string, RiverReading]> => {
        const peak = reading(row, 'forecast', 'fcsttime');
        const lid = word(row.gaugelid);
        return peak && lid ? [[lid, peak]] : [];
    }));
}

export async function fetchRiverHorizon(day: number, signal?: AbortSignal): Promise<RiverHorizon> {
    return parseRiverHorizon(await readJson(feedUrl(day, ELEVATED, 'gaugelid,status,forecast,fcsttime'), signal));
}

interface GaugeJson {
    rfc?: { name?: string };
    flood?: {
        categories?: Partial<Record<keyof RiverThresholds, { stage?: number; flow?: number }>>;
        impacts?: Array<{ stage?: number; statement?: string }>;
    };
}

interface SeriesJson {
    primaryUnits?: string;
    issuedTime?: string;
    data?: Array<{ validTime?: string; primary?: number }>;
}

function pointsOf(series: SeriesJson | undefined): SeriesPoint[] {
    const byTime = new Map<number, number>();
    for (const row of series?.data ?? []) {
        const t = Date.parse(row.validTime ?? '');
        const v = measured(row.primary);
        if (Number.isFinite(t) && v !== null) byTime.set(t, v);
    }
    return [...byTime].map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t);
}

/** Flow gauges keep their thresholds and impacts in cfs beside a series in kcfs. */
const CFS_PER_KCFS = 1000;

export function parseRiverDetail(gaugeJson: unknown, seriesJson: unknown): RiverDetail {
    const gauge = (gaugeJson ?? {}) as GaugeJson;
    const series = (seriesJson ?? {}) as { observed?: SeriesJson; forecast?: SeriesJson };
    const units = word(series.observed?.primaryUnits) || word(series.forecast?.primaryUnits) || 'ft';
    const byFlow = units === 'kcfs';

    const thresholds: RiverThresholds = {};
    for (const category of ['action', 'minor', 'moderate', 'major'] as const) {
        const entry = gauge.flood?.categories?.[category];
        const start = measured(byFlow ? entry?.flow : entry?.stage);
        if (start !== null) thresholds[category] = byFlow ? start / CFS_PER_KCFS : start;
    }
    const impacts = (gauge.flood?.impacts ?? []).flatMap((impact): RiverImpact[] => {
        const value = measured(impact.stage);
        const text = word(impact.statement).replace(/\s+/g, ' ');
        return value === null || !text ? [] : [{ value: byFlow ? value / CFS_PER_KCFS : value, text }];
    }).sort((a, b) => b.value - a.value);

    const forecast = pointsOf(series.forecast);
    const issuedAt = Date.parse(series.forecast?.issuedTime ?? '');
    return {
        units,
        thresholds,
        impacts,
        observed: pointsOf(series.observed),
        forecast,
        issuedAt: forecast.length > 0 && Number.isFinite(issuedAt) ? issuedAt : null,
        center: word(gauge.rfc?.name),
    };
}

/** A gauge's month of readings runs to a megabyte, so reopening it soon after reads the copy held here. */
const DETAIL_FRESH_MS = 5 * 60 * 1000;
const details = new Map<string, { at: number; detail: Promise<RiverDetail> }>();

/** One gauge in full. Shared between callers, so it takes no abort signal: a reader that left ignores the answer. */
export function fetchRiverDetail(lid: string): Promise<RiverDetail> {
    const held = details.get(lid);
    if (held && Date.now() - held.at < DETAIL_FRESH_MS) return held.detail;
    const url = `${GAUGE_URL}/${encodeURIComponent(lid)}`;
    const detail = Promise.all([readJson(url), readJson(`${url}/stageflow`)]).then(([gauge, series]) => parseRiverDetail(gauge, series));
    details.set(lid, { at: Date.now(), detail });
    // A failure is not kept: opening the gauge again asks again.
    detail.catch(() => details.delete(lid));
    return detail;
}

/** The gauge's own NWS page. */
export const riverGaugeUrl = (lid: string): string => `https://water.noaa.gov/gauges/${encodeURIComponent(lid.toLowerCase())}`;
