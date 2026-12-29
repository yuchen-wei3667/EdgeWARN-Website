import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';
import { GOES_HEAD_BYTES, GOES_TIMELINE_FRAMES, type GoesSatellite } from '../../../../config/goes.ts';
import { framesForTimeline, nearestFrameWindow } from '@edgewarn/web-utils/time';
import { channelOf, getGoesBand, getGoesSector, isGoesBandId, mcmipShift, getGoesComposite, isGoesCompositeId } from '@edgewarn/web-utils/goes';
import type { GoesBand, GoesSector, GoesSectorId } from '@edgewarn/web-utils/goes';
import { fetchGoesTimelineNear, goesArchiveUrl, goesUrl, listGoesArchive, listScans, timestampToDate } from '@edgewarn/web-utils/goes/feed';
import type { GoesArchiveFrame, GoesFrame, GoesListingOptions } from '@edgewarn/web-utils/goes/feed';
import { inLiveBucket, liveListing, liveSatellite } from '../../../../utils/goes/listing.ts';
import type { GoesSourceRef } from './GoesTilePipeline.ts';
import { goesLoadStore } from './goesLoadStore.ts';
import { goesViewKey } from './goesView.ts';

/** Shown in the degraded banner when NOAA's GOES bucket cannot be listed. */
export const GOES_UNAVAILABLE_REASON = 'GOES satellite data from NOAA is unavailable';

/** True for a band this build reads from S3. */
export const isGoesS3Product = (id: string): boolean => (isGoesBandId(id) || isGoesCompositeId(id));

/** Listed frames per `goesViewKey`, oldest first. The layer looks up file URLs here. */
const registry = new ExpiringMap<string, GoesFrame[]>();

export function getGoesFrames(frameKey: string): readonly GoesFrame[] {
    return registry.get(frameKey) ?? [];
}

export function getGoesFrame(frameKey: string, timestamp: string): GoesFrame | undefined {
    return registry.get(frameKey)?.find((f) => f.timestamp === timestamp);
}

/** For tests. */
export function setGoesFrames(frameKey: string, frames: GoesFrame[]): void {
    registry.set(frameKey, frames);
}

/** A composite frame: one listed frame per component band, in the composite's band order. */
export interface GoesCompositeFrame { timestamp: string; components: GoesFrame[] }

const compositeRegistry = new ExpiringMap<string, GoesCompositeFrame[]>();

export function getGoesCompositeFrame(frameKey: string, timestamp: string): GoesCompositeFrame | undefined {
    return compositeRegistry.get(frameKey)?.find((f) => f.timestamp === timestamp);
}

/**
 * Scans every component has, keyed by the first component's timestamps. Bands of one scan normally share
 * a start time; a component within half a cadence of it still counts, so a few seconds of skew never
 * drops a frame.
 */
export function joinCompositeFrames(perBand: readonly (readonly GoesFrame[])[], cadenceMin: number): GoesCompositeFrame[] {
    const [first, ...rest] = perBand;
    if (!first) return [];
    const tolerance = (cadenceMin * 60_000) / 2;
    const out: GoesCompositeFrame[] = [];
    for (const frame of first) {
        const t = timestampToDate(frame.timestamp).getTime();
        const components = [frame];
        for (const frames of rest) {
            let best: GoesFrame | null = null, bestDiff = Infinity;
            for (const f of frames) {
                const diff = Math.abs(timestampToDate(f.timestamp).getTime() - t);
                if (diff < bestDiff) { bestDiff = diff; best = f; }
            }
            if (!best || bestDiff >= tolerance) break;
            components.push(best);
        }
        if (components.length === perBand.length) out.push({ timestamp: frame.timestamp, components });
    }
    return out;
}

/** List around the selected time and publish component registries only after the request completes. */
export async function fetchGoesBandTimelineNear(productId: string, satellite: GoesSatellite, sectorId: GoesSectorId, cursor: Date, opts: GoesListingOptions = {}): Promise<string[]> {
    const displayed = goesLoadStore.getSnapshot();
    if (displayed.product !== productId || !displayed.timestamp) {
        goesLoadStore.set(productId, { phase: 'listing', done: 0, total: 0, pendingBands: [], message: null });
    }
    const sector = getGoesSector(sectorId);
    const composite = getGoesComposite(productId);
    const bandIds = composite?.bands ?? [productId];
    try {
        const perBand = await Promise.all(bandIds.map(async (id) => {
            const band = getGoesBand(id);
            // Extra candidates let skewed component scans join before reducing to four frames.
            if (!band) return [];
            return inLiveBucket(satellite, await fetchGoesTimelineNear(sector, band, cursor, liveListing(satellite, opts), GOES_TIMELINE_FRAMES[sectorId] * (composite ? 2 : 1)));
        }));
        opts.signal?.throwIfAborted();
        // No await between cancellation validation and publication: stale scrubs cannot write here.
        if (composite) {
            const frames = nearestFrameWindow(joinCompositeFrames(perBand, sector.cadenceMin), cursor, GOES_TIMELINE_FRAMES[sectorId], (frame) => frame.timestamp);
            for (let i = 0; i < bandIds.length; i++) registry.set(goesViewKey(bandIds[i], satellite, sectorId), frames.map((frame) => frame.components[i]));
            compositeRegistry.set(goesViewKey(productId, satellite, sectorId), frames);
            return frames.map((frame) => frame.timestamp);
        }
        registry.set(goesViewKey(productId, satellite, sectorId), perBand[0]);
        return perBand[0].map((frame) => frame.timestamp);
    } catch (error) {
        if (!opts.signal?.aborted) goesLoadStore.set(productId, { phase: 'error', message: GOES_UNAVAILABLE_REASON });
        throw error;
    }
}

