import { MODEL_COARSEST_LEVEL, MODEL_LOOKAHEAD_JOB_CAP } from '../../../../config/models.ts';
import type { ComparisonJob } from '../../../../utils/models/compare/types.ts';
import { modelFrameId } from '../../../../utils/models/protocol.ts';
import type { ModelContoursMessage, ModelContourSet, ModelRequest, ModelResponse, ModelTaskMessage, ModelTileKey, ModelTileMessage } from '../../../../utils/models/protocol.ts';
import type { ModelLevelTask, ModelTaskResult } from '../../../../utils/models/levelTasks.ts';
import type { ModelGrid } from '@edgewarn/web-utils/grib2';
import type { ModelFieldFrame, ExceedThreshold, EnsembleProduct, ModelId } from '@edgewarn/web-utils/models';
import { ResidentTileCache } from '../tiles/ResidentTileCache.ts';
import { failPendingTiles, jobPriority, nextAnimationFrame, takeNextJob, TileWorkerPool } from '../tiles/tileJobs.ts';
import type { TileWorkerLike, TileWorkerSlot } from '../tiles/tileJobs.ts';
import { frameTileId } from '../../../../utils/helpers/tiles.ts';

/** Frame descriptions kept for the readout and status line, oldest dropped first. */
const MODEL_FRAME_INFO_LIMIT = 512;

/** Lower numbers run first. Fractions order jobs inside a band (for example, distance from centre). */
export const MODEL_PRIORITY = { visible: 0, coarse: 0.5, ring: 1, prefetch: 2, background: 3 } as const;

/**
 * Priority of a look-ahead frame by its position in the preload list: nearer steps first, and a step's contour
 * overlay right after its field, so steps interleave (F+04 field, F+04 isobars, F+05 field...).
 */
export function lookAheadPriority(index: number, isobars: boolean): number {
    return MODEL_PRIORITY.prefetch + Math.min(0.9, index / 100) + (isobars ? 0.005 : 0);
}

export type ModelWorkerLike = TileWorkerLike<ModelRequest, ModelResponse>;

/**
 * One (dataset, field, run, valid time) the layer can draw. `minutes` is the offset from the cycle, so
 * a 15-minute dataset addresses quarter-hour valid times and an hourly one whole hours.
 */
export interface ModelFrameRef {
    model: ModelId;
    product: EnsembleProduct;
    fieldId: string;
    initMs: number;
    minutes: number;
    /** Ensemble member (0 = control) for the `member` product. */
    member?: number;
    /** Exceedance threshold, stored units, for the `exceed` product. */
    threshold?: ExceedThreshold;
    /** The storm a hurricane model reads, such as `22e`. */
    storm?: string;
    /** Set on a derived frame: the operands the worker reads and combines. `model` is then the reference dataset. */
    compare?: ComparisonJob;
}

export interface ModelPipelineTile {
    /** `model|fieldId|initMs|minutes|product`. */
    frame: string;
    key: ModelTileKey;
    grid: ModelGrid;
    width: number;
    height: number;
    channels: 1 | 2;
    /** float16 bits; kept while the frame is pinned (for value readout), else dropped after upload. */
    data: ArrayBuffer | null;
    bytes: number;
    pinned: boolean;
    /** The renderer has a texture of it. */
    uploaded: boolean;
    lastUsed: number;
}

interface ModelTileHandlers {
    onTile?: (tile: ModelPipelineTile) => void;
    /** A `contourLevel` request's result. */
    onContours?: (set: ModelContourSet) => void;
    /** A `task` request's result. */
    onTask?: (result: ModelTaskResult) => void;
    /** `missing` means the run, hour or field is not published: retrying will not help yet. */
    onError?: (keys: ModelTileKey[], message: string, missing: boolean) => void;
}

interface ModelTileRequest {
    frame: ModelFrameRef;
    tiles: ModelTileKey[];
    priority: number;
    /** Re-decode resident tiles whose CPU copy was dropped (value readout needs it). */
    needData?: boolean;
    /** Analysis also needs source provenance; re-decode if its bounded metadata cache has expired. */
    needFrameInfo?: boolean;
    /**
     * Contour the frame at this level in the worker instead of decoding tiles (`tiles` and `needData` are ignored).
     * The result reaches `onContours` and is not kept here: the caller keeps it.
     */
    contourLevel?: number;
    /** With `contourLevel`: the spacing of the lines in display units, in place of the field's own. */
    contourInterval?: number;
    /**
     * Run a task on the frame's full-resolution level in the worker instead of decoding tiles. `key` says what the task is
     * (its box or area), so requests for the same frame and key share one job. The result reaches `onTask` and is not kept here.
     */
    task?: { key: string; run: ModelLevelTask };
}

