/**
 * www.spc.noaa.gov sends no CORS headers on its KMZ and CSV feeds, so the browser reads them through
 * `/api/spc/<path>`. Only the paths below pass; the route and the client share this list, so the proxy can never
 * be pointed at another host or another part of the site. Server code (automation) fetches SPC directly.
 */
export const SPC_ORIGIN = 'https://www.spc.noaa.gov';
const SPC_PROXY_PREFIX = '/api/spc/';

const ALLOWED_PATHS: readonly RegExp[] = [
    // The active mesoscale discussion index and the per-MD KMZ files it links to (any KMZ under products/md/).
    /^products\/md\/(?:[A-Za-z0-9_-]+\/){0,3}[A-Za-z0-9_-]+\.kmz$/,
    // Today's and yesterday's storm reports, per type.
    /^climo\/reports\/(?:today|yesterday)_(?:torn|hail|wind)\.csv$/,
];

/** The SPC path a proxied request may read (no leading slash), or null. */
export function allowedSpcPath(path: string): string | null {
    if (path.includes('..') || path.includes('//')) return null;
    return ALLOWED_PATHS.some((pattern) => pattern.test(path)) ? path : null;
}

/** In the browser, an allow-listed SPC URL becomes its proxy path; anything else (or on the server) is unchanged. */
export function spcFetchUrl(url: string): string {
    if (typeof window === 'undefined') return url;
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return url;
    }
    if (parsed.origin !== SPC_ORIGIN && parsed.origin !== SPC_ORIGIN.replace('https:', 'http:')) return url;
    const path = allowedSpcPath(parsed.pathname.replace(/^\//, ''));
    return path && !parsed.search ? `${SPC_PROXY_PREFIX}${path}` : url;
}
