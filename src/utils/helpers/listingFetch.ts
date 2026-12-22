import { ExpiringMap } from './expiringMap.ts';

/** How long a listing that can still gain files is reused. The live map lists again every 30 s. */
const LIVE_LISTING_MS = 10_000;
/** A listing whose newest file is older than this is a past hour: it gains no more. */
const SETTLED_AGE_MS = 2 * 3_600_000;
const MAX_LISTINGS = 400;
const LISTING_TIMEOUT_MS = 15_000;

interface Listing { status: number; xml: string }

/** Listings by URL, under way or held. */
const listings = new ExpiringMap<string, Promise<Listing>>();
/** The URLs in `listings` that can still gain files, or are not back yet. */
const live = new Set<string>();

/** Forget every listing that can still gain files: a scan newer than them is known, so the next caller lists again. */
export function dropLiveListings(): void {
    for (const url of live) listings.delete(url);
    live.clear();
}

/** Milliseconds a listing stays usable, from the newest `LastModified` in it. */
function reuseMs(xml: string, now: number): number | undefined {
    let newest = '';
    for (const [, stamp] of xml.matchAll(/<LastModified>([^<]+)<\/LastModified>/g)) if (stamp > newest) newest = stamp;
    return now - Date.parse(newest) > SETTLED_AGE_MS ? undefined : LIVE_LISTING_MS;
}

async function load(url: string): Promise<Listing> {
    // Callers share this request, so a stalled one must end by itself for the next caller to send a new one.
    const response = await fetch(url, { signal: AbortSignal.timeout(LISTING_TIMEOUT_MS) });
    return { status: response.status, xml: await response.text() };
}

/**
 * `fetch` for listings of one UTC hour of a NOAA bucket. The timeline, each layer and each band of a composite list the
 * same hours, so callers share a listing under way, and a past hour is listed once. A caller that aborts stops waiting;
 * the listing goes on for the others. Failures are not kept.
 */
export const listingFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const signal = init?.signal;
    signal?.throwIfAborted();
    let listing = listings.get(url);
    if (!listing) {
        const started = load(url);
        listing = started;
        listings.set(url, started);
        live.add(url);
        while (listings.size > MAX_LISTINGS) listings.delete(listings.keys().next().value!);
        const forget = () => { if (listings.get(url) === started) listings.delete(url); };
        started.then(({ status, xml }) => {
            if (status !== 200) return forget();
            if (listings.get(url) !== started) return; // dropped while under way
            const keptMs = reuseMs(xml, Date.now());
            if (keptMs === undefined) live.delete(url);
            listings.set(url, started, keptMs);
        }, forget);
    }
    const { status, xml } = await untilAborted(listing, signal);
    return new Response(xml, { status });
};

function untilAborted<T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
    if (!signal) return work;
    return new Promise((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
}
