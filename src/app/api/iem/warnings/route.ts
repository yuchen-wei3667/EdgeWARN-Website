import { NextResponse } from 'next/server';
import { fetchIemWarnings } from '@edgewarn/web-utils/net';
import { parseWarningQuery, warningQueryEndMs } from '@/utils/api/iemWarnings';

// Archived warning polygons for the map's warning replay. Only the queries in utils/api/iemWarnings.ts pass.
const USER_AGENT = 'EdgeWARN-Website/1.0 (https://github.com/edgewarn)';
const FETCH_TIMEOUT_MS = 15_000;
/** An answer about times this long ago no longer changes. */
const SETTLED_AFTER_MS = 6 * 60 * 60 * 1000;
const SETTLED_CACHE = 'public, s-maxage=86400, max-age=21600';
const RECENT_CACHE = 'public, s-maxage=120, max-age=60';

export async function GET(request: Request) {
    const now = Date.now();
    const query = parseWarningQuery(new URL(request.url).searchParams, now);
    if (!query) return NextResponse.json({ error: 'Ask for at=, or start= and end=, as whole UTC hours' }, { status: 400 });
    try {
        const warnings = await fetchIemWarnings(query, { userAgent: USER_AGENT, timeoutMs: FETCH_TIMEOUT_MS });
        const settled = now - warningQueryEndMs(query) > SETTLED_AFTER_MS;
        return NextResponse.json(warnings, { headers: { 'Cache-Control': settled ? SETTLED_CACHE : RECENT_CACHE } });
    } catch (error) {
        console.warn('IEM warning archive fetch failed:', error);
        return NextResponse.json({ error: 'Warning archive unavailable' }, { status: 502 });
    }
}
