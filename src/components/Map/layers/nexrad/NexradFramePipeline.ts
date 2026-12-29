import { isStaleRevision } from '../../../../utils/nexrad/protocol.ts';
import type {
    ElevationSummary, NexradJob, NexradJobSource, NexradWorkerMessage, NexradWorkerRequest,
} from '../../../../utils/nexrad/protocol.ts';
import { readsLevel3 } from '../../../../utils/nexrad/tdwrVolumes.ts';
import { frameMoment } from '../../../../utils/nexrad/velocity.ts';
import type { VelocityDerivation } from '../../../../utils/nexrad/velocity.ts';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';

/** Lower numbers run first. */
export const NEXRAD_PRIORITY = { shown: 0, neighbour: 1, viewport: 2, preload: 3 } as const;

export interface NexradWorkerLike {
    postMessage(message: NexradWorkerRequest): void;
    terminate(): void;
    onmessage: ((event: { data: NexradWorkerMessage }) => void) | null;
    onerror: ((event: { message?: string }) => void) | null;
}

type Revision = Extract<NexradWorkerMessage, { type: 'revision' }>;
type Progress = Extract<NexradWorkerMessage, { type: 'progress' }>;
type Partial = Extract<NexradWorkerMessage, { type: 'partial' }>;

export interface NexradFrameHandlers {
    onVcp?: (info: { volumeId: string; vcp: number; elevations: ElevationSummary[]; selected: number | null }) => void;
    onRevision?: (revision: Revision) => void;
    onIncomplete?: (info: { volumeId: string; elevationId: number; moment: string }) => void;
    onProgress?: (progress: Progress) => void;
    /** What has arrived of the cut being received (partial-sweep overlay). */
    onPartial?: (partial: Partial) => void;
    onDone?: (stats: { bytesRead: number; chunksRead: number }) => void;
    onError?: (message: string, unreadable: boolean) => void;
}

interface NexradFrameRequest {
    site: string;
    volume: NexradVolume;
    /** Moment code (REF, VEL, SW, ZDR, PHI, RHO). */
    moment: string;
    /** What the worker makes of a velocity cut (dealiased, azimuthal shear). */
    derive?: VelocityDerivation;
    /** Target nominal elevation angle. */
    angle: number;
    /**
     * Which scan of that tilt in the volume (SAILS), and the Level III key of its products when it is a repeat. A TDWR
     * sweep also names its product and elevation, so the worker reads that one file.
     */
    scan?: { occurrence: number; level3Scan?: string; level3Product?: string; elevationId?: number | null };
    priority: number;
    /** Ask for partial cuts while the volume is arriving. */
    partial?: boolean;
}

interface NexradVolumeRequest {
    site: string;
    volume: NexradVolume;
    /** Moment codes wanted (REF, ZDR, RHO); every elevation that carries one is read. */
    moments: string[];
    priority: number;
}

export interface NexradSubscription {
    cancel(): void;
}

interface NexradPipelineOptions {
    createWorker: () => NexradWorkerLike;
    workerCount: number;
}

/**
 * Where a volume's Level II data is: its archive file, else its chunks. A Level III volume carries these only when
 * they are known (the archive lags about 7 minutes), which is all the 3D tools and the moments Level III lacks can use.
 */
function levelTwoSourceOf(volume: NexradVolume, site: string): NexradJobSource | null {
    if (volume.archiveKey) return { kind: 'archive', key: volume.archiveKey };
    if (volume.chunks && volume.chunkId != null) {
        return { kind: 'chunks', site, id: volume.chunkId, chunks: volume.chunks, complete: volume.complete };
    }
    return null;
}

/** The source of `moment`'s frame: Level III where the volume has it, else Level II. Without a moment, Level II (every moment, every elevation). */
function jobSourceOf(volume: NexradVolume, site: string, moment?: string): NexradJobSource | null {
    if (moment !== undefined && readsLevel3(volume, moment)) return { kind: 'level3' };
    return levelTwoSourceOf(volume, site);
}

export const volumeKeyOf = (site: string, volumeId: string, moments: readonly string[]) => `${site}|${volumeId}|volume|${[...moments].sort().join('+')}`;

