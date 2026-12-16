import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';
import { gunzipSync } from 'node:zlib';
import { NextRequest, NextResponse } from 'next/server';
import { conusStationIds, latestMetarEntries, type AwcMetarRow } from '@edgewarn/web-utils/net';
import type { MetarEntry } from '@/types';

// aviationweather.gov sends no CORS headers, so the browser asks this route.
const AWC_METAR_URL = 'https://aviationweather.gov/api/data/metar';
const AWC_STATION_CACHE_URL = 'https://aviationweather.gov/data/cache/metars.cache.csv.gz';
const USER_AGENT = 'EdgeWARN-Website/1.0 (https://github.com/edgewarn)';
const FETCH_TIMEOUT_MS = 10_000;
/** AWC returns at most this many rows per request. */
const AWC_ROW_LIMIT = 400;
const IDS_PER_REQUEST = 100;
/** Kept low: AWC throttles bursts, and one hour is ~24 requests (2026-11-22: 1.8 s at 6, all 200). */
const PARALLEL_REQUESTS = 4;
const MAX_AGE_MS = 48 * 3_600_000;
const STATION_TTL_MS = 30 * 60_000;
const HOUR_CACHE_LIMIT = 48;
const PAST_HOUR_CACHE = 'public, s-maxage=21600, max-age=3600';

/** A throttled (429), briefly failing (5xx) or timed-out AWC request is tried again, up to this many attempts, after this pause. AWC fails at random (2026-12-15: 502s and stalls on single chunks). */
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_200;
/** When AWC fails, an hour fetched earlier no more than this far before the one asked for is served instead, marked. */
const FALLBACK_WINDOW_MS = 2 * 3_600_000;

const stationCache = new ExpiringMap<string, { ids: string[]; at: number }>();
const hours = new ExpiringMap<string, MetarEntry[]>();
/** One fan-out per hour: a timeline asking for the same hour from several frames shares it, which keeps AWC from throttling. */
const inflight = new Map<string, Promise<HourResult>>();

class AwcError extends Error {
    constructor(readonly status: number, readonly url: string, readonly body: string) {
        super(`AWC ${status}`);
    }
}

async function awcFetch(url: string, attempt = 1): Promise<Response> {
    const again = async (): Promise<Response> => {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        return awcFetch(url, attempt + 1);
    };
    let response: Response;
    try {
        response = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            cache: 'no-store',
        });
    } catch (error) {
        if (attempt < MAX_ATTEMPTS) return again();
        throw error;
    }
    if (response.ok) return response;
    if (attempt < MAX_ATTEMPTS && (response.status === 429 || response.status >= 500)) return again();
    throw new AwcError(response.status, url, (await response.text().catch(() => '')).slice(0, 300));
}

/** The newest cached hour at or before `at` and within the fallback window, if any. */
function lastGoodHour(at: number): { iso: string; entries: MetarEntry[] } | null {
    let best: { iso: string; entries: MetarEntry[] } | null = null;
    for (const iso of hours.keys()) {
        const ms = Date.parse(iso);
        if (ms > at || at - ms > FALLBACK_WINDOW_MS || (best && Date.parse(best.iso) >= ms)) continue;
        const entries = hours.get(iso);
        if (entries) best = { iso, entries };
    }
    return best;
}

async function stationIds(): Promise<string[]> {
    const stations = stationCache.get('all');
    if (stations && Date.now() - stations.at < STATION_TTL_MS) return stations.ids;
    const response = await awcFetch(AWC_STATION_CACHE_URL);
    const csv = gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8');
    const ids = conusStationIds(csv);
    if (ids.length === 0) throw new Error('AWC station list is empty');
    stationCache.set('all', { ids, at: Date.now() });
    return ids;
}

/** Reports for `ids` in the hour ending at `iso`; a full page is split and retried so nothing is cut off. */
async function fetchRows(ids: string[], iso: string): Promise<AwcMetarRow[]> {
    const url = `${AWC_METAR_URL}?ids=${ids.join(',')}&hours=1&date=${iso}&format=json`;
    const rows = await (await awcFetch(url)).json() as AwcMetarRow[];
    if (!Array.isArray(rows)) throw new Error('AWC returned no list');
    if (rows.length < AWC_ROW_LIMIT || ids.length === 1) return rows;
    const half = Math.ceil(ids.length / 2);
    const parts = await Promise.all([fetchRows(ids.slice(0, half), iso), fetchRows(ids.slice(half), iso)]);
    return parts.flat();
}

interface HourResult {
    entries: MetarEntry[];
    /** True when some station chunks failed after their retries: the hour is served but not remembered. */
    partial: boolean;
}

/** Every chunk is tried on its own: one that keeps failing leaves its stations out instead of failing the hour. */
async function fetchHour(iso: string): Promise<HourResult> {
    const ids = await stationIds();
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) chunks.push(ids.slice(i, i + IDS_PER_REQUEST));
    const rows: AwcMetarRow[] = [];
    const failures: unknown[] = [];
    let next = 0;
    const worker = async () => {
        while (next < chunks.length) {
            try {
                rows.push(...await fetchRows(chunks[next++], iso));
            } catch (error) {
                failures.push(error);
            }
        }
    };
    await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
    if (failures.length === chunks.length) throw failures[0];
    if (failures.length > 0) console.warn(`[metar] ${failures.length} of ${chunks.length} AWC chunks failed for ${iso}:`, failures[0]);
    return { entries: latestMetarEntries(rows, Date.parse(iso)), partial: failures.length > 0 };
}

export async function GET(request: NextRequest) {
    const iso = request.nextUrl.searchParams.get('time') ?? '';
    const at = /^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/.test(iso) ? Date.parse(iso) : NaN;
    if (!Number.isFinite(at) || at > Date.now() || Date.now() - at > MAX_AGE_MS) {
        return NextResponse.json({ error: 'time must be a whole UTC hour within the last 48 hours' }, { status: 400 });
    }
    try {
        const cached = hours.get(iso);
        let result: HourResult = { entries: cached ?? [], partial: false };
        if (!cached) {
            let pending = inflight.get(iso);
            if (!pending) {
                pending = fetchHour(iso).finally(() => inflight.delete(iso));
                inflight.set(iso, pending);
            }
            result = await pending;
            if (!result.partial) {
                hours.set(iso, result.entries);
                if (hours.size > HOUR_CACHE_LIMIT) hours.delete(hours.keys().next().value as string);
            }
        }
        return NextResponse.json(result.entries, { headers: { 'Cache-Control': result.partial ? 'no-store' : PAST_HOUR_CACHE } });
    } catch (error) {
        // Say why: status, URL and body of the AWC reply, or the network error.
        if (error instanceof AwcError) console.warn(`[metar] AWC ${error.status} for ${error.url.slice(0, 160)}: ${error.body}`);
        else console.warn('[metar] AWC request failed:', error);
        const fallback = lastGoodHour(at);
        if (fallback) {
            return NextResponse.json(fallback.entries, {
                headers: { 'Cache-Control': 'no-store', 'X-Metar-Fallback-Hour': fallback.iso },
            });
        }
        return NextResponse.json({ error: 'METAR source is unavailable' }, { status: 502 });
    }
}
