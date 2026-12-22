/**
 * Scheduling pieces shared by the MRMS, GOES and model tile pipelines: the
 * subscriber bookkeeping for failed tiles, priority-ordered job selection, the
 * once-per-animation-frame flush, and the worker pool with its job queue.
 *
 * Neutral on purpose: it imports nothing (see tests/shared-neutral-modules.test.mjs).
 */

/** A request's view of its outstanding tiles. */
interface TileSubscriber<TPending> {
    pendings: Set<TPending>;
    remaining: number;
}

/** One tile some request is waiting on. */
interface PendingTile<TKey, TSub> {
    id: string;
    key: TKey;
    subs: Set<TSub>;
}

type SubOf<TPending> = TPending extends PendingTile<unknown, infer TSub> ? TSub : never;

/**
 * Drop `failed` from `index` and from each subscriber, then report every
 * affected subscriber once with the keys it lost.
 */
export function failPendingTiles<TPending extends PendingTile<unknown, TileSubscriber<TPending>>>(
    failed: readonly TPending[],
    index: Map<string, TPending>,
    report: (sub: SubOf<TPending>, keys: TPending['key'][]) => void,
): void {
    const bySub = new Map<SubOf<TPending>, TPending['key'][]>();
    for (const pending of failed) {
        index.delete(pending.id);
        for (const sub of pending.subs as Set<SubOf<TPending> & TileSubscriber<TPending>>) {
            sub.pendings.delete(pending);
            sub.remaining--;
            const list = bySub.get(sub);
            if (list) list.push(pending.key); else bySub.set(sub, [pending.key]);
        }
    }
    for (const [sub, keys] of bySub) report(sub, keys);
}

/** The most urgent subscriber of any tile in a job. */
export function jobPriority<TSub extends { priority: number }>(pendings: Iterable<{ subs: Set<TSub> }>): number {
    let best = Infinity;
    for (const p of pendings) for (const sub of p.subs) best = Math.min(best, sub.priority);
    return best;
}

/** Remove and return the queued job with the lowest priority, oldest first among equals. */
export function takeNextJob<TJob extends { seq: number }>(queue: TJob[], priorityOf: (job: TJob) => number): TJob | undefined {
    if (queue.length === 0) return undefined;
    let bestIndex = 0, best = Infinity;
    queue.forEach((job, index) => {
        const priority = priorityOf(job);
        if (priority < best || (priority === best && job.seq < queue[bestIndex].seq)) { best = priority; bestIndex = index; }
    });
    return queue.splice(bestIndex, 1)[0];
}

/** Run `callback` on the next animation frame (a macrotask where there is none, as in tests and workers). */
export function nextAnimationFrame(callback: () => void): void {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => callback());
    else setTimeout(callback, 0);
}

/** A decode worker as a tile pipeline sees it (a `Worker`, or a stand-in in tests). */
export interface TileWorkerLike<TRequest, TResponse> {
    postMessage(message: TRequest, transfer?: Transferable[]): void;
    terminate(): void;
    onmessage: ((event: { data: TResponse }) => void) | null;
    onerror: ((event: { message?: string }) => void) | null;
}

/** One worker and the jobs it is running. */
export interface TileWorkerSlot<TWorker, TJob> {
    worker: TWorker;
    running: Set<TJob>;
}

/** What the pool needs of a job: the rest (its tiles' meaning, its message) is the pipeline's. */
interface TileWorkerJob<TSlot> {
    id: number;
    /** Order of creation: the oldest of equally urgent jobs starts first. */
    seq: number;
    attempt: number;
    retryHandle: unknown;
    /** The tiles still owed: a job with none left is not retried. */
    pendings: { readonly size: number };
    slot: TSlot | null;
}

interface TileWorkerPoolOptions<TWorker, TResponse, TJob> {
    createWorker: () => TWorker;
    workerCount: number;
    /** Jobs each worker runs at once. */
    jobsPerWorker: number;
    /** Send a new worker its configuration. */
    configure: (worker: TWorker) => void;
    onMessage: (message: TResponse) => void;
    /** The error a crashed worker reports when it gives none. */
    crashMessage: string;
    /** A worker crashed: drop anything else tied to it, before its jobs fail. */
    onCrash?: (slot: TileWorkerSlot<TWorker, TJob>, message: string) => void;
    /** A crashed worker's job, already taken off the pool: fail its tiles. */
    onLost: (job: TJob, message: string) => void;
    /** The pipeline's own pump, run when a retry is due or a worker crashed. */
    pump: () => void;
    disposed: () => boolean;
    /**
     * Start no job while one of a more urgent band (the whole part of its priority) runs: the scan on screen then has the
     * connection to itself, instead of sharing it with the frames loaded ahead.
     */
    urgentAlone?: boolean;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    maxRetries?: number;
    retryDelayMs?: number;
}

