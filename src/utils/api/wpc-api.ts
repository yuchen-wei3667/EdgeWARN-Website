/**
 * The WPC coded surface analysis, kept with the site's six-hour cache. The rest of the WPC client is
 * `@edgewarn/web-utils/net`.
 */
import { ExpiringMap } from '../helpers/expiringMap.ts';
import { fetchWithTimeout, parseCodsus } from '@edgewarn/web-utils/net';
import { timestampToMs } from '@edgewarn/web-utils/time';

const NWS_COD_PRODUCTS = 'https://api.weather.gov/products';
// The 0.1-degree form of the coded surface analysis (ASUS01 is the whole-degree form of the same chart).
const CODSUS_COLLECTIVE_ID = 'ASUS02';
const CODSUS_LIST_TTL_MS = 2 * 60 * 1000;

interface CodsusEntry {
    id: string;
    time: number;
}

const codsusLists = new ExpiringMap<string, { fetchedAt: number; entries: Promise<CodsusEntry[]> }>();
const codsusCharts = new ExpiringMap<string, Promise<GeoJSON.FeatureCollection>>();

async function fetchNwsJson<T>(url: string): Promise<T> {
    const response = await fetchWithTimeout(url, { headers: { Accept: 'application/ld+json, application/json' } });
    if (!response.ok) throw new Error(`NWS products error: ${response.status} ${response.statusText}`);
    return await response.json() as T;
}

function listCodsus(): Promise<CodsusEntry[]> {
    const codsusList = codsusLists.get('latest');
    if (codsusList && Date.now() - codsusList.fetchedAt < CODSUS_LIST_TTL_MS) return codsusList.entries;
    const entries = fetchNwsJson<{ '@graph'?: Array<{ id: string; wmoCollectiveId: string; issuanceTime: string }> }>(`${NWS_COD_PRODUCTS}/types/COD`)
        .then((list) => (list['@graph'] ?? [])
            .filter((product) => product.wmoCollectiveId === CODSUS_COLLECTIVE_ID)
            .map((product) => ({ id: product.id, time: Date.parse(product.issuanceTime) }))
            .filter((entry) => Number.isFinite(entry.time)));
    const record = { fetchedAt: Date.now(), entries };
    codsusLists.set('latest', record);
    entries.catch(() => { if (codsusLists.get('latest') === record) codsusLists.delete('latest'); });
    return entries;
}

function loadCodsusChart(id: string): Promise<GeoJSON.FeatureCollection> {
    const cached = codsusCharts.get(id);
    if (cached) return cached;
    const chart = fetchNwsJson<{ productText?: string }>(`${NWS_COD_PRODUCTS}/${encodeURIComponent(id)}`)
        .then((product) => parseCodsus(product.productText ?? '', true));
    codsusCharts.set(id, chart);
    chart.catch(() => { codsusCharts.delete(id); });
    return chart;
}

/**
 * Fetch the WPC coded surface analysis (fronts, troughs, highs and lows with pressures) straight from NOAA.
 * Source: the NWS product API's `COD` list (CODSUS bulletins, issued about every 3 hours, a week of history).
 * The bulletin closest to `requestedTimestamp` (`YYYYMMDD-HHMMSS`, UTC) is used, or the newest without one.
 * The coded product has no isobars.
 */
export async function fetchWpcSurfaceAnalysis(requestedTimestamp?: string): Promise<GeoJSON.FeatureCollection> {
    try {
        const entries = await listCodsus();
        const target = (requestedTimestamp ? timestampToMs(requestedTimestamp) : null) ?? Date.now();
        const selected = entries.reduce<CodsusEntry | null>((best, entry) => !best || Math.abs(entry.time - target) < Math.abs(best.time - target) ? entry : best, null);
        if (!selected) return { type: 'FeatureCollection', features: [] };
        const chart = await loadCodsusChart(selected.id);
        const issued = new Date(selected.time).toISOString();
        return { ...chart, features: chart.features.map((feature) => ({ ...feature, properties: { ...feature.properties, issued } })) };
    } catch (error) {
        console.error("Failed to fetch WPC Surface Analysis:", error);
        return { type: "FeatureCollection", features: [] };
    }
}