export interface ModelSubscription {
    cancel(): void;
    readonly settled: Promise<void>;
}

interface ModelPipelineOptions {
    createWorker: () => ModelWorkerLike;
    workerCount: number;
    /** Jobs each worker runs at once (their fetches overlap). */
    jobsPerWorker: number;
    gpuTileBytes: number;
    /** CPU copies of uploaded tiles kept for retained frames (see `ModelBudgets.readoutTileBytes`); 0 keeps only the pinned frame's. */
    readoutTileBytes?: number;
    config: Omit<Extract<ModelRequest, { type: 'config' }>, 'type'>;
    schedule?: (callback: () => void) => void;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    now?: () => number;
    maxRetries?: number;
    retryDelayMs?: number;
}

interface Sub {
    handlers: ModelTileHandlers;
    pendings: Set<Pending>;
    remaining: number;
    priority: number;
    resolve: () => void;
    done: boolean;
}

interface Pending {
    id: string;
    frame: string;
    ref: ModelFrameRef;
    key: ModelTileKey;
    /** The frame's contours at `key.level`, not a tile. */
    contour: boolean;
    /** The contours' spacing, when the request named one. */
    contourInterval?: number;
    /** A task on the frame's level, not a tile. */
    task?: ModelLevelTask;
    subs: Set<Sub>;
    job: Job | null;
}

interface Job {
    id: number;
    /** Frame plus level: one decode serves every tile of the level. */
    group: string;
    ref: ModelFrameRef;
    frame: string;
    level: number;
    /** A contour job: one pending, answered by a `contours` message. */
    contour: boolean;
    contourInterval?: number;
    /** A task job: one pending, answered by a `task` message. */
    task?: ModelLevelTask;
    pendings: Map<string, Pending>;
    slot: WorkerSlot | null;
    attempt: number;
    /** Started as look-ahead work, which counts against the cap. */
    lookAhead: boolean;
    seq: number;
    retryHandle: unknown;
}

type WorkerSlot = TileWorkerSlot<ModelWorkerLike, Job>;

/**
 * Main-thread scheduler for model tile decodes. Dedupes tiles across requests, merges every tile of
 * one frame and level into one job (one GRIB decode), orders jobs by priority, cancels work nobody
 * wants, and keeps decoded tiles under a byte budget with pinned frames exempt. Shares only the
 * neutral `tiles/` helpers with the MRMS and GOES pipelines.
 */
export class ModelTilePipeline {
    stats = { jobsStarted: 0, jobsCancelled: 0, dedupeHits: 0, cacheHits: 0, tilesReceived: 0, tilesDropped: 0, evicted: 0, errors: 0, retries: 0, bytesFetched: 0 };
    /** Jobs started, newest last (for tests and stats). */
    readonly started: Array<{ frame: string; level: number; tiles: string[] }> = [];

    private opts: ModelPipelineOptions;
    private workers: TileWorkerPool<ModelWorkerLike, ModelResponse, Job>;
    /** Keep a frame's resolutions in one worker so they can share pending source reads. */
    private frameWorkers = new Map<string, WorkerSlot>();
    private cache = new ResidentTileCache<ModelPipelineTile>();
    private pendings = new Map<string, Pending>();
    private queuedPendings = new Set<Pending>();
    private subs = new Set<Sub>();
    private pinnedFrames = new Set<string>();
    private pinOwners = new Map<string, Set<unknown>>();
    private retainedFrames = new Map<unknown, Set<string>>();
    private frameInfos = new Map<string, ModelFieldFrame>();
    private frameInfoListeners = new Set<(frame: string, info: ModelFieldFrame) => void>();
    private loadingListeners = new Set<(frame: string, message: string) => void>();
    /** Keep each resolution's progress separate instead of letting worker messages overwrite it. */
    private frameLoading = new Map<string, Map<number, { level: number; message: string }>>();
    private progressListeners = new Set<(frame: string, done: number, total: number) => void>();
    private nextJobId = 1;
    private nextSeq = 1;
    private flushScheduled = false;
    private disposed = false;