/**
 * The workers of a tile pipeline and its job queue: spawns workers up to the limit, starts the most
 * urgent queued job on a worker with a free place, retries a failed job after a growing delay, and
 * fails a crashed worker's jobs. The pipeline decides what a job is, how it is posted and how its
 * results are read.
 */
export class TileWorkerPool<
    TWorker extends TileWorkerLike<unknown, TResponse>,
    TResponse,
    TJob extends TileWorkerJob<TileWorkerSlot<TWorker, TJob>>,
> {
    slots: TileWorkerSlot<TWorker, TJob>[] = [];
    /** Jobs on a worker, by id. */
    readonly jobs = new Map<number, TJob>();
    /** Jobs waiting for a place, in no particular order. */
    readonly queue: TJob[] = [];
    private opts: TileWorkerPoolOptions<TWorker, TResponse, TJob>;

    constructor(options: TileWorkerPoolOptions<TWorker, TResponse, TJob>) {
        this.opts = options;
    }

    get runningJobs(): number { return this.slots.reduce((a, s) => a + s.running.size, 0); }
    get jobsPerWorker(): number { return Math.max(1, this.opts.jobsPerWorker); }
    get canSpawn(): boolean { return this.slots.length < Math.max(1, this.opts.workerCount); }

    /** Start queued jobs, most urgent first, while a worker has a free place (see `urgentAlone`). Empty jobs are dropped. */
    pump(priorityOf: (job: TJob) => number, start: (job: TJob, slot: TileWorkerSlot<TWorker, TJob>) => void): void {
        if (this.opts.disposed()) return;
        for (;;) {
            if (this.queue.length === 0) return;
            const slot = this.freeSlot();
            if (!slot) return;
            const job = takeNextJob(this.queue, priorityOf)!;
            if (job.pendings.size === 0) continue;
            if (this.opts.urgentAlone && this.runsMoreUrgent(priorityOf(job), priorityOf)) { this.queue.push(job); return; }
            start(job, slot);
        }
    }

    private runsMoreUrgent(priority: number, priorityOf: (job: TJob) => number): boolean {
        for (const job of this.jobs.values()) if (Math.floor(priorityOf(job)) < Math.floor(priority)) return true;
        return false;
    }

    /** The first worker with a free place, else a new one while under the limit. */
    freeSlot(): TileWorkerSlot<TWorker, TJob> | null {
        const free = this.slots.find((s) => s.running.size < this.jobsPerWorker);
        if (free) return free;
        if (!this.canSpawn) return null;
        return this.spawn();
    }

    spawn(): TileWorkerSlot<TWorker, TJob> {
        const worker = this.opts.createWorker();
        const slot: TileWorkerSlot<TWorker, TJob> = { worker, running: new Set() };
        worker.onmessage = (event) => this.opts.onMessage(event.data);
        worker.onerror = (event) => this.crash(slot, event.message ?? this.opts.crashMessage);
        this.opts.configure(worker);
        this.slots.push(slot);
        return slot;
    }

    /** Put a job on a worker. The pipeline then posts it. */
    assign(job: TJob, slot: TileWorkerSlot<TWorker, TJob>): void {
        job.slot = slot;
        slot.running.add(job);
        this.jobs.set(job.id, job);
    }

    /** Take a job off its worker and cancel its retry. */
    release(job: TJob): void {
        this.detach(job);
        this.clearRetry(job);
    }

    clearRetry(job: TJob): void {
        if (job.retryHandle !== null) { (this.opts.clearTimeout ?? clearTimeout)(job.retryHandle as never); job.retryHandle = null; }
    }

    /**
     * Requeue a failed job after `retryDelayMs` times its attempt, when the error is retryable, it has
     * tiles left and attempts remain. False when the pipeline should fail its tiles instead.
     */
    retryLater(job: TJob, retryable: boolean): boolean {
        const max = this.opts.maxRetries ?? 2;
        if (!(retryable && job.attempt < max && job.pendings.size > 0)) return false;
        job.attempt++;
        this.detach(job);
        const delay = (this.opts.retryDelayMs ?? 1000) * job.attempt;
        job.retryHandle = (this.opts.setTimeout ?? setTimeout)(() => {
            job.retryHandle = null;
            if (this.opts.disposed() || job.pendings.size === 0) return;
            this.queue.push(job);
            this.opts.pump();
        }, delay);
        return true;
    }

    /** Stop every worker. */
    dispose(): void {
        for (const slot of this.slots) slot.worker.terminate();
        this.slots = [];
    }

    private detach(job: TJob): void {
        job.slot?.running.delete(job);
        job.slot = null;
        this.jobs.delete(job.id);
    }

    private crash(slot: TileWorkerSlot<TWorker, TJob>, message: string): void {
        slot.worker.terminate();
        this.opts.onCrash?.(slot, message);
        this.slots = this.slots.filter((s) => s !== slot);
        for (const job of [...slot.running]) {
            job.slot = null;
            this.jobs.delete(job.id);
            this.opts.onLost(job, message);
        }
        this.opts.pump();
    }
}