/**
 * One frame per scan: `occurrence` is which scan of the tilt in the volume (SAILS repeats are frames of their own), and
 * `moment` names what was made of a velocity cut too (`frameMoment`). A frame read from Level III has its own key, so it
 * replaces the Level II frame of the same scan.
 */
export const frameKeyOf = (site: string, volumeId: string, moment: string, angle: number, level3 = false, occurrence = 0) =>
    `${site}|${volumeId}|${moment}|${angle.toFixed(2)}${occurrence ? `#${occurrence}` : ''}${level3 ? '|L3' : ''}`;

/** Whether a frame key is of this product's frames (`frameMoment`) at this tilt, whatever the scan. */
export function isFrameOf(key: string, moment: string, angle: number): boolean {
    const [, , name, tilt = ''] = key.split('|');
    return name === moment && tilt.split('#')[0] === angle.toFixed(2);
}

/** Whether a frame was read from Level III. */
export const isLevel3Frame = (key: string): boolean => key.endsWith('|L3');

/** The scan a frame key belongs to, as `scanKeyOf` writes it (`volumeId#occurrence`). */
export function scanKeyOfFrame(key: string): string {
    const [, volumeId, , angle = ''] = key.split('|');
    return `${volumeId}#${Number(angle.split('#')[1] ?? 0)}`;
}

interface Entry {
    key: string;
    job: NexradJob;
    priority: number;
    seq: number;
    subs: Set<NexradFrameHandlers>;
    worker: WorkerSlot | null;
    /** Highest revision per `elevationId|moment` already delivered. */
    accepted: Map<string, number>;
    lastRevisions: Map<string, Revision>;
    done: boolean;
}

interface WorkerSlot {
    worker: NexradWorkerLike;
    running: Entry | null;
}

/**
 * Dedupes, prioritises and cancels frame jobs for the NEXRAD workers. A request for a frame that is already
 * queued or running joins it (and sees the revision it has already produced).
 */
export class NexradFramePipeline {
    private readonly slots: WorkerSlot[] = [];
    private readonly queue: Entry[] = [];
    private readonly byKey = new Map<string, Entry>();
    private readonly byJob = new Map<number, Entry>();
    private nextJobId = 1;
    private seq = 0;
    private readonly options: NexradPipelineOptions;
    private disposed = false;

    constructor(options: NexradPipelineOptions) {
        this.options = options;
    }

    get workerCount() {
        return this.slots.length;
    }
    get pending() {
        return this.queue.length + this.slots.filter((s) => s.running).length;
    }

    /** Add `handlers` to a running job for `key`, raising its priority if needed; null when there is none. */
    private joinExisting(key: string, priority: number, handlers: NexradFrameHandlers): NexradSubscription | null {
        const existing = this.byKey.get(key);
        if (!existing || existing.done) return null;
        existing.subs.add(handlers);
        if (priority < existing.priority) {
            existing.priority = priority;
            this.sortQueue();
        }
        for (const revision of existing.lastRevisions.values()) handlers.onRevision?.(revision);
        return this.subscription(existing, handlers);
    }

    /** The volume's data source, or null after reporting a fatal error to `handlers`. */
    private sourceOrFail(volume: NexradVolume, site: string, handlers: NexradFrameHandlers, moment?: string) {
        const source = jobSourceOf(volume, site, moment);
        if (!source) queueMicrotask(() => handlers.onError?.('This volume has no data source', true));
        return source;
    }

    request(request: NexradFrameRequest, handlers: NexradFrameHandlers): NexradSubscription {
        const occurrence = request.scan?.occurrence ?? 0;
        const key = frameKeyOf(request.site, request.volume.id, frameMoment(request.moment, request.derive), request.angle, readsLevel3(request.volume, request.moment), occurrence);
        const joined = this.joinExisting(key, request.priority, handlers);
        if (joined) return joined;
        const found = this.sourceOrFail(request.volume, request.site, handlers, request.moment);
        if (!found) return { cancel() {} };
        const { level3Scan, level3Product, elevationId } = request.scan ?? {};
        const source: NexradJobSource = found.kind !== 'level3' || !level3Scan ? found
            : level3Product ? { kind: 'level3-product', product: level3Product, scan: level3Scan, elevationId: elevationId ?? 0 }
                : { kind: 'level3', scan: level3Scan };
        const entry = this.enqueue(key, {
            jobId: this.nextJobId++, site: request.site, volumeId: request.volume.id, source,
            moments: [request.moment], derive: request.derive, elevation: { angle: request.angle, occurrence }, partial: request.partial,
        }, request.priority, handlers);
        return this.subscription(entry, handlers);
    }