    constructor(options: ModelPipelineOptions) {
        this.opts = options;
        this.workers = new TileWorkerPool({
            createWorker: options.createWorker,
            workerCount: options.workerCount,
            jobsPerWorker: options.jobsPerWorker,
            configure: (worker) => worker.postMessage({ type: 'config', ...this.opts.config }),
            onMessage: (message) => this.onMessage(message),
            crashMessage: 'Model worker crashed',
            onCrash: (slot) => {
                for (const [frame, owner] of this.frameWorkers) if (owner === slot) this.frameWorkers.delete(frame);
            },
            onLost: (job, message) => this.failPendings([...job.pendings.values()], message, false),
            pump: () => this.pump(),
            disposed: () => this.disposed,
            setTimeout: options.setTimeout,
            clearTimeout: options.clearTimeout,
            maxRetries: options.maxRetries,
            retryDelayMs: options.retryDelayMs,
        });
    }

    get residentBytes(): number { return this.cache.residentBytes; }
    get queueDepth(): number { return this.workers.queue.length + this.queuedPendings.size; }
    get runningJobs(): number { return this.workers.runningJobs; }

    /** Start the first worker before any job, so its script loads while the page is still finding a run and making its map. */
    warm(): void {
        if (!this.disposed && this.workers.slots.length === 0 && this.workers.canSpawn) this.workers.spawn();
    }

    onEvict(listener: (tile: ModelPipelineTile) => void): () => void {
        return this.cache.onEvict(listener);
    }

    /** What the latest decode of a frame produced (grid, vertical, units, the byte ranges read); undefined until one finishes. */
    frameInfo(frame: string): ModelFieldFrame | undefined {
        return this.frameInfos.get(frame);
    }

    /** Called with a frame's id and description each time a decode of it finishes. Returns the unsubscribe. */
    onFrameInfo(listener: (frame: string, info: ModelFieldFrame) => void): () => void {
        this.frameInfoListeners.add(listener);
        return () => { this.frameInfoListeners.delete(listener); };
    }

    /** Called with a frame's id as a computed product reads its members (`done` of `total`). Returns the unsubscribe. */
    onProgress(listener: (frame: string, done: number, total: number) => void): () => void {
        this.progressListeners.add(listener);
        return () => { this.progressListeners.delete(listener); };
    }

    onLoading(listener: (frame: string, message: string) => void): () => void {
        this.loadingListeners.add(listener);
        return () => { this.loadingListeners.delete(listener); };
    }

    get(frame: string, key: ModelTileKey): ModelPipelineTile | undefined {
        const tile = this.cache.tiles.get(frameTileId(frame, key));
        if (tile) tile.lastUsed = this.now();
        return tile;
    }

    has(frame: string, key: ModelTileKey): boolean {
        return this.cache.tiles.has(frameTileId(frame, key));
    }

    /** Every resident tile of a frame. */
    tilesOf(frame: string): ModelPipelineTile[] {
        const out: ModelPipelineTile[] = [];
        for (const tile of this.cache.tiles.values()) if (tile.frame === frame) out.push(tile);
        return out;
    }

    request(request: ModelTileRequest, handlers: ModelTileHandlers = {}): ModelSubscription {
        let resolve!: () => void;
        const settled = new Promise<void>((r) => { resolve = r; });
        const sub: Sub = { handlers, pendings: new Set(), remaining: 0, priority: request.priority, resolve, done: false };
        if (this.disposed) { sub.done = true; resolve(); return { cancel() {}, settled }; }
        const frame = modelFrameId(request.frame);
        this.subs.add(sub);
        const interval = request.contourInterval;
        const want = (id: string, key: ModelTileKey, contour: boolean, task?: ModelLevelTask) => {
            let pending = this.pendings.get(id);
            if (pending) {
                this.stats.dedupeHits++;
            } else {
                pending = {
                    id, frame, ref: request.frame, key, contour, ...(task ? { task } : {}),
                    ...(contour && interval !== undefined ? { contourInterval: interval } : {}), subs: new Set(), job: null,
                };
                this.pendings.set(id, pending);
                this.queuedPendings.add(pending);
            }
            pending.subs.add(sub);
            sub.pendings.add(pending);
            sub.remaining++;
        };
        if (request.task) {
            want(`${frame}|task:${request.task.key}`, { level: 0, tx: 0, ty: 0 }, false, request.task.run);
        } else if (request.contourLevel !== undefined) {
            want(`${frame}|contours@${request.contourLevel}${interval !== undefined ? `~${interval}` : ''}`, { level: request.contourLevel, tx: 0, ty: 0 }, true);
        } else for (const key of request.tiles) {
            const tk = frameTileId(frame, key);
            const resident = this.cache.tiles.get(tk);
            if (resident && (resident.data || !request.needData) && (!request.needFrameInfo || this.frameInfos.has(frame))) {
                resident.lastUsed = this.now();
                this.stats.cacheHits++;
                if (resident.data) handlers.onTile?.(resident);
                continue;
            }
            want(tk, key, false);
        }
        if (sub.remaining === 0) this.finishSub(sub);
        else this.scheduleFlush();
        return { cancel: () => this.cancelSub(sub), settled };
    }

