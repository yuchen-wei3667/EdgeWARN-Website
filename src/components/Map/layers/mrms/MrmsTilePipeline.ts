import { mrmsUrl } from '@edgewarn/web-utils/mrms';
import { mrmsSourceDir, PRECIP_TYPE_INPUTS, PRECIP_TYPE_PRODUCT, precipFlagStamps } from '@/utils/mrms/precipType';
import { tileId } from '@/utils/mrms/protocol';
import type { MrmsRequest, MrmsResponse, TileKey, TileMessage, WireGridInfo } from '@/utils/mrms/protocol';
import type { PoolMode } from '@/utils/mrms/tiling/types';
import { ResidentTileCache } from '../tiles/ResidentTileCache';
import { failPendingTiles, jobPriority, nextAnimationFrame, TileWorkerPool } from '../tiles/tileJobs';
import type { TileWorkerLike, TileWorkerSlot } from '../tiles/tileJobs';

/** Lower numbers run first. Fractions order jobs inside a band (for example, distance from centre). */
export const MRMS_PRIORITY = { visible: 0, ring: 1, prefetch: 2, background: 3 } as const;

export type MrmsWorkerLike = TileWorkerLike<MrmsRequest, MrmsResponse>;

export interface PipelineTile {
    product: string;
    timestamp: string;
    key: TileKey;
    grid: WireGridInfo;
    /** Width and height include the 1-texel halo. */
    width: number;
    height: number;
    codeBits: 8 | 16 | 32;
    base: number;
    /** CPU copy for tooltip sampling. Null once dropped (uploaded and not pinned). */
    data: ArrayBuffer | null;
    /** Resident bytes, counted against the GPU budget whether or not the CPU copy is kept. */
    bytes: number;
    pinned: boolean;
    lastUsed: number;
}

interface TileHandlers {
    onTile?: (tile: PipelineTile) => void;
    onError?: (keys: TileKey[], message: string, retryable: boolean) => void;
}

interface TileRequest {
    product: string;
    timestamp: string;
    tiles: TileKey[];
    pool: PoolMode;
    sentinels: number[];
    priority: number;
}

export interface Subscription {
    cancel(): void;
    /** Resolves when every requested tile has arrived, failed or been cancelled. */
    readonly settled: Promise<void>;
}

interface PipelineOptions {
    createWorker: () => MrmsWorkerLike;
    workerCount: number;
    gpuTileBytes: number;
    gzCacheBytes: number;
    gzCacheMaxAgeMs: number;
    /** Runs `flush` once per animation frame so near-simultaneous requests share one pass. */
    schedule?: (callback: () => void) => void;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    now?: () => number;
    urlFor?: (product: string, timestamp: string) => string;
    maxRetries?: number;
    retryDelayMs?: number;
}

interface Sub {
    handlers: TileHandlers;
    pendings: Set<Pending>;
    remaining: number;
    priority: number;
    resolve: () => void;
    done: boolean;
}

interface Pending {
    id: string;
    product: string;
    timestamp: string;
    key: TileKey;
    pool: PoolMode;
    sentinels: number[];
    subs: Set<Sub>;
    state: 'queued' | 'in-job' | 'extending';
    job: Job | null;
    /** A running job that already refused this tile, so extending it again would loop. */
    rejectedBy: number | null;
}

interface Job {
    id: number;
    product: string;
    timestamp: string;
    pool: PoolMode;
    sentinels: number[];
    pendings: Map<string, Pending>;
    slot: WorkerSlot | null;
    attempt: number;
    seq: number;
    retryHandle: unknown;
}

/** A worker runs one pass at a time. */
type WorkerSlot = TileWorkerSlot<MrmsWorkerLike, Job>;

/** A derived product reads its reflectivity input's file. */
const defaultUrlFor = (product: string, timestamp: string) => mrmsUrl(mrmsSourceDir(product), timestamp);

const frameKey = (product: string, timestamp: string) => `${product}|${timestamp}`;
const jobGroupKey = (p: { product: string; timestamp: string; pool: PoolMode; sentinels: number[] }) =>
    `${p.product}|${p.timestamp}|${p.pool}|${p.sentinels.join(',')}`;

/**
 * Main-thread scheduler for MRMS tile decodes. Dedupes tiles across requests, coalesces requests
 * for the same file into one pass (extending a running pass when its rows have not passed yet),
 * orders work by priority across a small worker pool, cancels work nobody wants, and keeps decoded
 * tiles under a byte budget with the current frame pinned.
 */
export class MrmsTilePipeline {
    stats = {
        jobsStarted: 0, jobsCancelled: 0, dedupeHits: 0, cacheHits: 0, extended: 0, extendRejected: 0,
        tilesReceived: 0, tilesDropped: 0, evicted: 0, errors: 0, retries: 0,
    };

