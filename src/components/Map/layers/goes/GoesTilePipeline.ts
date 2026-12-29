import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';
import type { GoesRequest, GoesResponse, GoesTileKey, GoesTileMessage, GoesWireGrid } from '../../../../utils/goes/protocol.ts';
import { ResidentTileCache } from '../tiles/ResidentTileCache.ts';
import { failPendingTiles, jobPriority, nextAnimationFrame, TileWorkerPool } from '../tiles/tileJobs.ts';
import type { TileWorkerLike, TileWorkerSlot } from '../tiles/tileJobs.ts';
import { frameTileId } from '../../../../utils/helpers/tiles.ts';

/** Lower numbers run first. Fractions order jobs inside a band (for example, distance from centre). */
export const GOES_PRIORITY = { visible: 0, ring: 1, prefetch: 2, background: 3 } as const;

export type GoesWorkerLike = TileWorkerLike<GoesRequest, GoesResponse>;

/** Which file and variable a level reads, and how many levels its grid sits above the band's. */
export interface GoesSourceRef {
    url: string;
    size: number;
    variable: string;
    headBytes: number;
    shift: number;
    /** The worker keeps decoded tiles on disk. Off for a composite's components: it keeps its fused tiles instead. */
    persist: boolean;
}

export interface GoesPipelineTile {
    /** `<goesViewKey>|<timestamp>`: tiles of different satellites, sectors or scans never mix. */
    frame: string;
    /** In the band's pyramid. */
    key: GoesTileKey;
    /** The source file's own grid and packing. */
    grid: GoesWireGrid;
    shift: number;
    width: number;
    height: number;
    data: ArrayBuffer | null;
    bytes: number;
    pinned: boolean;
    lastUsed: number;
}

interface GoesTileHandlers {
    onTile?: (tile: GoesPipelineTile) => void;
    onError?: (keys: GoesTileKey[], message: string, retryable: boolean) => void;
}

interface GoesTileRequest {
    frame: string;
    /** Source for each requested level (levels may differ by source, e.g. the MCMIP switch). */
    source: (level: number) => GoesSourceRef;
    tiles: GoesTileKey[];
    priority: number;
}

export interface GoesSubscription {
    cancel(): void;
    readonly settled: Promise<void>;
}

interface GoesPipelineOptions {
    createWorker: () => GoesWorkerLike;
    workerCount: number;
    /** Jobs each worker runs at once (its band fetches overlap). */
    jobsPerWorker: number;
    gpuTileBytes: number;
    config: Omit<Extract<GoesRequest, { type: 'config' }>, 'type'>;
    schedule?: (callback: () => void) => void;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    now?: () => number;
    maxRetries?: number;
    retryDelayMs?: number;
}

interface Sub {
    handlers: GoesTileHandlers;
    pendings: Set<Pending>;
    remaining: number;
    priority: number;
    resolve: () => void;
    done: boolean;
}

interface Pending {
    id: string;
    frame: string;
    key: GoesTileKey;
    source: GoesSourceRef;
    subs: Set<Sub>;
    job: Job | null;
}

interface Job {
    id: number;
    /** Frame plus file, variable, level and tile row: one inflate pass serves every tile in it. */
    group: string;
    frame: string;
    source: GoesSourceRef;
    level: number;
    ty: number;
    pendings: Map<string, Pending>;
    slot: WorkerSlot | null;
    attempt: number;
    seq: number;
    retryHandle: unknown;
}

type WorkerSlot = TileWorkerSlot<GoesWorkerLike, Job>;

const jobGroupKey = (p: Pick<Pending, 'frame' | 'source' | 'key'>) => `${p.frame}|${p.source.url}|${p.source.variable}|${p.key.level}|${p.key.ty}`;

/**
 * Main-thread scheduler for GOES tile decodes. Dedupes tiles across requests, merges tiles of one tile
 * row of one file into one job (requests within an animation frame share it), orders jobs by priority
 * across the worker's fetch slots, cancels work nobody wants, answers grid-metadata queries, and keeps
 * decoded tiles under a byte budget with the current frame pinned. Shares only the neutral `tiles/`
 * helpers with the MRMS and model pipelines.
 */
export class GoesTilePipeline {
    stats = { jobsStarted: 0, jobsCancelled: 0, dedupeHits: 0, cacheHits: 0, tilesReceived: 0, tilesDropped: 0, evicted: 0, errors: 0, retries: 0 };

    private opts: GoesPipelineOptions;
    private workers: TileWorkerPool<GoesWorkerLike, GoesResponse, Job>;
    private cache = new ResidentTileCache<GoesPipelineTile>();
    private pendings = new Map<string, Pending>();
    private queuedPendings = new Set<Pending>();
    private subs = new Set<Sub>();
    private pinnedFrames = new Set<string>();
    private metas = new ExpiringMap<string, Promise<GoesWireGrid>>();
    private metaWaiters = new Map<number, { resolve: (g: GoesWireGrid) => void; reject: (e: Error) => void }>();
    private nextJobId = 1;
    private nextSeq = 1;
    private nextMetaId = 1;
    private flushScheduled = false;
    private disposed = false;