    setRetained(owner: unknown, frames: readonly string[]): void {
        this.retainedFrames.set(owner, new Set(frames));
        this.dropUnretainedData();
    }

    releaseOwner(owner: unknown): void {
        this.retainedFrames.delete(owner);
        for (const frame of [...this.pinOwners.keys()]) this.setPinned(frame, false, owner);
        this.dropUnretainedData();
    }

    private isRetained(frame: string): boolean {
        for (const frames of this.retainedFrames.values()) if (frames.has(frame)) return true;
        return false;
    }

    /**
     * Whether an uploaded tile keeps its CPU copy: always for the pinned (shown) frame, and for a frame a layer retains
     * (its preload) while there is a readout budget, so stepping onto that frame needs no second decode for the readout.
     */
    private keepsData(tile: ModelPipelineTile): boolean {
        return tile.pinned || ((this.opts.readoutTileBytes ?? 0) > 0 && this.isRetained(tile.frame));
    }

    /** Frames no layer retains any longer give up the CPU copies of their uploaded tiles. */
    private dropUnretainedData(): void {
        for (const tile of this.cache.tiles.values()) if (tile.data && tile.uploaded && !this.keepsData(tile)) tile.data = null;
        this.enforceReadoutBudget();
    }

    /** Over the readout budget: the least recently used retained frames give up their CPU copies, a whole frame at a time. */
    private enforceReadoutBudget(): void {
        const budget = this.opts.readoutTileBytes ?? 0;
        if (budget <= 0) return;
        const frames = new Map<string, { tiles: ModelPipelineTile[]; bytes: number; lastUsed: number }>();
        let held = 0;
        for (const tile of this.cache.tiles.values()) {
            if (!tile.data || !tile.uploaded || tile.pinned) continue;
            let entry = frames.get(tile.frame);
            if (!entry) frames.set(tile.frame, entry = { tiles: [], bytes: 0, lastUsed: 0 });
            entry.tiles.push(tile);
            entry.bytes += tile.data.byteLength;
            entry.lastUsed = Math.max(entry.lastUsed, tile.lastUsed);
            held += tile.data.byteLength;
        }
        if (held <= budget) return;
        for (const entry of [...frames.values()].sort((a, b) => a.lastUsed - b.lastUsed)) {
            if (held <= budget) break;
            for (const tile of entry.tiles) tile.data = null;
            held -= entry.bytes;
        }
    }

    setPinned(frame: string, pinned: boolean, owner: unknown = this): void {
        const owners = this.pinOwners.get(frame) ?? new Set<unknown>();
        if (pinned) owners.add(owner); else owners.delete(owner);
        if (owners.size) this.pinOwners.set(frame, owners); else this.pinOwners.delete(frame);
        pinned = owners.size > 0;
        if (pinned) this.pinnedFrames.add(frame); else this.pinnedFrames.delete(frame);
        for (const tile of this.cache.tiles.values()) {
            if (tile.frame !== frame) continue;
            tile.pinned = pinned;
            // The pinned (shown) hour keeps CPU copies for readout, and retained hours within the readout budget.
            if (!pinned && tile.uploaded && !this.keepsData(tile)) tile.data = null;
        }
        if (!pinned) { this.enforceBudget(); this.enforceReadoutBudget(); }
    }

    isPinned(frame: string): boolean {
        return this.pinnedFrames.has(frame);
    }

    /** The renderer uploaded the tile: drop the CPU copy unless the frame keeps it for readout (`keepsData`). */
    markUploaded(tile: ModelPipelineTile): void {
        const resident = this.cache.tiles.get(frameTileId(tile.frame, tile.key));
        if (resident) {
            resident.uploaded = true;
            if (!this.keepsData(resident)) resident.data = null;
        }
        tile.uploaded = true;
        if (tile !== resident || !this.keepsData(tile)) tile.data = null;
        if (resident?.data && !resident.pinned) this.enforceReadoutBudget();
    }

