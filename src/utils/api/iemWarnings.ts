import { fetchWithTimeout, type IemWarningQuery, type StormBasedWarning } from '@edgewarn/web-utils/net';
import { STORM_REPORT_LIVE_TTL_MS, WARNING_REPLAY_BLOCK_MS } from '@/config/obsLayers';
import { ExpiringMap } from '../helpers/expiringMap.ts';

/**
 * Archived storm-based warning polygons from IEM (`/geojson/sbw.py`), read through `/api/iem/warnings`. The
 * route and the client share the query rules below, so the proxy only ever asks IEM for warnings in effect at
 * a whole hour or issued over a few whole hours.
 */
const IEM_WARNINGS_PATH = '/api/iem/warnings';

const HOUR_MS = 60 * 60 * 1000;
/** The longest range one request may cover. */
const WARNING_QUERY_MAX_SPAN_MS = 6 * HOUR_MS;
/** IEM's polygon archive begins in 2002. */
const EARLIEST_MS = Date.UTC(2002, 0, 1);
const WHOLE_HOUR = /^\d{4}-\d{2}-\d{2}T\d{2}:00Z$/;

const hourText = (ms: number): string => new Date(ms).toISOString().slice(0, 16) + 'Z';

function readHour(raw: string | null, nowMs: number): number | null {
    if (raw === null || !WHOLE_HOUR.test(raw)) return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) && hourText(ms) === raw && ms >= EARLIEST_MS && ms <= nowMs + HOUR_MS ? ms : null;
}

/** The query a proxy request asks for: `at` alone, or `start` and `end`, each a whole UTC hour; null otherwise. */
export function parseWarningQuery(params: URLSearchParams, nowMs: number): IemWarningQuery | null {
    const keys = [...new Set(params.keys())].sort().join(',');
    if (keys === 'at') {
        const at = readHour(params.get('at'), nowMs);
        return at === null ? null : { validAtMs: at };
    }
    if (keys !== 'end,start') return null;
    const startMs = readHour(params.get('start'), nowMs);
    const endMs = readHour(params.get('end'), nowMs);
    if (startMs === null || endMs === null || endMs <= startMs || endMs - startMs > WARNING_QUERY_MAX_SPAN_MS) return null;
    return { startMs, endMs };
}

/** The proxy's query string for a query; times are rounded down to the hour. */
export function warningQueryParams(query: IemWarningQuery): URLSearchParams {
    const hour = (ms: number) => hourText(Math.floor(ms / HOUR_MS) * HOUR_MS);
    return 'validAtMs' in query
        ? new URLSearchParams({ at: hour(query.validAtMs) })
        : new URLSearchParams({ start: hour(query.startMs), end: hour(query.endMs) });
}

/** The newest time a query covers; an answer about the last few hours may still change. */
export function warningQueryEndMs(query: IemWarningQuery): number {
    return 'validAtMs' in query ? query.validAtMs : query.endMs;
}

interface WarningReplayDeps {
    fetchWarnings: (query: IemWarningQuery) => Promise<StormBasedWarning[]>;
    now: () => number;
}

/**
 * Warning polygons that were in effect at some time inside a block: those in effect at its start and those
 * issued during it, once each. Blocks are cached; one that reaches the present is fetched again after a few minutes.
 */
export function createWarningReplayLoader(deps: WarningReplayDeps) {
    const blocks = new ExpiringMap<number, Promise<StormBasedWarning[]>>();

    const block = (startMs: number): Promise<StormBasedWarning[]> => {
        const cached = blocks.get(startMs);
        if (cached) return cached;
        const endMs = startMs + WARNING_REPLAY_BLOCK_MS;
        const request = Promise.all([
            deps.fetchWarnings({ validAtMs: startMs }),
            deps.fetchWarnings({ startMs, endMs }),
        ]).then(([standing, issued]) => [...new Map([...standing, ...issued].map((w) => [w.id, w])).values()]);
        blocks.set(startMs, request, endMs > deps.now() ? STORM_REPORT_LIVE_TTL_MS : undefined);
        request.catch(() => { if (blocks.get(startMs) === request) blocks.delete(startMs); });
        return request;
    };

    return {
        /** Polygons that may have been in effect at `timeMs`; the caller picks those that were. */
        load(timeMs: number): Promise<StormBasedWarning[]> {
            return block(Math.floor(timeMs / WARNING_REPLAY_BLOCK_MS) * WARNING_REPLAY_BLOCK_MS);
        },
    };
}

async function fetchProxiedWarnings(query: IemWarningQuery): Promise<StormBasedWarning[]> {
    const response = await fetchWithTimeout(`${IEM_WARNINGS_PATH}?${warningQueryParams(query)}`, { timeoutMs: 20_000 });
    if (!response.ok) throw new Error(`Warning archive ${response.status}`);
    const body: unknown = await response.json();
    if (!Array.isArray(body)) throw new Error('Warning archive answer is not a list');
    return body as StormBasedWarning[];
}

const browserLoader = createWarningReplayLoader({ fetchWarnings: fetchProxiedWarnings, now: () => Date.now() });

/** Warning polygons that may have been in effect at `timeMs`, from the page's shared cache. */
export function loadReplayWarnings(timeMs: number): Promise<StormBasedWarning[]> {
    return browserLoader.load(timeMs);
}