    private opts: PipelineOptions;
    private workers: TileWorkerPool<MrmsWorkerLike, MrmsResponse, Job>;
    private cache = new ResidentTileCache<PipelineTile>();
    private pendings = new Map<string, Pending>();
    private queuedPendings = new Set<Pending>();
    private extensions = new Map<number, { job: Job; pendings: Pending[] }>();
    private subs = new Set<Sub>();
    private pinnedFrames = new Set<string>();
    private nextJobId = 1;
    private nextSeq = 1;
    private flushScheduled = false;
    private disposed = false;
    generation = 0;

    constructor(options: PipelineOptions) {
        this.opts = options;
        this.workers = new TileWorkerPool({
            createWorker: options.createWorker,
            workerCount: options.workerCount,
            jobsPerWorker: 1,
            configure: (worker) => worker.postMessage({ type: 'config', gzCacheBytes: this.opts.gzCacheBytes, gzCacheMaxAgeMs: this.opts.gzCacheMaxAgeMs }),
            onMessage: (message) => this.onMessage(message),
            crashMessage: 'MRMS worker crashed',
            onLost: (job, message) => this.failPendings([...job.pendings.values()], message, false),
            pump: () => this.pump(),
            disposed: () => this.disposed,
            urgentAlone: true,
            setTimeout: options.setTimeout,
            clearTimeout: options.clearTimeout,
            maxRetries: options.maxRetries,
            retryDelayMs: options.retryDelayMs,
        });
    }

    get residentBytes(): number { return this.cache.residentBytes; }
    get queueDepth(): number { return this.workers.queue.length + this.queuedPendings.size; }
    get runningJobs(): number { return this.workers.runningJobs; }

    /** Tiles removed by the budget. The renderer deletes the matching textures. */
    onEvict(listener: (tile: PipelineTile) => void): () => void {
        return this.cache.onEvict(listener);
    }

    get(product: string, timestamp: string, key: TileKey): PipelineTile | undefined {
        const tile = this.cache.tiles.get(this.tileKey(product, timestamp, key));
        if (tile) tile.lastUsed = this.now();
        return tile;
    }

    has(product: string, timestamp: string, key: TileKey): boolean {
        return this.cache.tiles.has(this.tileKey(product, timestamp, key));
    }

    request(request: TileRequest, handlers: TileHandlers = {}): Subscription {
        let resolve!: () => void;
        const settled = new Promise<void>((r) => { resolve = r; });
        const sub: Sub = { handlers, pendings: new Set(), remaining: 0, priority: request.priority, resolve, done: false };
        if (this.disposed) { sub.done = true; resolve(); return { cancel() {}, settled }; }
        this.subs.add(sub);

        for (const key of request.tiles) {
            const tk = this.tileKey(request.product, request.timestamp, key);
            const resident = this.cache.tiles.get(tk);
            if (resident) {
                resident.lastUsed = this.now();
                this.stats.cacheHits++;
                continue;
            }
            let pending = this.pendings.get(tk);
            if (pending) {
                this.stats.dedupeHits++;
            } else {
                pending = {
                    id: tk, product: request.product, timestamp: request.timestamp, key, pool: request.pool,
                    sentinels: request.sentinels, subs: new Set(), state: 'queued', job: null, rejectedBy: null,
                };
                this.pendings.set(tk, pending);
                this.queuedPendings.add(pending);
            }
            pending.subs.add(sub);
            sub.pendings.add(pending);
            sub.remaining++;
        }
        if (sub.remaining === 0) this.finishSub(sub);
        else this.scheduleFlush();
        this.pump();
        return { cancel: () => this.cancelSub(sub), settled };
    }

    /** Pin every tile of a frame (current frame: never evicted, CPU copies kept). */
    setPinned(product: string, timestamp: string, pinned: boolean): void {
        const fk = frameKey(product, timestamp);
        if (pinned) this.pinnedFrames.add(fk); else this.pinnedFrames.delete(fk);
        for (const tile of this.cache.tiles.values()) {
            if (tile.product === product && tile.timestamp === timestamp) {
                tile.pinned = pinned;
                if (!pinned) tile.data = null; // the GPU copy stays, the tooltip copy goes
            }
        }
        if (!pinned) this.enforceBudget();
    }

    /** The renderer has uploaded the tile: drop its CPU copy unless the frame is pinned. */
    markUploaded(tile: PipelineTile): void {
        if (!tile.pinned) tile.data = null;
    }

    /** Forget a frame's tiles outright (for example when a product is toggled off). */
    dropFrame(product: string, timestamp: string): void {
        for (const [tk, tile] of [...this.cache.tiles]) {
            if (tile.product === product && tile.timestamp === timestamp) this.cache.remove(tk, tile, true);
        }
        this.pinnedFrames.delete(frameKey(product, timestamp));
    }