    /** Forget every tile whose frame starts with `prefix` (a field, a field and run, or one frame), telling listeners. */
    dropFrames(prefix: string): void {
        const retained = (frame: string) => [...this.retainedFrames.values()].some(frames => frames.has(frame));
        for (const [tk, tile] of [...this.cache.tiles]) if (tile.frame.startsWith(prefix) && !retained(tile.frame)) this.cache.remove(tk, tile, true);
        for (const f of [...this.pinnedFrames]) if (f.startsWith(prefix) && !retained(f)) { this.pinnedFrames.delete(f); this.pinOwners.delete(f); }
        for (const f of [...this.frameInfos.keys()]) if (f.startsWith(prefix) && !retained(f)) this.frameInfos.delete(f);
    }

    dispose(): void {
        this.disposed = true;
        for (const sub of [...this.subs]) this.cancelSub(sub);
        this.workers.dispose();
        this.frameWorkers.clear();
        this.cache.clear();
        this.retainedFrames.clear();
        this.pinOwners.clear();
        this.pinnedFrames.clear();
        this.frameLoading.clear();
    }

    // --- internals -------------------------------------------------------------------------

    private now(): number { return (this.opts.now ?? (() => Date.now()))(); }

    private scheduleFlush(): void {
        if (this.flushScheduled) return;
        this.flushScheduled = true;
        const schedule = this.opts.schedule ?? nextAnimationFrame;
        schedule(() => { this.flushScheduled = false; this.flush(); });
    }

    /** Turn queued tiles into jobs: join a queued job for the same frame and level, else start a new one. */
    flush(): void {
        if (this.disposed) return;
        const queued = new Map(this.workers.queue.map((j) => [j.group, j]));
        for (const pending of this.queuedPendings) {
            const group = pending.task || pending.contour ? pending.id : `${pending.frame}|${pending.key.level}`;
            let job = queued.get(group);
            if (!job) {
                job = {
                    id: this.nextJobId++, group, ref: pending.ref, frame: pending.frame, level: pending.key.level, contour: pending.contour,
                    ...(pending.contourInterval !== undefined ? { contourInterval: pending.contourInterval } : {}),
                    ...(pending.task ? { task: pending.task } : {}),
                    pendings: new Map(), slot: null, attempt: 0, lookAhead: false, seq: this.nextSeq++, retryHandle: null,
                };
                this.workers.queue.push(job);
                queued.set(group, job);
            }
            pending.job = job;
            job.pendings.set(pending.id, pending);
        }
        this.queuedPendings.clear();
        this.pump();
    }

    private pump(): void {
        if (this.disposed) return;
        for (;;) {
            const queue = this.workers.queue;
            if (queue.length === 0) return;
            // Running jobs cannot be preempted. Look-ahead keeps running, but only up to a cap in all workers
            // together; the places left over are for a cursor frame's jobs.
            const eligible = queue.filter(job => {
                const owner = this.frameWorkers.get(job.frame);
                return !owner || owner.running.size < this.workers.jobsPerWorker;
            });
            // The next job is the most urgent one; if that is look-ahead and the cap is reached, so is every other one.
            const job = takeNextJob(eligible, (j) => jobPriority(j.pendings.values()));
            if (!job) return;
            const lookAhead = jobPriority(job.pendings.values()) >= MODEL_PRIORITY.prefetch;
            if (lookAhead && this.lookAheadRunning() >= this.lookAheadCap()) return;
            const place = this.peekSlot(job.frame, lookAhead);
            if (!place) return;
            const slot = place === 'spawn' ? this.workers.spawn() : place;
            queue.splice(queue.indexOf(job), 1);
            if (job.pendings.size === 0) continue;
            this.start(job, slot);
        }
    }

    /** Look-ahead jobs that may run at once, in every worker: at most MODEL_LOOKAHEAD_JOB_CAP, and never every place. */
    private lookAheadCap(): number {
        const places = Math.max(1, this.opts.workerCount) * this.workers.jobsPerWorker;
        return Math.max(1, Math.min(MODEL_LOOKAHEAD_JOB_CAP, places - 1));
    }

