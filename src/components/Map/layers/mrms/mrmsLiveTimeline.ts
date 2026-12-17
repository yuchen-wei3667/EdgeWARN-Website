import { DEFAULT_MRMS_PRODUCT, listHour, listNew, type ListingOptions } from '@edgewarn/web-utils/mrms';
import { msToTimestamp, timestampToMs } from '@edgewarn/web-utils/time';
import { listingDir } from './mrmsSource';

/**
 * The map's live timeline when EdgeWARN Core is not there to give it one.
 *
 * With Core, the timeline is Core's frame list: one frame per storm snapshot, kept for 360 minutes
 * (`inactive_cell_max_age_minutes` and `stormcell_cleanup_max_age_minutes` in Core's config). Without it, the frames
 * are the scan times of MRMS's composite reflectivity, the product Core itself runs on, over the same 6 hours.
 * Every other layer is then matched to these frames as it is to Core's (the nearest scan within 5 minutes), so the
 * layers stay in step with each other.
 */

/** Same span as Core's frame list. */
export const MRMS_LIVE_WINDOW_MS = 6 * 3_600_000;

/** The product whose scans are the frames. Precipitation type is derived from it, so their scans are the same. */
export const MRMS_LIVE_CLOCK_PRODUCT = DEFAULT_MRMS_PRODUCT;

/**
 * UTC hours listed to find the newest scans: back far enough for a full window behind a scan that is up to an hour
 * late, plus the next hour, so a device clock that runs slow still finds the newest one.
 */
const LISTED_HOURS_BEFORE = 7;
const LISTED_HOURS_AFTER = 1;

/**
 * Sorted, unique frames within {@link MRMS_LIVE_WINDOW_MS} of the newest one. The window is anchored to the newest
 * scan, not to the device clock, so a clock that is off moves nothing and a late feed still shows 6 hours.
 */
export function trimToLiveWindow(stamps: readonly string[]): string[] {
    const sorted = [...new Set(stamps)].filter((stamp) => timestampToMs(stamp) !== null).sort();
    const newest = sorted.at(-1);
    const newestMs = newest ? timestampToMs(newest) : null;
    if (newestMs === null) return [];
    const oldest = msToTimestamp(newestMs - MRMS_LIVE_WINDOW_MS);
    return sorted.filter((stamp) => stamp >= oldest);
}

/** The last 6 hours of composite scans. Throws when NOAA lists none, so the map can say MRMS is unavailable. */
export async function fetchMrmsLiveFrames(now = new Date(), opts: ListingOptions = {}): Promise<string[]> {
    const dir = listingDir(MRMS_LIVE_CLOCK_PRODUCT);
    const hour = Math.floor(now.getTime() / 3_600_000);
    const hours: Date[] = [];
    for (let h = hour - LISTED_HOURS_BEFORE; h <= hour + LISTED_HOURS_AFTER; h++) hours.push(new Date(h * 3_600_000));
    const listed = await Promise.all(hours.map((start) => listHour(dir, start, opts)));
    opts.signal?.throwIfAborted();
    const frames = trimToLiveWindow(listed.flat());
    if (frames.length === 0) throw new Error(`No ${MRMS_LIVE_CLOCK_PRODUCT} scans in the last ${LISTED_HOURS_BEFORE} hours`);
    return frames;
}

/**
 * The frames with any newer scans added and the ones older than 6 hours dropped: the 30 s refresh. An empty list
 * lists the whole window again.
 */
export async function refreshMrmsLiveFrames(existing: readonly string[], now = new Date(), opts: ListingOptions = {}): Promise<string[]> {
    const last = existing.at(-1);
    if (!last) return fetchMrmsLiveFrames(now, opts);
    const fresh = await listNew(listingDir(MRMS_LIVE_CLOCK_PRODUCT), last, now, opts);
    return trimToLiveWindow([...existing, ...fresh]);
}
