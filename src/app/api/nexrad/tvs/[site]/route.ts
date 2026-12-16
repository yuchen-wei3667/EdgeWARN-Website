import { ExpiringMap } from '../../../../../utils/helpers/expiringMap.ts';
import { NextResponse } from 'next/server';
import { parseTgftpListing, tgftpStationId } from '@edgewarn/web-utils/nexrad/feed';
import { parseTvsProduct, NEXRAD_SITE_BY_ID } from '@edgewarn/web-utils/nexrad';
import type { TvsDetection } from '@edgewarn/web-utils/nexrad';

// tgftp.nws.noaa.gov sends no CORS headers, so the browser asks this route.
const TGFTP_TVS_URL = 'https://tgftp.nws.noaa.gov/SL.us008001/DF.of/DC.radar/DS.61tvs';
const USER_AGENT = 'EdgeWARN-Website/1.0 (https://github.com/edgewarn)';
const FETCH_TIMEOUT_MS = 10_000;
const CACHE_CONTROL = 'public, s-maxage=60, max-age=30';
/** Files fetched at once when a station's history is first read (the ring holds about 250). */
const PARALLEL_FETCHES = 8;

export const revalidate = 60;

/** Detections of one product file, by `site/name@stamp`: a ring slot is rewritten under a new stamp, so a stale entry never matches. */
const fileCache = new ExpiringMap<string, TvsDetection[]>();

async function tgftpFetch(url: string): Promise<Response> {
    return await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        cache: 'no-store',
    });
}

async function fileDetections(base: string, site: string, name: string, stamp: string): Promise<TvsDetection[]> {
    const key = `${site}/${name}@${stamp}`;
    const hit = fileCache.get(key);
    if (hit) return hit;
    const response = await tgftpFetch(`${base}/${name}`);
    if (!response.ok) throw new Error(`TGFTP ${response.status}`);
    const product = parseTvsProduct(new Uint8Array(await response.arrayBuffer()));
    const detections = product?.detections ?? [];
    fileCache.set(key, detections);
    return detections;
}

export async function GET(_request: Request, { params }: { params: Promise<{ site: string }> }) {
    const { site } = await params;
    const siteId = site.toUpperCase();
    if (!NEXRAD_SITE_BY_ID.has(siteId)) return NextResponse.json({ error: 'Unknown NEXRAD station' }, { status: 404 });
    const station = tgftpStationId(siteId);
    const base = `${TGFTP_TVS_URL}/SI.${station}`;
    try {
        const listing = await tgftpFetch(`${base}/`);
        // A station without a TVS product (non-CONUS, offline) is "nothing detected", not an error.
        if (listing.status === 404) return NextResponse.json({ detections: [] }, { headers: { 'Cache-Control': CACHE_CONTROL } });
        if (!listing.ok) throw new Error(`TGFTP ${listing.status}`);
        const entries = parseTgftpListing(await listing.text());
        const live = new Set(entries.map((entry) => `${station}/${entry.name}@${entry.stamp}`));
        for (const key of fileCache.keys()) if (key.startsWith(`${station}/`) && !live.has(key)) fileCache.delete(key);

        const results: TvsDetection[][] = new Array(entries.length);
        let next = 0;
        const worker = async () => {
            while (next < entries.length) {
                const index = next++;
                const { name, stamp } = entries[index];
                results[index] = await fileDetections(base, station, name, stamp).catch(() => []);
            }
        };
        await Promise.all(Array.from({ length: PARALLEL_FETCHES }, worker));

        // `sn.last` repeats the newest numbered file.
        const unique = new Map<string, TvsDetection>();
        for (const d of results.flat()) unique.set(`${d.scanMs}|${d.kind}|${d.stormId}`, d);
        const detections = [...unique.values()].sort((a, b) => a.scanMs - b.scanMs);
        return NextResponse.json({ detections }, { headers: { 'Cache-Control': CACHE_CONTROL } });
    } catch (error) {
        console.warn('TVS fetch failed:', error);
        return NextResponse.json({ error: 'TVS data unavailable' }, { status: 502 });
    }
}
