import { NextRequest, NextResponse } from 'next/server';
import { placeRows, type RawPlace } from '@/utils/geo/placeRows';
import {
    GEOCODE_CACHE_MAX_ENTRIES, GEOCODE_CACHE_TTL_MS, GEOCODE_RATE_LIMIT, NOMINATIM_MAX_WAITING,
    NOMINATIM_MIN_INTERVAL_MS, NOMINATIM_USER_AGENT,
} from '@/config/geocode';
import { clientKey, rateLimit } from '@/server/automation/rateLimit';
import { createGeocoder, createUpstreamGate, normalizeGeocodeQuery } from '@/server/geocode/geocode';

// Geocoding results are stable; cache to respect Nominatim's 1 req/sec policy.
export const revalidate = 3600;

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

// Browsers forbid setting User-Agent on fetch, so the client-side request never
// carried the custom agent Nominatim's usage policy requires. Proxying through
// this route lets us set a real User-Agent server-side. The route is open to
// anyone, so it also has to keep the whole site inside that policy: one
// upstream request per second (the gate), one call per query (the cache) and,
// where the caller's address is known, a per-client limit.
const USER_AGENT = process.env.NOMINATIM_USER_AGENT?.trim() || NOMINATIM_USER_AGENT;

/** NWS forecasts cover the United States and its territories; nothing else is offered. */
const COUNTRY_CODES = 'us,pr,vi,gu,as,mp';
/** Asked for more than shown, so rows left after removing duplicates still fill the list. */
const FETCH_LIMIT = 8;
const ROW_LIMIT = 5;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

class NominatimError extends Error {}

async function fetchRows(query: string) {
    const params = new URLSearchParams({
        q: query,
        format: 'json',
        limit: String(FETCH_LIMIT),
        addressdetails: '1',
        countrycodes: COUNTRY_CODES,
    });
    const res = await fetch(`${NOMINATIM_URL}?${params.toString()}`, {
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
        },
        next: { revalidate: 3600 },
    });
    if (!res.ok) throw new NominatimError(`Nominatim ${res.status}`);
    const data = (await res.json()) as RawPlace[];
    return placeRows(Array.isArray(data) ? data : [], ROW_LIMIT);
}

const search = createGeocoder({
    fetchRows,
    gate: createUpstreamGate(NOMINATIM_MIN_INTERVAL_MS, NOMINATIM_MAX_WAITING),
    ttlMs: GEOCODE_CACHE_TTL_MS,
    maxEntries: GEOCODE_CACHE_MAX_ENTRIES,
});

function busy(retryAfterSeconds: string) {
    return NextResponse.json([], { status: 429, headers: { ...NO_STORE, 'Retry-After': retryAfterSeconds } });
}

export async function GET(request: NextRequest) {
    const query = normalizeGeocodeQuery(request.nextUrl.searchParams.get('q'));
    if (!query) {
        return NextResponse.json([], { headers: NO_STORE });
    }

    // Without a trusted proxy every caller reads as `unknown`; counting them together would let one
    // client use up search for everyone, so only known addresses are counted. The gate below still
    // holds the whole site to Nominatim's rate either way.
    if (clientKey(request) !== 'unknown') {
        const limited = rateLimit(request, GEOCODE_RATE_LIMIT);
        if (limited) return busy(limited.headers.get('Retry-After') ?? '60');
    }

    const pending = search(query);
    if (!pending) return busy('2');

    try {
        const rows = await pending;
        return NextResponse.json(rows, {
            headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=18000' },
        });
    } catch (error) {
        console.error('[Geocode API] Nominatim request failed:', error);
        return NextResponse.json([], { headers: NO_STORE });
    }
}