/**
 * One scan per timeline frame (the one playback shows) across the whole timeline. Like the window
 * listing, registries are published only once every band has been listed.
 */
export async function fetchGoesBandTimelineFor(productId: string, satellite: GoesSatellite, sectorId: GoesSectorId, times: readonly Date[], opts: GoesListingOptions = {}): Promise<string[]> {
    if (times.length === 0) return [];
    const displayed = goesLoadStore.getSnapshot();
    if (displayed.product !== productId || !displayed.timestamp) {
        goesLoadStore.set(productId, { phase: 'listing', done: 0, total: 0, pendingBands: [], message: null });
    }
    const sector = getGoesSector(sectorId);
    const composite = getGoesComposite(productId);
    const bandIds = composite?.bands ?? [productId];
    const maxGap = sector.cadenceMin * 60_000;
    const stamps = times.map((t) => t.getTime());
    const from = new Date(Math.min(...stamps) - maxGap), to = new Date(Math.max(...stamps) + maxGap);
    // The live bucket is the satellite's now in the slot. An archive window from before it took the slot lists the
    // archive of the one that held it then (GOES-16 East, GOES-17 West), day by day, and each frame keeps its own bucket.
    const archived = beforeLiveSatellite(satellite, from.getTime());
    try {
        const perBand = await Promise.all(bandIds.map(async (id) => {
            const band = getGoesBand(id);
            if (!band) return [];
            return archived
                ? listGoesArchive(sector, band, satellite, from, to, opts)
                : inLiveBucket(satellite, await listScans(sector, band, from, to, liveListing(satellite, opts)));
        }));
        opts.signal?.throwIfAborted();
        if (composite) {
            const frames = framesForTimeline(joinCompositeFrames(perBand, sector.cadenceMin), times, (frame) => frame.timestamp, maxGap);
            for (let i = 0; i < bandIds.length; i++) registry.set(goesViewKey(bandIds[i], satellite, sectorId), frames.map((frame) => frame.components[i]));
            compositeRegistry.set(goesViewKey(productId, satellite, sectorId), frames);
            return frames.map((frame) => frame.timestamp);
        }
        const frames = framesForTimeline(perBand[0], times, (frame) => frame.timestamp, maxGap);
        registry.set(goesViewKey(productId, satellite, sectorId), frames);
        return frames.map((frame) => frame.timestamp);
    } catch (error) {
        if (!opts.signal?.aborted) goesLoadStore.set(productId, { phase: 'error', message: GOES_UNAVAILABLE_REASON });
        throw error;
    }
}

/** The frame whose scan start is nearest the timeline cursor, however far away; the latest if the cursor is unreadable. */
export function pickGoesFrame(cursor: string, frames: readonly string[]): string | null {
    // Both sides are UTC `YYYYMMDD-HHMMSS`, parsed the same way.
    const target = /^\d{8}-\d{6}$/.test(cursor) ? timestampToDate(cursor).getTime() : NaN;
    if (Number.isNaN(target)) return frames.at(-1) ?? null;
    let best: string | null = null, bestDiff = Infinity;
    for (const f of frames) {
        const diff = Math.abs(timestampToDate(f).getTime() - target);
        if (diff < bestDiff) { bestDiff = diff; best = f; }
    }
    return best;
}

/**
 * The file and variable that serve a band's pyramid level in a frame. CONUS 0.5 and 1 km bands read
 * MCMIP's pre-averaged 2 km variable once a texel is 2 km or coarser; everything else reads the band file.
 */
export function sourceForLevel(band: GoesBand, sector: GoesSector, frame: GoesFrame, level: number): GoesSourceRef {
    const shift = mcmipShift(band, sector, level);
    if (shift > 0 && frame.mcmip) {
        return { url: frameUrl(frame, frame.mcmip.key), size: frame.mcmip.size, variable: `CMI_${channelOf(band)}`, headBytes: GOES_HEAD_BYTES.mcmip, shift, persist: true };
    }
    return { url: frameUrl(frame, frame.band.key), size: frame.band.size, variable: 'CMI', headBytes: GOES_HEAD_BYTES.cmip, shift: 0, persist: true };
}

/** A time before the satellite now in the slot took it, so its scans are in an older satellite's bucket. */
export function beforeLiveSatellite(satellite: GoesSatellite, timeMs: number, nowMs = Date.now()): boolean {
    return timeMs < Date.parse(liveSatellite(satellite, nowMs).operational.from);
}

const isArchiveFrame = (frame: GoesFrame): frame is GoesArchiveFrame => 'baseUrl' in frame;

/** A key of a frame, in the bucket it was listed from. */
const frameUrl = (frame: GoesFrame, key: string): string => (isArchiveFrame(frame) ? goesArchiveUrl(frame, key) : goesUrl(key));