    private lookAheadRunning(): number {
        let n = 0;
        for (const slot of this.workers.slots) for (const job of slot.running) if (job.lookAhead) n++;
        return n;
    }

    /**
     * The place a job of `frame` would start on: its worker, else by kind. A cursor frame takes the worker with the
     * most free places (its jobs share one worker); look-ahead packs onto the fullest worker with room, so the
     * emptier ones stay free for the cursor frame.
     */
    private peekSlot(frame: string, lookAhead = false): WorkerSlot | 'spawn' | null {
        const per = this.workers.jobsPerWorker;
        const owner = this.frameWorkers.get(frame);
        if (owner) return owner.running.size < per ? owner : null;
        const open = this.workers.slots.filter((s) => s.running.size < per);
        const canSpawn = this.workers.canSpawn;
        if (lookAhead) {
            if (open.length) return open.reduce((a, b) => (b.running.size > a.running.size ? b : a));
            return canSpawn ? 'spawn' : null;
        }
        const emptiest = open.reduce<WorkerSlot | null>((a, b) => (!a || b.running.size < a.running.size ? b : a), null);
        if (canSpawn && (!emptiest || emptiest.running.size > 0)) return 'spawn';
        return emptiest;
    }

    private start(job: Job, slot: WorkerSlot): void {
        this.frameWorkers.set(job.frame, slot);
        job.lookAhead = jobPriority(job.pendings.values()) >= MODEL_PRIORITY.prefetch;
        this.workers.assign(job, slot);
        this.stats.jobsStarted++;
        const tiles = job.contour || job.task ? [] : [...job.pendings.values()].map((p) => ({ tx: p.key.tx, ty: p.key.ty }));
        this.started.push({ frame: job.frame, level: job.level, tiles: tiles.map((t) => `${t.tx},${t.ty}`) });
        if (this.started.length > 200) this.started.shift();
        slot.worker.postMessage({
            type: 'decode', jobId: job.id, model: job.ref.model, product: job.ref.product,
            fieldId: job.ref.fieldId, initMs: job.ref.initMs, minutes: job.ref.minutes, level: job.level, tiles,
            priority: jobPriority(job.pendings.values()),
            ...(job.contour ? { contour: true } : {}),
            ...(job.contourInterval !== undefined ? { contourInterval: job.contourInterval } : {}),
            ...(job.task ? { task: job.task } : {}),
            ...(job.ref.member != null ? { member: job.ref.member } : {}),
            ...(job.ref.threshold ? { threshold: job.ref.threshold } : {}),
            ...(job.ref.storm ? { storm: job.ref.storm } : {}),
            ...(job.ref.compare ? { compare: job.ref.compare } : {}),
        });
    }

    private release(job: Job, completed = false): void {
        this.workers.release(job);
        if (![...this.workers.jobs.values(), ...this.workers.queue].some(other => other.frame === job.frame)
            && ![...this.queuedPendings].some(pending => pending.frame === job.frame)) {
            this.frameLoading.delete(job.frame);
            this.frameWorkers.delete(job.frame);
        } else {
            const entries = this.frameLoading.get(job.frame);
            if (completed) entries?.set(job.id, { level: job.level, message: 'Ready for rendering' });
            else entries?.delete(job.id);
            this.publishLoading(job.frame);
        }
    }

    private onMessage(message: ModelResponse): void {
        if (this.disposed) return;
        const job = this.workers.jobs.get(message.jobId);
        if (!job) { if (message.type === 'tile') this.stats.tilesDropped++; return; } // cancelled
        if (message.type === 'tile') return this.onTile(job, message);
        if (message.type === 'contours') return this.onContours(job, message);
        if (message.type === 'task') return this.onTask(job, message);
        if (message.type === 'done') {
            this.stats.bytesFetched += message.bytesFetched;
            if (message.frame) this.rememberFrameInfo(job.frame, message.frame);
            return this.onDone(job);
        }
        if (message.type === 'loading') {
            let entries = this.frameLoading.get(job.frame);
            if (!entries) this.frameLoading.set(job.frame, entries = new Map());
            for (const other of [...this.workers.jobs.values(), ...this.workers.queue]) {
                if (other.frame === job.frame && !entries.has(other.id)) {
                    entries.set(other.id, { level: other.level, message: 'Waiting to load' });
                }
            }
            entries.set(job.id, { level: job.level, message: message.message });
            this.publishLoading(job.frame);
            return;
        }
        if (message.type === 'progress') {
            for (const listener of [...this.progressListeners]) listener(job.frame, message.done, message.total);
            return;
        }
        this.onJobError(job, message.message, message.retryable, message.missing);
    }

