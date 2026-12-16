import { activeDiscussionFeatures } from '@edgewarn/web-utils/alerts';

export interface WpcMpdProperties {
    name: string;
    mpdNumber: string;
    validStart: string | null;
    validEnd: string | null;
    issueTime: string | null;
    forecaster: string | null;
    mpdType: string | null;
    wfo: string | null;
    rfc: string | null;
    discussionUrl: string | null;
    areaUnits: string | null;
    area: string | null;
}

/** `baseUrl` is the site origin for callers outside the browser, where a relative URL does not resolve. */
export async function fetchWpcActiveMpdDiscussions(baseUrl = ''): Promise<GeoJSON.FeatureCollection> {
    const response = await fetch(`${baseUrl}/api/wpc/mpd`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
        throw new Error(`WPC MPD API error: ${response.status} ${response.statusText}`);
    }

    // The listing (and the route's cache) keeps an MPD for a while after it expires.
    return activeDiscussionFeatures(await response.json() as GeoJSON.FeatureCollection);
}
