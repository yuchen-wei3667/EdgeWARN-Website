/**
 * USGS stream gauges, read from the Water Data OGC API in the browser (`Access-Control-Allow-
 * Origin: *`, so no proxy). The `latest-continuous` collection returns one newest reading per site
 * for a bbox, which is what a map layer needs.
 *
 * The older `waterservices.usgs.gov/nwis/iv/` endpoint cannot serve a map view: it answers 400 for any
 * bbox wider than about 1.1° at low latitudes ("Bounding Box too large"), so a CONUS view returns no
 * gauges at all.
 */

const LATEST_URL = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items';
/** Every reading a site sent, used for a gauge's history. */
const CONTINUOUS_URL = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items';

/** Discharge, cubic feet per second. */
const DISCHARGE_PARAM = '00060';

/** The endpoint rejects limits above this; the whole country is about 13.6k sites. */
const MAX_FEATURES = 20_000;

/**
 * A gauge whose newest reading is older than this is not drawn at all. The request asks the service
 * for the same window (`time=P1D`), which drops about a third of the sites before they are sent.
 */
const MAX_GAUGE_AGE_MS = 24 * 60 * 60 * 1000;
const LATEST_WINDOW = 'P1D';

/** How far back a gauge's history reaches. */
const HISTORY_WINDOW = 'P7D';
/** A week of 5-minute readings is about 2k; this keeps the history on one page. */
const MAX_HISTORY_READINGS = 10_000;

interface NwisBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

export interface NwisGauge {
    /** USGS site number, without the `USGS-` prefix. */
    site: string;
    lat: number;
    lon: number;
    /** Discharge in cubic feet per second. */
    dischargeCfs: number;
    /** ISO instant of the reading, or null when the service sent no usable time. */
    observedAt: string | null;
}

interface ContinuousFeature {
    properties?: {
        monitoring_location_id?: string;
        value?: string | number | null;
        time?: string;
        parameter_code?: string;
    };
    geometry?: { coordinates?: number[] };
}

const finite = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

/** ISO instant from the service's `time`, or null when it is missing or unparseable. */
function instant(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/**
 * GeoJSON features to one gauge per site. Features without coordinates, a site id or a usable
 * discharge are dropped, and a site listed twice keeps its newest reading.
 */
export function parseLatestContinuous(json: unknown): NwisGauge[] {
    const features = (json as { features?: ContinuousFeature[] } | null)?.features;
    if (!Array.isArray(features)) return [];

    const bySite = new Map<string, NwisGauge>();
    for (const feature of features) {
        const rawId = feature.properties?.monitoring_location_id;
        const coordinates = feature.geometry?.coordinates;
        const lat = finite(coordinates?.[1]);
        const lon = finite(coordinates?.[0]);
        const discharge = finite(feature.properties?.value);
        if (!rawId || lat === null || lon === null || discharge === null || discharge < 0) continue;

        const site = rawId.replace(/^USGS-/, '');
        const gauge: NwisGauge = {
            site,
            lat,
            lon,
            dischargeCfs: discharge,
            observedAt: instant(feature.properties?.time),
        };
        const previous = bySite.get(site);
        if (!previous || (gauge.observedAt ?? '') >= (previous.observedAt ?? '')) bySite.set(site, gauge);
    }
    return [...bySite.values()];
}

/** Four decimals is ~11 m, well inside what a gauge dot can show. */
const round = (value: number): string => value.toFixed(4);

export function latestContinuousUrl(bounds: NwisBounds): string {
    const params = new URLSearchParams({
        f: 'json',
        parameter_code: DISCHARGE_PARAM,
        bbox: `${round(bounds.west)},${round(bounds.south)},${round(bounds.east)},${round(bounds.north)}`,
        time: LATEST_WINDOW,
        limit: String(MAX_FEATURES),
    });
    return `${LATEST_URL}?${params.toString()}`;
}

/**
 * Gauges whose newest reading is at most `MAX_GAUGE_AGE_MS` old at `now`. A reading with no usable time
 * has no known age, so it goes too.
 */
export function freshGauges(gauges: readonly NwisGauge[], now: number): NwisGauge[] {
    return gauges.filter((gauge) => {
        const observed = gauge.observedAt ? Date.parse(gauge.observedAt) : Number.NaN;
        return Number.isFinite(observed) && now - observed <= MAX_GAUGE_AGE_MS;
    });
}

/** Gauges reporting discharge inside `bounds` within the last day, newest reading per site. */
export async function fetchNwisGauges(bounds: NwisBounds, signal?: AbortSignal): Promise<NwisGauge[]> {
    const response = await fetch(latestContinuousUrl(bounds), { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`USGS water data ${response.status}`);
    return freshGauges(parseLatestContinuous(await response.json()), Date.now());
}

/** One discharge reading in a gauge's history. */
export interface FlowReading {
    /** Epoch milliseconds. */
    t: number;
    cfs: number;
}

export function gaugeHistoryUrl(site: string): string {
    const params = new URLSearchParams({
        f: 'json',
        monitoring_location_id: `USGS-${site}`,
        parameter_code: DISCHARGE_PARAM,
        time: HISTORY_WINDOW,
        properties: 'time,value',
        skipGeometry: 'true',
        limit: String(MAX_HISTORY_READINGS),
    });
    return `${CONTINUOUS_URL}?${params.toString()}`;
}

/** Readings oldest first, one per instant; unusable times and missing or negative values are dropped. */
export function parseGaugeHistory(json: unknown): FlowReading[] {
    const features = (json as { features?: ContinuousFeature[] } | null)?.features;
    if (!Array.isArray(features)) return [];

    const byTime = new Map<number, number>();
    for (const feature of features) {
        const t = typeof feature.properties?.time === 'string' ? Date.parse(feature.properties.time) : Number.NaN;
        const cfs = finite(feature.properties?.value);
        if (!Number.isFinite(t) || cfs === null || cfs < 0) continue;
        byTime.set(t, cfs);
    }
    return [...byTime].map(([t, cfs]) => ({ t, cfs })).sort((a, b) => a.t - b.t);
}

/** The gauge's discharge over the last `HISTORY_WINDOW`; empty when USGS holds none. */
export async function fetchGaugeHistory(site: string, signal?: AbortSignal): Promise<FlowReading[]> {
    const response = await fetch(gaugeHistoryUrl(site), { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`USGS water data ${response.status}`);
    return parseGaugeHistory(await response.json());
}