    /**
     * Every elevation of one volume for the vertical profile and 3D tools. Revisions arrive per elevation as they are
     * received (`onRevision` carries `elevationId`), and `onDone` marks the last of them.
     */
    requestVolume(request: NexradVolumeRequest, handlers: NexradFrameHandlers): NexradSubscription {
        const key = volumeKeyOf(request.site, request.volume.id, request.moments);
        const joined = this.joinExisting(key, request.priority, handlers);
        if (joined) return joined;
        const source = this.sourceOrFail(request.volume, request.site, handlers);
        if (!source) return { cancel() {} };
        const entry = this.enqueue(key, {
            jobId: this.nextJobId++, site: request.site, volumeId: request.volume.id, source,
            moments: [...request.moments], elevation: { id: 0 }, allElevations: true,
        }, request.priority, handlers);
        return this.subscription(entry, handlers);
    }

    /**
     * Follow a live volume to its end for the Receiving state. A follower produces no frames and mostly waits
     * for chunks, so it runs beside the frame jobs instead of taking a worker slot.
     */
    follow(site: string, volume: NexradVolume, handlers: NexradFrameHandlers): NexradSubscription {
        const key = `${site}|${volume.id}|follow`;
        const existing = this.byKey.get(key);
        if (existing && !existing.done) {
            existing.subs.add(handlers);
            return this.subscription(existing, handlers);
        }
        const source = jobSourceOf(volume, site);
        if (!source || source.kind !== 'chunks') {
            queueMicrotask(() => handlers.onDone?.({ bytesRead: 0, chunksRead: 0 }));
            return { cancel() {} };
        }
        const entry: Entry = {
            key, job: { jobId: this.nextJobId++, site, volumeId: volume.id, source, follow: true, moments: [], elevation: { id: 0 } },
            priority: NEXRAD_PRIORITY.viewport, seq: this.seq++, subs: new Set([handlers]), worker: null,
            accepted: new Map(), lastRevisions: new Map(), done: false,
        };
        this.byKey.set(key, entry);
        this.byJob.set(entry.job.jobId, entry);
        this.ensureWorkers();
        const slot = this.slots[0];
        if (!slot) return this.subscription(entry, handlers);
        entry.worker = slot;
        slot.worker.postMessage({ type: 'job', job: entry.job });
        return this.subscription(entry, handlers);
    }

    /**
     * Read only the VCP of a volume: its elevations, without a frame. With `moment`, from the source that moment's frames
     * come from (Level III tilts for a finished volume), else from Level II.
     */
    probeVcp(site: string, volume: NexradVolume, priority: number, handlers: NexradFrameHandlers, moment?: string): NexradSubscription {
        const source = jobSourceOf(volume, site, moment);
        const key = `${site}|${volume.id}|vcp${source?.kind === 'level3' ? '|L3' : ''}`;
        const existing = this.byKey.get(key);
        if (existing && !existing.done) {
            existing.subs.add(handlers);
            return this.subscription(existing, handlers);
        }
        if (!source) {
            queueMicrotask(() => handlers.onError?.('This volume has no data source', true));
            return { cancel() {} };
        }
        const entry = this.enqueue(key, {
            jobId: this.nextJobId++, site, volumeId: volume.id, source, vcpOnly: true, moments: [], elevation: { id: 0 },
        }, priority, handlers);
        return this.subscription(entry, handlers);
    }

    /** Change a pending frame's priority (a frame moved under the playhead). */
    reprioritize(site: string, volumeId: string, moment: string, angle: number, priority: number, level3 = false) {
        const entry = this.byKey.get(frameKeyOf(site, volumeId, moment, angle, level3));
        if (!entry || entry.done || entry.worker) return;
        entry.priority = priority;
        this.sortQueue();
    }

    /** Cancel every job whose key is not in `wanted`. */
    keepOnly(wanted: ReadonlySet<string>) {
        for (const entry of [...this.byKey.values()]) {
            if (!entry.done && !wanted.has(entry.key)) this.abort(entry, false);
        }
        this.pump();
    }

