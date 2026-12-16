import { NextRequest, NextResponse } from 'next/server';
import { resolveAllowedFeedUrl } from '@edgewarn/web-utils/net';
import { fetchWithTimeout } from '@edgewarn/web-utils/net';
import { extractDiscussionText } from '@/utils/api/discussionText';
import { clientKey, rateLimit } from '@/server/automation/rateLimit';

/** Per caller, once the caller's address can be trusted (`AUTOMATION_TRUSTED_PROXIES`); a discussion page is read about once a view. */
const DISCUSSION_RATE_LIMIT = { max: 60, windowMs: 60_000, scope: 'discussions' } as const;

function resolveDiscussionUrl(value: unknown): string | null {
    const resolved = resolveAllowedFeedUrl(value);
    if (!resolved) return null;

    const url = new URL(resolved);
    // Only the default port: `new URL` drops `:443`, so anything left is another service on the host.
    if (url.port !== '') return null;
    const host = url.hostname.toLowerCase();
    const isSpcDiscussion = host === 'www.spc.noaa.gov'
        && /^\/products\/md\/md\d{4}\.html$/i.test(url.pathname);
    const isWpcHost = host === 'www.wpc.ncep.noaa.gov';
    const isWpcActiveDiscussion = isWpcHost
        && /^\/metwatch\/metwatch_mpd(?:_multi)?\.php$/i.test(url.pathname)
        && /^\d{1,4}$/.test(url.searchParams.get('md') ?? '');
    // WPC's active MPD KMZ files link to the archived discussion page, e.g.
    // /archives/metwatch/2026/mcd0850.html, rather than the active listing.
    const isWpcArchivedDiscussion = isWpcHost
        && /^\/archives\/metwatch\/\d{4}\/mcd\d{4}\.html$/i.test(url.pathname);

    return isSpcDiscussion || isWpcActiveDiscussion || isWpcArchivedDiscussion
        ? url.toString()
        : null;
}

async function fetchDiscussionSource(initialUrl: string): Promise<Response> {
    let targetUrl = initialUrl;

    for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
        const response = await fetchWithTimeout(targetUrl, {
            cache: 'no-store',
            timeoutMs: 10_000,
            redirect: 'manual',
        });
        if (response.status < 300 || response.status >= 400) return response;

        const location = response.headers.get('location');
        const redirectedUrl = location
            ? resolveDiscussionUrl(new URL(location, targetUrl).toString())
            : null;
        if (!redirectedUrl) {
            throw new Error('The discussion source returned an invalid redirect.');
        }
        targetUrl = redirectedUrl;
    }

    throw new Error('The discussion source returned too many redirects.');
}

export async function GET(request: NextRequest) {
    if (clientKey(request) !== 'unknown') {
        const limited = rateLimit(request, DISCUSSION_RATE_LIMIT);
        if (limited) {
            return NextResponse.json(
                { error: 'Too many discussion requests. Try again shortly.' },
                { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': limited.headers.get('Retry-After') ?? '60' } },
            );
        }
    }

    const targetUrl = resolveDiscussionUrl(request.nextUrl.searchParams.get('url'));
    if (!targetUrl) {
        return NextResponse.json(
            { error: 'A valid NOAA or weather.gov discussion URL is required.' },
            { status: 400 },
        );
    }

    try {
        const response = await fetchDiscussionSource(targetUrl);
        if (!response.ok) {
            return NextResponse.json(
                { error: 'The discussion source is unavailable.' },
                { status: 502 },
            );
        }

        const content = extractDiscussionText(await response.text());
        if (!content) {
            return NextResponse.json(
                { error: 'No discussion text was found on the source page.' },
                { status: 502 },
            );
        }

        return NextResponse.json(
            { content },
            {
                headers: {
                    'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
                },
            },
        );
    } catch (error) {
        console.error('[Discussion API] Failed to load discussion text:', error);
        return NextResponse.json(
            { error: 'The discussion text could not be loaded.' },
            { status: 502 },
        );
    }
}
