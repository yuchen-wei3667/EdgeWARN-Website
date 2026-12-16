import { NextResponse } from 'next/server';
import { allowedSpcPath, SPC_ORIGIN } from '@/utils/api/spcProxy';

// SPC sends no CORS headers on its KMZ and CSV feeds, so the browser asks this route (see utils/api/spcProxy.ts).
const USER_AGENT = 'EdgeWARN-Website/1.0 (https://github.com/edgewarn)';
const FETCH_TIMEOUT_MS = 10_000;
/** The MD index and a day of reports are tens of KB; anything near this is not what was asked for. */
const MAX_BYTES = 5 * 1024 * 1024;
const CACHE_CONTROL = 'public, s-maxage=120, max-age=60';
const CONTENT_TYPES: Record<string, string> = { kmz: 'application/vnd.google-earth.kmz', csv: 'text/csv; charset=utf-8' };

export const revalidate = 120;

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
    const { path: segments } = await params;
    const path = allowedSpcPath(segments.join('/'));
    if (!path) return NextResponse.json({ error: 'Not an allowed SPC path' }, { status: 404 });
    try {
        const upstream = await fetch(`${SPC_ORIGIN}/${path}`, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            redirect: 'error',
            next: { revalidate },
        });
        // A report file not posted yet, or an MD that has expired, is absence, passed on as such.
        if (upstream.status === 404) return NextResponse.json({ error: 'Not published' }, { status: 404, headers: { 'Cache-Control': CACHE_CONTROL } });
        if (!upstream.ok) throw new Error(`SPC ${upstream.status}`);
        if (Number(upstream.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('SPC response too large');
        const body = await upstream.arrayBuffer();
        if (body.byteLength > MAX_BYTES) throw new Error('SPC response too large');
        const extension = path.slice(path.lastIndexOf('.') + 1);
        return new NextResponse(body, {
            headers: { 'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream', 'Cache-Control': CACHE_CONTROL },
        });
    } catch (error) {
        console.warn('SPC proxy fetch failed:', path, error);
        return NextResponse.json({ error: 'SPC data unavailable' }, { status: 502 });
    }
}
