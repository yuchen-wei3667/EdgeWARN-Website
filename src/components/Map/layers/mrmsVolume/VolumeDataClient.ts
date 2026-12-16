import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';
import {
    VOLUME_JOBS_PER_WORKER, VOLUME_MAX_IN_FLIGHT, VOLUME_REGION_CACHE_BYTES, VOLUME_RETRIES, VOLUME_RETRY_DELAY_MS,
    VOLUME_WORKER_COUNT, VOLUME_WORKER_IDLE_MS,
} from '../../../../config/mrmsVolume';
import { mrmsUrl } from '@edgewarn/web-utils/mrms';
import type { MrmsRequest, MrmsResponse } from '../../../../utils/mrms/protocol';
import { contains, rectCols, rectRows, sameRect, type GridRect } from '@edgewarn/web-utils/mrms';
import { loadOrder, volumeLevels, type VolumeField, type VolumeLevel } from '@edgewarn/web-utils/mrms';

export interface VolumeWorkerLike {
    postMessage(message: MrmsRequest, transfer?: Transferable[]): void;
    terminate(): void;
    onmessage: ((event: { data: MrmsResponse }) => void) | null;
    onerror: ((event: { message?: string }) => void) | null;
}

interface VolumeDataClientOptions {
    createWorker: () => VolumeWorkerLike;
    /** The other levels of a field may carry a different stamp; this finds it (null when there is none). */
    resolveLevelStamp?: (productId: string, anchorStamp: string) => Promise<string | null>;
    cacheBytes?: number;
    workerCount?: number;
    jobsPerWorker?: number;
    idleMs?: number;
    retryDelayMs?: number;
    setTimer?: (callback: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
}

/** One field's decoded rectangle over all its levels. */
export interface VolumeRegion {
    readonly id: number;
    readonly field: VolumeField;
    /** Anchor stamp the request asked for. */
    readonly scan: string;
    readonly rect: GridRect;
    readonly owner: string;
    readonly generation: number;
    readonly levels: readonly VolumeLevel[];
    /** Per level: values over the rect (row-major, NaN = no data), or null until loaded. */
    readonly data: Array<Float32Array | null>;
    /** Per level: stamp actually used. */
    readonly stamps: string[];
    /** Per level: true when no file exists for it. */
    readonly missing: boolean[];
    loaded: number;
    failed: number;
    error: string | null;
    done: boolean;
    cancelled: boolean;
    /** Bumped on every change, so views know to redraw. */
    version: number;
}

interface RegionRequest {
    field: VolumeField;
    scan: string;
    /** What the shape needs. A cached region that contains it is reused as is. */
    needed: GridRect;
    /** The rectangle to fetch when nothing cached covers `needed`. */
    padded: GridRect;
    /** Requests of one owner replace each other: a newer generation cancels older loading regions. */
    owner: string;
    generation: number;
}

interface Job {
    region: VolumeRegion;
    index: number;
    stamp: string;
    attempt: number;
    jobId: number;
    slot: Slot | null;
}

interface Slot { worker: VolumeWorkerLike; active: Set<number> }

const regionBytes = (r: VolumeRegion): number => r.data.reduce((sum, d) => sum + (d?.byteLength ?? 0), 0);
const NOT_FOUND = /HTTP 404/;

/**
 * Fetches 33-level regions through a small pool of volume workers: coarse levels first, a bounded number
 * of requests in flight, cancellation when a newer request replaces an older one, and an LRU of
 * decoded regions so redrawing inside a region needs no download and no decode.
 */
export class VolumeDataClient {
    private opts: Required<Pick<VolumeDataClientOptions, 'cacheBytes' | 'workerCount' | 'jobsPerWorker' | 'idleMs' | 'retryDelayMs'>> & VolumeDataClientOptions;
    private slots: Slot[] = [];
    private regions = new ExpiringMap<number, VolumeRegion>({ onExpire: region => this.discard(region) });
    private queue: Job[] = [];
    private running = new Map<number, Job>();
    private listeners = new Set<(region: VolumeRegion) => void>();
    private nextJob = 1;
    private nextRegion = 1;
    private idleTimer: unknown = null;
    private closed = false;
    stats = { jobsStarted: 0, jobsCancelled: 0, workersCreated: 0, workersTerminated: 0, peakInFlight: 0 };

