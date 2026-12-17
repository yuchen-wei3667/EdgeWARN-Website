/**
 * Same-origin proxies to the operator's own backends: EdgeWARN Core behind `/edgewarn-api` and Umami behind
 * `/telemetry`. They are route handlers, not `rewrites()` in next.config.ts, because Next fixes rewrites when it
 * builds: a prebuilt image would always point at the build machine's upstreams. Here the address is read from the
 * environment on every request, so `EDGEWARN_API_UPSTREAM` and `UMAMI_UPSTREAM` can be set when the server starts.
 * (A rewrite in src/proxy.ts would also read it per request, but Next sends that destination back to the browser
 * in the `x-middleware-rewrite` header, which would expose the internal address.)
 */

const DEFAULT_UPSTREAMS = {
    EDGEWARN_API_UPSTREAM: 'http://127.0.0.1:5000',
    UMAMI_UPSTREAM: 'http://127.0.0.1:5555',
} as const;

/** Next's own rewrite proxy gives up after 30 s; the handlers keep the same limit. */
const UPSTREAM_TIMEOUT_MS = 30_000;

/** Hop-by-hop headers belong to one connection and are not forwarded; `host` and the length are set by fetch. */
const REQUEST_HEADERS_DROPPED = ['host', 'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length'];
/** fetch has already decoded the body, so the upstream's encoding and length no longer describe it. */
const RESPONSE_HEADERS_DROPPED = ['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length'];

/** The upstream's base URL without a trailing slash. An empty value counts as set, like any other. */
export function upstreamBase(name: keyof typeof DEFAULT_UPSTREAMS): string {
    return (process.env[name] ?? DEFAULT_UPSTREAMS[name]).replace(/\/$/, '');
}

/** Values of `EDGEWARN_API_UPSTREAM` that run the site without EdgeWARN Core. */
const CORE_OFF_VALUES = new Set(['', 'off', 'none', 'disabled', 'false']);

/**
 * Where EdgeWARN Core is, as the operator set it up. `base` is null when they turned Core off. `configured` is
 * false when they never set `EDGEWARN_API_UPSTREAM` (the default address is only a guess) or turned it off, so a
 * failure there reads as "not configured" rather than "unreachable".
 */
export function coreUpstream(): { base: string | null; configured: boolean } {
    const raw = process.env.EDGEWARN_API_UPSTREAM;
    if (raw === undefined) return { base: upstreamBase('EDGEWARN_API_UPSTREAM'), configured: false };
    if (CORE_OFF_VALUES.has(raw.trim().toLowerCase())) return { base: null, configured: false };
    return { base: upstreamBase('EDGEWARN_API_UPSTREAM'), configured: true };
}

/**
 * Forward `request` to `upstream` + `path` (with the request's query) and return the upstream's answer. The caller's
 * headers go along as the old rewrite sent them: these upstreams are the operator's own, and Umami needs the
 * user agent and forwarded address. An unreachable upstream answers 502, with `failureHeaders` if given.
 */
export async function forwardTo(request: Request, upstream: string, path: string, failureHeaders?: HeadersInit): Promise<Response> {
    const target = `${upstream}${path}${new URL(request.url).search}`;
    const headers = new Headers(request.headers);
    for (const name of REQUEST_HEADERS_DROPPED) headers.delete(name);
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

    let response: Response;
    try {
        response = await fetch(target, {
            method: request.method,
            headers,
            body: hasBody ? await request.arrayBuffer() : undefined,
            redirect: 'manual',
            cache: 'no-store',
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
    } catch {
        return new Response('Upstream unavailable', { status: 502, headers: failureHeaders });
    }

    const out = new Headers(response.headers);
    for (const name of RESPONSE_HEADERS_DROPPED) out.delete(name);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: out });
}
