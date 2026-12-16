import { ExpiringMap } from '../../helpers/expiringMap.ts';
import {
    VOLUME_HOUR_EDGE_MS, VOLUME_LEVEL_STAMP_TOLERANCE_MS, VOLUME_LISTING_TTL_MS, VOLUME_MAX_SCAN_GAP_MS,
} from '../../../config/mrmsVolume.ts';
import { listHour, timestampToDate } from '@edgewarn/web-utils/mrms';
import { anchorProductId, type VolumeField } from '@edgewarn/web-utils/mrms';

const HOUR_MS = 3_600_000;

export interface ScanChoice {
    /** `YYYYMMDD-HHMMSS` of the anchor level (the lowest one). */
    stamp: string;
    ms: number;
    /** How far the scan is from the requested frame. */
    gapMs: number;
}

type ListHourFn = (product: string, hour: Date) => Promise<string[]>;

interface ScanResolverOptions {
    list?: ListHourFn;
    now?: () => number;
}

const hourStart = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS;

/** `YYYYMMDD-HHMMSS` (UTC) for a time. */
export function stampOf(ms: number): string {
    const iso = new Date(ms).toISOString();
    return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}`;
}

/**
 * Finds the scan of each field that matches a timeline frame. A field's scan time is read from its
 * lowest level; reflectivity shares one stamp across levels, dual-pol stamps can differ by seconds,
 * so other levels fall back to their own listing when the shared stamp returns 404.
 */
export class ScanResolver {
    private list: ListHourFn;
    private now: () => number;
    private listings = new ExpiringMap<string, { at: number; stamps: string[]; settled: boolean }>({ now: () => this.now() });
    private inflight = new Map<string, Promise<string[]>>();
    listCalls = 0;

    constructor(options: ScanResolverOptions = {}) {
        this.list = options.list ?? ((product, hour) => listHour(product, hour));
        this.now = options.now ?? (() => Date.now());
    }

    /** Sorted stamps of one product in the UTC hour holding `hourMs`. */
    async stampsIn(product: string, hourMs: number): Promise<string[]> {
        const start = hourStart(hourMs);
        const key = `${product}|${start}`;
        const hit = this.listings.get(key);
        const now = this.now();
        if (hit && (hit.settled || now - hit.at < VOLUME_LISTING_TTL_MS)) return hit.stamps;
        const pending = this.inflight.get(key);
        if (pending) return pending;
        const run = (async () => {
            this.listCalls++;
            const stamps = await this.list(product, new Date(start));
            this.listings.set(key, { at: this.now(), stamps, settled: start + HOUR_MS <= this.now() - VOLUME_LISTING_TTL_MS });
            return stamps;
        })().finally(() => this.inflight.delete(key));
        this.inflight.set(key, run);
        return run;
    }

    private async nearest(product: string, targetMs: number, toleranceMs: number): Promise<{ stamp: string; ms: number } | null> {
        const hours = new Set([hourStart(targetMs)]);
        if (targetMs - hourStart(targetMs) < VOLUME_HOUR_EDGE_MS) hours.add(hourStart(targetMs) - HOUR_MS);
        if (hourStart(targetMs) + HOUR_MS - targetMs <= VOLUME_HOUR_EDGE_MS) hours.add(hourStart(targetMs) + HOUR_MS);
        let best: { stamp: string; ms: number } | null = null;
        for (const hour of hours) {
            let stamps: string[];
            try {
                stamps = await this.stampsIn(product, hour);
            } catch {
                continue;
            }
            for (const stamp of stamps) {
                const ms = timestampToDate(stamp).getTime();
                if (Math.abs(ms - targetMs) <= toleranceMs && (!best || Math.abs(ms - targetMs) < Math.abs(best.ms - targetMs))) best = { stamp, ms };
            }
        }
        return best;
    }

    /** The scan of `field` nearest `frameMs`, or null when none is within the allowed gap. */
    async scanFor(field: VolumeField, frameMs: number): Promise<ScanChoice | null> {
        const found = await this.nearest(anchorProductId(field), frameMs, VOLUME_MAX_SCAN_GAP_MS);
        return found ? { ...found, gapMs: Math.abs(found.ms - frameMs) } : null;
    }

    /** The newest scan of `field` in the hour of `nowMs` (or the one before it). */
    async latestScan(field: VolumeField, nowMs: number): Promise<ScanChoice | null> {
        for (const hour of [hourStart(nowMs), hourStart(nowMs) - HOUR_MS]) {
            let stamps: string[];
            try {
                stamps = await this.stampsIn(anchorProductId(field), hour);
            } catch {
                continue;
            }
            const last = stamps.at(-1);
            if (last) {
                const ms = timestampToDate(last).getTime();
                return { stamp: last, ms, gapMs: Math.abs(nowMs - ms) };
            }
        }
        return null;
    }

    /** A level's own stamp near the anchor stamp, for levels that do not share it. */
    async levelStamp(productId: string, anchorStamp: string): Promise<string | null> {
        const found = await this.nearest(productId, timestampToDate(anchorStamp).getTime(), VOLUME_LEVEL_STAMP_TOLERANCE_MS);
        return found?.stamp ?? null;
    }
}