    /** Forget every resident tile of a product (its layer was removed, so the GPU copies are gone). */
    dropProduct(product: string): void {
        for (const [tk, tile] of [...this.cache.tiles]) {
            if (tile.product === product) this.cache.remove(tk, tile, false);
        }
        for (const fk of [...this.pinnedFrames]) if (fk.startsWith(`${product}|`)) this.pinnedFrames.delete(fk);
    }

    /** Cancel everything and bump the generation. Results of older jobs are dropped on arrival. */
    invalidate(): void {
        this.generation++;
        for (const sub of [...this.subs]) this.cancelSub(sub);
    }

    dispose(): void {
        this.disposed = true;
        this.invalidate();
        this.workers.dispose();
        this.cache.clear();
    }

    // --- internals -------------------------------------------------------------------------

    private now(): number { return (this.opts.now ?? (() => Date.now()))(); }
    private tileKey(product: string, timestamp: string, key: TileKey): string { return `${product}|${timestamp}|${tileId(key)}`; }

    private scheduleFlush(): void {
        if (this.flushScheduled) return;
        this.flushScheduled = true;
        const schedule = this.opts.schedule ?? nextAnimationFrame;
        schedule(() => { this.flushScheduled = false; this.flush(); });
    }

    /** Turn queued tiles into jobs: join a queued pass, extend a running one, or start a new one. */
    flush(): void {
        if (this.disposed) return;
        const groups = new Map<string, Pending[]>();
        for (const pending of this.queuedPendings) {
            const gk = jobGroupKey(pending);
            const list = groups.get(gk);
            if (list) list.push(pending); else groups.set(gk, [pending]);
        }
        this.queuedPendings.clear();

        for (const group of groups.values()) {
            const first = group[0];
            const queuedJob = this.workers.queue.find((j) => jobGroupKey(j) === jobGroupKey(first));
            if (queuedJob) {
                for (const p of group) this.attach(queuedJob, p);
                continue;
            }
            const running = [...this.workers.jobs.values()].find((j) => j.slot && jobGroupKey(j) === jobGroupKey(first));
            const extendable = running ? group.filter((p) => p.rejectedBy !== running.id) : [];
            const rest = running ? group.filter((p) => p.rejectedBy === running.id) : group;
            if (running && extendable.length) {
                const seq = this.nextSeq++;
                this.extensions.set(seq, { job: running, pendings: extendable });
                for (const p of extendable) p.state = 'extending';
                running.slot!.worker.postMessage({ type: 'extend', jobId: running.id, seq, tiles: extendable.map((p) => p.key) });
            }
            if (rest.length) {
                const job = this.newJob(first);
                for (const p of rest) this.attach(job, p);
                this.workers.queue.push(job);
            }
        }
        this.pump();
    }

    private newJob(like: { product: string; timestamp: string; pool: PoolMode; sentinels: number[] }): Job {
        return {
            id: this.nextJobId++, product: like.product, timestamp: like.timestamp, pool: like.pool, sentinels: like.sentinels,
            pendings: new Map(), slot: null, attempt: 0, seq: this.nextSeq++, retryHandle: null,
        };
    }

    private attach(job: Job, pending: Pending): void {
        pending.state = 'in-job';
        pending.job = job;
        job.pendings.set(pending.id, pending);
    }

    private pump(): void {
        this.workers.pump((j) => jobPriority(j.pendings.values()), (job, slot) => this.start(job, slot));
    }

    private start(job: Job, slot: WorkerSlot): void {
        this.workers.assign(job, slot);
        this.stats.jobsStarted++;
        const urlFor = this.opts.urlFor ?? defaultUrlFor;
        const url = urlFor(job.product, job.timestamp);
        const precipFlagUrls = job.product === PRECIP_TYPE_PRODUCT
            ? precipFlagStamps(job.timestamp).map((stamp) => urlFor(PRECIP_TYPE_INPUTS.flag, stamp))
            : undefined;
        slot.worker.postMessage({
            type: 'decode', jobId: job.id, url, product: job.product, timestamp: job.timestamp,
            tiles: [...job.pendings.values()].map((p) => p.key), pool: job.pool, sentinels: job.sentinels,
            ...(precipFlagUrls ? { precipFlagUrls } : {}),
        });
    }

    private onMessage(message: MrmsResponse): void {
        if (this.disposed) return;
        if (message.type === 'extended') return this.onExtended(message.jobId, message.seq, message.accepted, message.rejected);
        if (message.type === 'window') return; // volume workers only; the map's decoder never receives these
        const job = this.workers.jobs.get(message.jobId);
        if (!job) { if (message.type === 'tile') this.stats.tilesDropped++; return; } // cancelled or stale generation
        if (message.type === 'tile') return this.onTile(job, message);
        if (message.type === 'done') return this.onDone(job);
        this.onJobError(job, message.message, message.retryable);
    }