    constructor(options: VolumeDataClientOptions) {
        this.opts = {
            cacheBytes: VOLUME_REGION_CACHE_BYTES,
            workerCount: VOLUME_WORKER_COUNT,
            jobsPerWorker: VOLUME_JOBS_PER_WORKER,
            idleMs: VOLUME_WORKER_IDLE_MS,
            retryDelayMs: VOLUME_RETRY_DELAY_MS,
            ...options,
        };
    }

    get inFlight(): number { return this.running.size; }
    get workerCount(): number { return this.slots.length; }
    get cachedBytes(): number { let n = 0; for (const r of this.regions.values()) n += regionBytes(r); return n; }
    get regionCount(): number { return this.regions.size; }

    subscribe(listener: (region: VolumeRegion) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** A cached or loading region of this field and scan that covers `needed`. */
    find(field: VolumeField, scan: string, needed: GridRect): VolumeRegion | null {
        let found: VolumeRegion | null = null;
        for (const r of this.regions.values()) {
            if (r.field === field && r.scan === scan && !r.cancelled && contains(r.rect, needed)) found = r;
        }
        if (found) { this.regions.touch(found.id); } // most recently used
        return found;
    }

    /** Returns the region that serves the request, starting its downloads when nothing cached covers it. */
    request(req: RegionRequest): VolumeRegion {
        this.closed = false;
        this.cancelIdle();
        const hit = this.find(req.field, req.scan, req.needed);
        if (hit) return hit;
        this.supersede(req.owner, req.generation);
        const levels = volumeLevels(req.field);
        const region: VolumeRegion = {
            id: this.nextRegion++, field: req.field, scan: req.scan, rect: req.padded, owner: req.owner, generation: req.generation,
            levels, data: levels.map(() => null), stamps: levels.map(() => req.scan), missing: levels.map(() => false),
            loaded: 0, failed: 0, error: null, done: false, cancelled: false, version: 0,
        };
        this.regions.set(region.id, region);
        for (const index of loadOrder(levels.map((l) => l.levelKm))) {
            this.queue.push({ region, index, stamp: req.scan, attempt: 0, jobId: 0, slot: null });
        }
        this.pump();
        this.evict(region);
        return region;
    }

    /** Cancels every loading region of an owner that is older than `generation`, and drops them. */
    private supersede(owner: string, generation: number): void {
        for (const r of [...this.regions.values()]) {
            if (r.owner === owner && r.generation < generation && !r.done) this.discard(r);
        }
    }

    private discard(region: VolumeRegion): void {
        region.cancelled = true;
        this.queue = this.queue.filter((job) => job.region !== region);
        for (const job of [...this.running.values()]) if (job.region === region) this.cancelJob(job);
        this.regions.delete(region.id);
    }

    private cancelJob(job: Job): void {
        this.running.delete(job.jobId);
        job.slot?.active.delete(job.jobId);
        job.slot?.worker.postMessage({ type: 'cancel', jobId: job.jobId });
        this.stats.jobsCancelled++;
    }

    private evict(keep: VolumeRegion): void {
        let total = this.cachedBytes;
        for (const r of this.regions.values()) {
            if (total <= this.opts.cacheBytes) break;
            if (r === keep || !r.done) continue;
            total -= regionBytes(r);
            r.cancelled = true;
            this.regions.delete(r.id);
        }
    }

    private slotFor(): Slot | null {
        let best: Slot | null = null;
        for (const slot of this.slots) if (slot.active.size < this.opts.jobsPerWorker && (!best || slot.active.size < best.active.size)) best = slot;
        if (best && best.active.size === 0) return best;
        if (this.slots.length < this.opts.workerCount) {
            const worker = this.opts.createWorker();
            const slot: Slot = { worker, active: new Set() };
            worker.onmessage = (event) => this.onMessage(event.data);
            worker.onerror = (event) => this.onWorkerError(slot, event.message ?? 'Volume worker failed');
            this.slots.push(slot);
            this.stats.workersCreated++;
            return slot;
        }
        return best;
    }

    private pump(): void {
        const limit = Math.min(VOLUME_MAX_IN_FLIGHT, this.opts.workerCount * this.opts.jobsPerWorker);
        while (this.queue.length > 0 && this.running.size < limit) {
            const slot = this.slotFor();
            if (!slot) return;
            const job = this.queue.shift()!;
            if (job.region.cancelled) continue;
            this.start(job, slot);
        }
    }

    private start(job: Job, slot: Slot): void {
        const { region, index } = job;
        const level = region.levels[index];
        job.jobId = this.nextJob++;
        job.slot = slot;
        this.running.set(job.jobId, job);
        slot.active.add(job.jobId);
        this.stats.jobsStarted++;
        this.stats.peakInFlight = Math.max(this.stats.peakInFlight, this.running.size);
        slot.worker.postMessage({
            type: 'window', jobId: job.jobId, url: mrmsUrl(level.productId, job.stamp),
            rows: [region.rect.r0, region.rect.r1], cols: [region.rect.c0, region.rect.c1],
            sentinels: level.product.sentinels,
        });
    }

    private onMessage(message: MrmsResponse): void {
        if (message.type === 'window') {
            const job = this.running.get(message.jobId);
            if (!job) return;
            const { region, index } = job;
            const expected = rectRows(region.rect) * rectCols(region.rect);
            const data = new Float32Array(message.data);
            if (data.length !== expected) return this.fail(job, 'Window size mismatch', false);
            region.data[index] = data;
            region.stamps[index] = job.stamp;
            region.loaded++;
            this.settle(job);
            this.evict(region);
            this.touch(region);
        } else if (message.type === 'error') {
            const job = this.running.get(message.jobId);
            if (job) this.fail(job, message.message, message.retryable);
        }
    }

    private onWorkerError(slot: Slot, message: string): void {
        for (const jobId of [...slot.active]) {
            const job = this.running.get(jobId);
            if (job) this.fail(job, message, false);
        }
    }

    /** A finished job frees its worker slot and lets the next one start. */
    private settle(job: Job): void {
        this.running.delete(job.jobId);
        job.slot?.active.delete(job.jobId);
        this.checkDone(job.region);
        this.pump();
    }

    private checkDone(region: VolumeRegion): void {
        if (!region.done && region.loaded + region.failed === region.levels.length && !region.cancelled) {
            region.done = true;
            if (region.failed === region.levels.length) region.error = 'No radar data for this scan';
        }
    }

    private touch(region: VolumeRegion): void {
        region.version++;
        for (const listener of this.listeners) listener(region);
    }

    private fail(job: Job, message: string, retryable: boolean): void {
        const { region, index } = job;
        this.running.delete(job.jobId);
        job.slot?.active.delete(job.jobId);
        if (region.cancelled) return this.pump();
        if (NOT_FOUND.test(message) && this.opts.resolveLevelStamp && job.attempt === 0) {
            const level = region.levels[index];
            const retry: Job = { ...job, attempt: 1, jobId: 0, slot: null };
            void this.opts.resolveLevelStamp(level.productId, region.scan).then((stamp) => {
                if (region.cancelled || this.closed) return;
                if (stamp && stamp !== job.stamp) { retry.stamp = stamp; this.queue.unshift(retry); this.pump(); } else this.giveUp(retry, message);
            }, () => this.giveUp(retry, message));
            return this.pump();
        }
        if (retryable && job.attempt < VOLUME_RETRIES) {
            const retry: Job = { ...job, attempt: job.attempt + 1, jobId: 0, slot: null };
            const set = this.opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
            set(() => { if (!region.cancelled && !this.closed) { this.queue.unshift(retry); this.pump(); } }, this.opts.retryDelayMs);
            return this.pump();
        }
        this.giveUp(job, message);
        this.pump();
    }

    private giveUp(job: Job, message: string): void {
        const { region, index } = job;
        if (region.cancelled || region.missing[index]) return;
        region.missing[index] = true;
        region.failed++;
        if (!NOT_FOUND.test(message)) region.error = message;
        this.checkDone(region);
        this.touch(region);
    }

    /** Stops all downloads and drops cached regions; the workers stop after the idle delay. */
    release(): void {
        this.closed = true;
        for (const r of [...this.regions.values()]) this.discard(r);
        this.queue = [];
        this.cancelIdle();
        const set = this.opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
        this.idleTimer = set(() => this.dispose(), this.opts.idleMs);
    }

    /** Terminates the workers now. */
    dispose(): void {
        this.cancelIdle();
        for (const slot of this.slots) {
            slot.worker.terminate();
            this.stats.workersTerminated++;
        }
        this.slots = [];
        this.running.clear();
        this.queue = [];
    }

    private cancelIdle(): void {
        if (this.idleTimer === null) return;
        (this.opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(this.idleTimer);
        this.idleTimer = null;
    }

    /** True when a region of this exact rectangle is cached for the field and scan. */
    has(field: VolumeField, scan: string, rect: GridRect): boolean {
        for (const r of this.regions.values()) if (r.field === field && r.scan === scan && sameRect(r.rect, rect)) return true;
        return false;
    }
}