    private publishLoading(frame: string): void {
        const entries = [...(this.frameLoading.get(frame)?.values() ?? [])].sort((a, b) => b.level - a.level);
        if (!entries.length) return;
        const text = entries.length === 1 ? entries[0].message : entries.map(({ level, message }) => {
            const label = level === MODEL_COARSEST_LEVEL ? 'Overview' : level === 0 ? 'Full detail' : 'Medium detail';
            return `${label}: ${message}`;
        }).join(' · ');
        for (const listener of [...this.loadingListeners]) listener(frame, text);
    }

    private onTile(job: Job, message: ModelTileMessage): void {
        const id = frameTileId(job.frame, message.key);
        const pending = job.pendings.get(id);
        if (!pending || pending.job !== job) { this.stats.tilesDropped++; return; }
        job.pendings.delete(id);
        this.pendings.delete(id);
        // A re-decode for readout replaces the resident record; its texture is already on the GPU.
        const previous = this.cache.tiles.get(id);
        const tile: ModelPipelineTile = {
            frame: job.frame, key: message.key, grid: message.grid, width: message.width, height: message.height, channels: message.channels,
            data: message.data, bytes: message.data.byteLength, pinned: this.pinnedFrames.has(job.frame), uploaded: previous?.uploaded ?? false,
            lastUsed: this.now(),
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

    /** A contour job's one result: hand it to every subscriber; nothing is cached here. */
    private onContours(job: Job, message: ModelContoursMessage): void {
        const set: ModelContourSet = { lines: message.lines, centers: message.centers };
        this.answerAll(job, (handlers) => handlers.onContours?.(set));
    }

    /** A task job's one result: hand it to every subscriber; nothing is cached here. */
    private onTask(job: Job, message: ModelTaskMessage): void {
        this.answerAll(job, (handlers) => handlers.onTask?.(message.result));
    }

    /** Settle every pending of a job that one message answers. */
    private answerAll(job: Job, answer: (handlers: ModelTileHandlers) => void): void {
        for (const pending of [...job.pendings.values()]) {
            job.pendings.delete(pending.id);
            this.pendings.delete(pending.id);
            for (const sub of [...pending.subs]) {
                sub.pendings.delete(pending);
                sub.remaining--;
                answer(sub.handlers);
                if (sub.remaining <= 0) this.finishSub(sub);
            }
        }
    }

    private rememberFrameInfo(frame: string, info: ModelFieldFrame): void {
        this.frameInfos.delete(frame);
        this.frameInfos.set(frame, info);
        while (this.frameInfos.size > MODEL_FRAME_INFO_LIMIT) this.frameInfos.delete(this.frameInfos.keys().next().value!);
        for (const listener of [...this.frameInfoListeners]) listener(frame, info);
    }

    private onDone(job: Job): void {
        const leftovers = [...job.pendings.values()];
        this.release(job, leftovers.length === 0);
        if (leftovers.length) this.failPendings(leftovers, 'Model decode ended before all tiles were produced', false);
        this.pump();
    }

    private onJobError(job: Job, message: string, retryable: boolean, missing: boolean): void {
        if (this.workers.retryLater(job, retryable)) {
            this.stats.retries++;
            this.pump();
            return;
        }
        const failed = [...job.pendings.values()];
        this.release(job);
        this.failPendings(failed, message, missing);
        this.pump();
    }

    private failPendings(pendings: Pending[], message: string, missing: boolean): void {
        this.stats.errors += pendings.length ? 1 : 0;
        failPendingTiles(pendings, this.pendings, (sub, keys) => {
            sub.handlers.onError?.(keys, message, missing);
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
                // Nobody wants any tile of a running job: stop its fetch and decode.
                job.slot.worker.postMessage({ type: 'cancel', jobId: job.id });
            } else {
                const index = this.workers.queue.indexOf(job);
                if (index >= 0) this.workers.queue.splice(index, 1);
            }
            this.release(job);
            this.stats.jobsCancelled++;
        }
        sub.pendings.clear();
        this.finishSub(sub);
        this.pump();
    }

    private enforceBudget(): void {
        this.stats.evicted += this.cache.enforceBudget(this.opts.gpuTileBytes);
    }
}
