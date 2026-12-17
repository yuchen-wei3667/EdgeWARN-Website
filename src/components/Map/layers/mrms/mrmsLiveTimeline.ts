import { DEFAULT_MRMS_PRODUCT, listHour, listNew, type ListingOptions } from '@edgewarn/web-utils/mrms';
import { LIVE_LISTED_HOURS_BEFORE, liveListedHours, trimToLiveWindow } from '../liveWindow';
import { listingDir } from './mrmsSource';

/**
 * The map's live timeline from an MRMS product's own scans, for when EdgeWARN Core is not there to give it one
 * (`liveClock.ts` picks the product). The frames are the product's scan times over the last 6 hours, so the layer
 * finds a scan of its own at every frame.
 */

/** The product whose scans are the frames when no MRMS or GOES product is shown: the one Core itself runs on. */
export const MRMS_LIVE_CLOCK_PRODUCT = DEFAULT_MRMS_PRODUCT;

/** The last 6 hours of the product's scans. Throws when NOAA lists none, so the map can say MRMS is unavailable. */
export async function fetchMrmsLiveFrames(product: string, now = new Date(), opts: ListingOptions = {}): Promise<string[]> {
    const dir = listingDir(product);
    const listed = await Promise.all(liveListedHours(now).map((start) => listHour(dir, start, opts)));
    opts.signal?.throwIfAborted();
    const frames = trimToLiveWindow(listed.flat());
    if (frames.length === 0) throw new Error(`No ${product} scans in the last ${LIVE_LISTED_HOURS_BEFORE} hours`);
    return frames;
}

/**
 * The frames with any newer scans added and the ones older than 6 hours dropped: the 30 s refresh. An empty list
 * lists the whole window again.
 */
export async function refreshMrmsLiveFrames(product: string, existing: readonly string[], now = new Date(), opts: ListingOptions = {}): Promise<string[]> {
    const last = existing.at(-1);
    if (!last) return fetchMrmsLiveFrames(product, now, opts);
    const fresh = await listNew(listingDir(product), last, now, opts);
    return trimToLiveWindow([...existing, ...fresh]);
}
