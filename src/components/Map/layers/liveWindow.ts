import { msToTimestamp, timestampToMs } from '@edgewarn/web-utils/time';

/**
 * The span of the live timeline when EdgeWARN Core is not there to give it one.
 *
 * With Core, the timeline is Core's frame list: one frame per storm snapshot, kept for 360 minutes
 * (`inactive_cell_max_age_minutes` and `stormcell_cleanup_max_age_minutes` in Core's config). Without it, the frames
 * are the scan times of the product on the map (`liveClock.ts`) over the same 6 hours. Shared by the MRMS and GOES
 * live listings, so it imports neither stack.
 */
export const LIVE_WINDOW_MS = 6 * 3_600_000;

/**
 * UTC hours listed to find the newest scans: back far enough for a full window behind a scan that is up to an hour
 * late, plus the next hour, so a device clock that runs slow still finds the newest one.
 */
export const LIVE_LISTED_HOURS_BEFORE = 7;
export const LIVE_LISTED_HOURS_AFTER = 1;

/** The start of each UTC hour listed for the live window around `now`, oldest first. */
export function liveListedHours(now: Date): Date[] {
    const hour = Math.floor(now.getTime() / 3_600_000);
    const hours: Date[] = [];
    for (let h = hour - LIVE_LISTED_HOURS_BEFORE; h <= hour + LIVE_LISTED_HOURS_AFTER; h++) hours.push(new Date(h * 3_600_000));
    return hours;
}

/**
 * Sorted, unique frames within {@link LIVE_WINDOW_MS} of the newest one. The window is anchored to the newest
 * scan, not to the device clock, so a clock that is off moves nothing and a late feed still shows 6 hours.
 */
export function trimToLiveWindow(stamps: readonly string[]): string[] {
    const sorted = [...new Set(stamps)].filter((stamp) => timestampToMs(stamp) !== null).sort();
    const newest = sorted.at(-1);
    const newestMs = newest ? timestampToMs(newest) : null;
    if (newestMs === null) return [];
    const oldest = msToTimestamp(newestMs - LIVE_WINDOW_MS);
    return sorted.filter((stamp) => stamp >= oldest);
}
