import { MRMS_TIMELINE_FRAMES } from '@/config/mrms';
import { getMrmsProduct, isMrmsProductId, resolveMrmsId } from '@edgewarn/web-utils/mrms';
import { listingFetch } from '@/utils/helpers/listingFetch';
import { mrmsSourceDir } from '@/utils/mrms/precipType';
import { listDay, listHour, listNew, utcDay, type ListingOptions } from '@edgewarn/web-utils/mrms';
import { parseTimestampUTC, framesForTimeline, nearestFrameWindow } from '@edgewarn/web-utils/time';

/** Shown in the degraded banner when NOAA's bucket cannot be listed. */
export const MRMS_UNAVAILABLE_REASON = 'MRMS data from NOAA is unavailable';
/** Shown when the browser has no DecompressionStream or Worker, so the S3 pipeline cannot run. */
export const MRMS_UNSUPPORTED_REASON = 'This browser cannot decode MRMS data directly. Update your browser to view MRMS products.';

/** True when the product is drawn from NOAA's bucket (an S3 name or a legacy `MRMS_*` ID). */
export const isMrmsProduct = isMrmsProductId;

/**
 * EWMRS product list with every `MRMS_*` entry swapped for its S3 ID (first occurrence wins), so the
 * existing layer UI keeps working while the selector is pending. Non-MRMS products pass through.
 */
export function toS3ProductList(products: readonly string[]): string[] {
    const out: string[] = [];
    for (const id of products) {
        const mapped = resolveMrmsId(id) ?? id;
        if (!out.includes(mapped)) out.push(mapped);
    }
    return out;
}

/** Normalise any product ID (legacy or S3) to the S3 ID. */
export const canonicalProductId = (id: string): string => resolveMrmsId(id) ?? id;

/** S3 directory listed for a product (a derived product lists its reflectivity input). */
export const listingDir = (id: string): string => mrmsSourceDir(canonicalProductId(id));

/** Scans of a product in the UTC hour of each date, sharing listings with whatever else lists the same hours. */
export async function listHours(product: string, hours: readonly Date[], opts: ListingOptions = {}): Promise<string[]> {
    const dir = listingDir(product), shared = { ...opts, fetcher: opts.fetcher ?? listingFetch };
    const listed = await Promise.all(hours.map((hour) => listHour(dir, hour, shared)));
    opts.signal?.throwIfAborted();
    return listed.flat();
}

/** The newest `MRMS_TIMELINE_FRAMES` timestamps: list today, and yesterday only if today has too few. */
export async function fetchMrmsTimeline(product: string, now = new Date(), fetcher?: typeof fetch): Promise<string[]> {
    const opts = { fetcher };
    const today = await listDay(listingDir(product), utcDay(now), opts);
    const stamps = today.length >= MRMS_TIMELINE_FRAMES ? today : [...(await listDay(listingDir(product), utcDay(new Date(now.getTime() - 86_400_000)), opts)), ...today];
    return stamps.sort().slice(-MRMS_TIMELINE_FRAMES);
}

/** Four nearby scans anchored to the timeline cursor, including the adjoining UTC hours. */
export async function fetchMrmsTimelineNear(product: string, cursor: Date, opts: ListingOptions = {}): Promise<string[]> {
    const hours = [-1, 0, 1].map((offset) => new Date(cursor.getTime() + offset * 3_600_000));
    return nearestFrameWindow([...new Set(await listHours(product, hours, opts))], cursor, MRMS_TIMELINE_FRAMES, (stamp) => stamp);
}

/** Scans further than this from a timeline frame are not shown for it. */
export const MRMS_MAX_FRAME_GAP_MS = 5 * 60_000;

/** One scan per timeline frame (the one playback shows), listed across every UTC hour the timeline covers. */
export async function fetchMrmsTimelineFor(product: string, times: readonly Date[], opts: ListingOptions = {}): Promise<string[]> {
    if (times.length === 0) return [];
    const stamps = times.map((t) => t.getTime());
    const first = Math.floor((Math.min(...stamps) - MRMS_MAX_FRAME_GAP_MS) / 3_600_000);
    const last = Math.floor((Math.max(...stamps) + MRMS_MAX_FRAME_GAP_MS) / 3_600_000);
    const hours: Date[] = [];
    for (let h = first; h <= last; h++) hours.push(new Date(h * 3_600_000));
    return framesForTimeline([...new Set(await listHours(product, hours, opts))], times, (stamp) => stamp, MRMS_MAX_FRAME_GAP_MS);
}

/** Merge newly listed timestamps into the timeline, keeping only the newest frames. */
export async function refreshMrmsTimeline(product: string, existing: readonly string[], now = new Date(), fetcher?: typeof fetch): Promise<string[]> {
    const last = existing.length > 0 ? existing[existing.length - 1] : null;
    const fresh = last ? await listNew(listingDir(product), last, now, { fetcher }) : await fetchMrmsTimeline(product, now, fetcher);
    return [...new Set([...existing, ...fresh])].sort().slice(-MRMS_TIMELINE_FRAMES);
}

/** Closest scan at second resolution, without substituting the newest scan for an older cursor. */
export function pickMrmsFrame(cursor: string, frames: readonly string[]): string | null {
    const target = parseTimestampUTC(cursor);
    return target ? nearestFrameWindow(frames, target, 1, (stamp) => stamp)[0] ?? null : frames.at(-1) ?? null;
}

export const mrmsLabel = (id: string): string | null => getMrmsProduct(id)?.label ?? null;