    private onTile(job: Job, message: TileMessage): void {
        const id = `${job.product}|${job.timestamp}|${tileId(message.key)}`;
        const pending = job.pendings.get(id);
        if (!pending || pending.job !== job) { this.stats.tilesDropped++; return; }
        job.pendings.delete(id);
        this.pendings.delete(id);
        const pinned = this.pinnedFrames.has(frameKey(job.product, job.timestamp));
        const tile: PipelineTile = {
            product: job.product, timestamp: job.timestamp, key: message.key, grid: message.grid,
            width: message.width, height: message.height, codeBits: message.codeBits, base: message.base,
            data: message.data, bytes: message.data.byteLength, pinned, lastUsed: this.now(),
        };
        this.cache.add(id, tile);
        this.stats.tilesReceived++;
        for (const sub of [...pending.subs]) {
            sub.pendings.delete(pending);
            sub.remaining--;
            sub.handlers.onTile?.(tile);
            if (sub.remaining <= 0) this.finishSub(sub);
        }
        this.enforceBudget();
    }

    private onDone(job: Job): void {
        const leftovers = [...job.pendings.values()];
        this.workers.release(job);
        if (leftovers.length) this.failPendings(leftovers, 'MRMS decode ended before all tiles were produced', true);
        this.pump();
    }

    private onJobError(job: Job, message: string, retryable: boolean): void {
        if (this.workers.retryLater(job, retryable)) {
            this.stats.retries++;
            this.pump();
            return;
        }
        const failed = [...job.pendings.values()];
        this.workers.release(job);
        this.failPendings(failed, message, retryable);
        this.pump();
    }

    private onExtended(jobId: number, seq: number, accepted: TileKey[], rejected: TileKey[]): void {
        const record = this.extensions.get(seq);
        if (!record) return;
        this.extensions.delete(seq);
        const { job, pendings } = record;
        const acceptedIds = new Set(accepted.map(tileId));
        const live = this.workers.jobs.get(jobId) === job;
        let requeued = false;
        for (const pending of pendings) {
            if (!this.pendings.has(pending.id) || pending.subs.size === 0) continue; // cancelled meanwhile
            if (live && acceptedIds.has(tileId(pending.key))) {
                this.stats.extended++;
                this.attach(job, pending);
            } else {
                this.stats.extendRejected++;
                pending.rejectedBy = jobId;
                pending.state = 'queued';
                pending.job = null;
                this.queuedPendings.add(pending);
                requeued = true;
            }
        }
        void rejected;
        if (requeued) this.scheduleFlush();
        // Everything the running job was extended with may have been cancelled in the meantime.
        if (live) this.cancelIfIdle(job);
    }

    private failPendings(pendings: Pending[], message: string, retryable: boolean): void {
        this.stats.errors += pendings.length ? 1 : 0;
        failPendingTiles(pendings, this.pendings, (sub, keys) => {
            sub.handlers.onError?.(keys, message, retryable);
            if (sub.remaining <= 0) this.finishSub(sub);
        });
    }

    private finishSub(sub: Sub): void {
        if (sub.done) return;
        sub.done = true;
        this.subs.delete(sub);
        sub.resolve();
    }

    private cancelSub(sub: Sub): void {
        if (sub.done) return;
        for (const pending of [...sub.pendings]) {
            pending.subs.delete(sub);
            if (pending.subs.size > 0) continue;
            this.pendings.delete(pending.id);
            this.queuedPendings.delete(pending);
            const job = pending.job;
            if (job) {
                job.pendings.delete(pending.id);
                if (job.slot) this.cancelIfIdle(job);
                else if (job.pendings.size === 0) this.dropQueuedJob(job);
            }
        }
        sub.pendings.clear();
        this.finishSub(sub);
    }

    private dropQueuedJob(job: Job): void {
        const index = this.workers.queue.indexOf(job);
        if (index >= 0) this.workers.queue.splice(index, 1);
        this.workers.release(job);
        this.stats.jobsCancelled++;
    }

    /** Stop a running pass once none of its tiles (including extensions in flight) has a consumer. */
    private cancelIfIdle(job: Job): void {
        if (job.pendings.size > 0) return;
        for (const record of this.extensions.values()) {
            if (record.job === job && record.pendings.some((p) => p.subs.size > 0)) return;
        }
        const slot = job.slot;
        if (!slot) return;
        slot.worker.postMessage({ type: 'cancel', jobId: job.id });
        this.stats.jobsCancelled++;
        this.workers.release(job);
        this.pump();
    }

    private enforceBudget(): void {
        this.stats.evicted += this.cache.enforceBudget(this.opts.gpuTileBytes);
    }
}