    dispose() {
        this.disposed = true;
        for (const slot of this.slots) slot.worker.terminate();
        this.slots.length = 0;
        this.queue.length = 0;
        this.byKey.clear();
        this.byJob.clear();
    }

    private enqueue(key: string, job: NexradJob, priority: number, handlers: NexradFrameHandlers): Entry {
        const entry: Entry = {
            key, job, priority, seq: this.seq++, subs: new Set([handlers]), worker: null,
            accepted: new Map(), lastRevisions: new Map(), done: false,
        };
        this.byKey.set(key, entry);
        this.byJob.set(job.jobId, entry);
        this.queue.push(entry);
        this.sortQueue();
        this.pump();
        return entry;
    }

    private subscription(entry: Entry, handlers: NexradFrameHandlers): NexradSubscription {
        return {
            cancel: () => {
                entry.subs.delete(handlers);
                if (!entry.subs.size && !entry.done) this.abort(entry);
            },
        };
    }

    private sortQueue() {
        this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    }

    private ensureWorkers() {
        while (!this.disposed && this.slots.length < this.options.workerCount) {
            const worker = this.options.createWorker();
            const slot: WorkerSlot = { worker, running: null };
            worker.onmessage = (event) => this.handle(slot, event.data);
            worker.onerror = (event) => {
                const entry = slot.running;
                if (entry) this.finish(slot, entry, () => entry.subs.forEach((h) => h.onError?.(event.message ?? 'Worker failed', false)));
            };
            this.slots.push(slot);
        }
    }

    private pump() {
        if (this.disposed) return;
        this.ensureWorkers();
        for (const slot of this.slots) {
            if (slot.running || !this.queue.length) continue;
            const entry = this.queue.shift()!;
            entry.worker = slot;
            slot.running = entry;
            slot.worker.postMessage({ type: 'job', job: entry.job });
        }
    }

    private abort(entry: Entry, pump = true) {
        entry.done = true;
        const queued = this.queue.indexOf(entry);
        if (queued >= 0) this.queue.splice(queued, 1);
        if (entry.worker) {
            entry.worker.worker.postMessage({ type: 'cancel', jobId: entry.job.jobId });
            if (entry.worker.running === entry) entry.worker.running = null;
        }
        this.release(entry);
        if (pump) this.pump();
    }

    private release(entry: Entry) {
        this.byJob.delete(entry.job.jobId);
        if (this.byKey.get(entry.key) === entry) this.byKey.delete(entry.key);
    }

    private finish(slot: WorkerSlot, entry: Entry, notify: () => void) {
        entry.done = true;
        if (slot.running === entry) slot.running = null;
        this.release(entry);
        notify();
        this.pump();
    }

    private handle(slot: WorkerSlot, message: NexradWorkerMessage) {
        const entry = this.byJob.get(message.jobId);
        if (!entry || entry.done) return;
        const subs = [...entry.subs];
        switch (message.type) {
            case 'vcp':
                subs.forEach((h) => h.onVcp?.({ volumeId: message.volumeId, vcp: message.vcp, elevations: message.elevations, selected: message.selected }));
                break;
            case 'revision': {
                const slotKey = `${message.elevationId}|${message.moment}`;
                if (isStaleRevision(entry.accepted.get(slotKey), message.revision)) break;
                entry.accepted.set(slotKey, message.revision);
                entry.lastRevisions.set(slotKey, message);
                subs.forEach((h) => h.onRevision?.(message));
                break;
            }
            case 'partial':
                subs.forEach((h) => h.onPartial?.(message));
                break;
            case 'incomplete':
                subs.forEach((h) => h.onIncomplete?.({ volumeId: message.volumeId, elevationId: message.elevationId, moment: message.moment }));
                break;
            case 'progress':
                subs.forEach((h) => h.onProgress?.(message));
                break;
            case 'done':
                this.finish(slot, entry, () => subs.forEach((h) => h.onDone?.({ bytesRead: message.bytesRead, chunksRead: message.chunksRead })));
                break;
            case 'error':
                this.finish(slot, entry, () => subs.forEach((h) => h.onError?.(message.message, message.unreadable)));
                break;
        }
    }
}