    constructor(options: GoesPipelineOptions) {
        this.opts = options;
        this.workers = new TileWorkerPool({
            createWorker: options.createWorker,
            workerCount: options.workerCount,
            jobsPerWorker: options.jobsPerWorker,
            configure: (worker) => worker.postMessage({ type: 'config', ...this.opts.config }),
            onMessage: (message) => this.onMessage(message),
            crashMessage: 'GOES worker crashed',
            onCrash: (_slot, message) => this.onWorkerCrash(message),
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
    /** Jobs started, newest last (for tests and stats). */
    readonly started: Array<{ frame: string; url: string; variable: string; level: number; ty: number; txs: number[] }> = [];

    onEvict(listener: (tile: GoesPipelineTile) => void): () => void {
        return this.cache.onEvict(listener);
    }

    get(frame: string, key: GoesTileKey): GoesPipelineTile | undefined {
        const tile = this.cache.tiles.get(frameTileId(frame, key));
        if (tile) tile.lastUsed = this.now();
        return tile;
    }

    has(frame: string, key: GoesTileKey): boolean {
        return this.cache.tiles.has(frameTileId(frame, key));
    }

    /**
     * The file's grid and packing (cached). Opening metadata costs 1-2 requests, so ask early. `gridOnly` when no tile
     * of the file is wanted, so that a small file is not read whole for its header.
     */
    meta(source: Omit<GoesSourceRef, 'shift' | 'persist'>, { gridOnly = false } = {}): Promise<GoesWireGrid> {
        const id = `${source.url}|${source.variable}`;
        let p = this.metas.get(id);
        if (p) return p;
        p = new Promise<GoesWireGrid>((resolve, reject) => {
            if (this.disposed) { reject(new Error('GOES pipeline disposed')); return; }
            const reqId = this.nextMetaId++;
            this.metaWaiters.set(reqId, { resolve, reject });
            const slot = this.workers.slots[0] ?? this.workers.spawn();
            slot.worker.postMessage({ type: 'meta', reqId, url: source.url, size: source.size, variable: source.variable, headBytes: source.headBytes, whole: !gridOnly });
        });
        p.catch(() => this.metas.delete(id));
        this.metas.set(id, p);
        return p;
    }

    /** Hand a fused composite tile to the worker to keep on disk (it deflates there, off this thread). */
    keep(key: string, data: ArrayBuffer, width: number, height: number): void {
        if (this.disposed) return;
        const slot = this.workers.slots[0] ?? this.workers.spawn();
        slot.worker.postMessage({ type: 'keep', key, data, width, height }, [data]);
    }

    request(request: GoesTileRequest, handlers: GoesTileHandlers = {}): GoesSubscription {
        let resolve!: () => void;
        const settled = new Promise<void>((r) => { resolve = r; });
        const sub: Sub = { handlers, pendings: new Set(), remaining: 0, priority: request.priority, resolve, done: false };
        if (this.disposed) { sub.done = true; resolve(); return { cancel() {}, settled }; }
        this.subs.add(sub);
        for (const key of request.tiles) {
            const tk = frameTileId(request.frame, key);
            const resident = this.cache.tiles.get(tk);
            if (resident) { resident.lastUsed = this.now(); this.stats.cacheHits++; continue; }
            let pending = this.pendings.get(tk);
            if (pending) {
                this.stats.dedupeHits++;
            } else {
                pending = { id: tk, frame: request.frame, key, source: request.source(key.level), subs: new Set(), job: null };
                this.pendings.set(tk, pending);
                this.queuedPendings.add(pending);
            }
            pending.subs.add(sub);
            sub.pendings.add(pending);
            sub.remaining++;
        }
        if (sub.remaining === 0) this.finishSub(sub);
        else this.scheduleFlush();
        return { cancel: () => this.cancelSub(sub), settled };
    }

    setPinned(frame: string, pinned: boolean): void {
        if (pinned) this.pinnedFrames.add(frame); else this.pinnedFrames.delete(frame);
        for (const tile of this.cache.tiles.values()) if (tile.frame === frame) tile.pinned = pinned;
        if (!pinned) this.enforceBudget();
    }

    /** The renderer uploaded the tile: drop the CPU copy. */
    markUploaded(tile: GoesPipelineTile): void {
        tile.data = null;
    }

    /** Forget every tile whose frame starts with `prefix` (a band, a sector, or one frame), telling listeners. */
    dropFrames(prefix: string): void {
        for (const [tk, tile] of [...this.cache.tiles]) if (tile.frame.startsWith(prefix)) this.cache.remove(tk, tile, true);
        for (const f of [...this.pinnedFrames]) if (f.startsWith(prefix)) this.pinnedFrames.delete(f);
    }

    /** Forget one tile without telling listeners: its consumer fused it into a texture of its own. */
    drop(frame: string, key: GoesTileKey): void {
        const tk = frameTileId(frame, key);
        const tile = this.cache.tiles.get(tk);
        if (tile) this.cache.remove(tk, tile, false);
    }

    dispose(): void {
        this.disposed = true;
        for (const sub of [...this.subs]) this.cancelSub(sub);
        this.workers.dispose();
        for (const w of this.metaWaiters.values()) w.reject(new Error('GOES pipeline disposed'));
        this.metaWaiters.clear();
        this.cache.clear();
    }

    // --- internals -------------------------------------------------------------------------

    private now(): number { return (this.opts.now ?? (() => Date.now()))(); }

    private scheduleFlush(): void {
        if (this.flushScheduled) return;
        this.flushScheduled = true;
        const schedule = this.opts.schedule ?? nextAnimationFrame;
        schedule(() => { this.flushScheduled = false; this.flush(); });
    }

    /** Turn queued tiles into jobs: join a queued job for the same row, else start a new one. */
    flush(): void {
        if (this.disposed) return;
        for (const pending of this.queuedPendings) {
            const group = jobGroupKey(pending);
            let job = this.workers.queue.find((j) => j.group === group);
            if (!job) {
                job = {
                    id: this.nextJobId++, group, frame: pending.frame, source: pending.source, level: pending.key.level - pending.source.shift,
                    ty: pending.key.ty, pendings: new Map(), slot: null, attempt: 0, seq: this.nextSeq++, retryHandle: null,
                };
                this.workers.queue.push(job);
            }
            pending.job = job;
            job.pendings.set(pending.id, pending);
        }
        this.queuedPendings.clear();
        this.pump();
    }

    private pump(): void {
        this.workers.pump((j) => jobPriority(j.pendings.values()), (job, slot) => this.start(job, slot));
    }

    private start(job: Job, slot: WorkerSlot): void {
        this.workers.assign(job, slot);
        this.stats.jobsStarted++;
        const txs = [...new Set([...job.pendings.values()].map((p) => p.key.tx))].sort((a, b) => a - b);
        this.started.push({ frame: job.frame, url: job.source.url, variable: job.source.variable, level: job.level, ty: job.ty, txs });
        if (this.started.length > 200) this.started.shift();
        slot.worker.postMessage({
            type: 'decode', jobId: job.id, url: job.source.url, size: job.source.size, variable: job.source.variable,
            headBytes: job.source.headBytes, level: job.level, ty: job.ty, txs, persist: job.source.persist,
        });
    }

    private onMessage(message: GoesResponse): void {
        if (this.disposed) return;
        if (message.type === 'meta') {
            const waiter = this.metaWaiters.get(message.reqId);
            this.metaWaiters.delete(message.reqId);
            if (!waiter) return;
            if (message.grid) waiter.resolve(message.grid); else waiter.reject(new Error(message.error ?? 'GOES metadata failed'));
            return;
        }
        const job = this.workers.jobs.get(message.jobId);
        if (!job) { if (message.type === 'tile') this.stats.tilesDropped++; return; } // cancelled
        if (message.type === 'tile') return this.onTile(job, message);
        if (message.type === 'done') return this.onDone(job);
        this.onJobError(job, message.message, message.retryable);
    }

    private onTile(job: Job, message: GoesTileMessage): void {
        const key: GoesTileKey = { level: message.key.level + job.source.shift, tx: message.key.tx, ty: message.key.ty };
        const id = frameTileId(job.frame, key);
        const pending = job.pendings.get(id);
        if (!pending || pending.job !== job) { this.stats.tilesDropped++; return; }
        job.pendings.delete(id);
        this.pendings.delete(id);
        const tile: GoesPipelineTile = {
            frame: job.frame, key, grid: message.grid, shift: job.source.shift, width: message.width, height: message.height,
            data: message.data, bytes: message.data.byteLength, pinned: this.pinnedFrames.has(job.frame), lastUsed: this.now(),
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
        if (leftovers.length) this.failPendings(leftovers, 'GOES decode ended before all tiles were produced', true);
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

    /** A crashed worker's metadata queries fail with it (promise callbacks run after its jobs fail). */
    private onWorkerCrash(message: string): void {
        for (const [reqId, waiter] of this.metaWaiters) { waiter.reject(new Error(message)); this.metaWaiters.delete(reqId); }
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
            if (!job) continue;
            job.pendings.delete(pending.id);
            if (job.pendings.size > 0) continue;
            if (job.slot) {
                // Nobody wants any tile of a running job: abort its fetch.
                job.slot.worker.postMessage({ type: 'cancel', jobId: job.id });
                this.stats.jobsCancelled++;
                this.workers.release(job);
            } else {
                const index = this.workers.queue.indexOf(job);
                if (index >= 0) this.workers.queue.splice(index, 1);
                this.workers.release(job);
                this.stats.jobsCancelled++;
            }
        }
        sub.pendings.clear();
        this.finishSub(sub);
        this.pump();
    }

    private enforceBudget(): void {
        this.stats.evicted += this.cache.enforceBudget(this.opts.gpuTileBytes);
    }
}
