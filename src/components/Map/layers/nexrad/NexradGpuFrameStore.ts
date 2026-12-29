import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';
import { isStaleRevision } from '../../../../utils/nexrad/protocol.ts';
import type { CutField } from '@edgewarn/web-utils/nexrad';

/** What the store needs from the GPU side. The WebGL layer implements it; tests fake it. */
interface NexradTextureUploader<H> {
    upload(field: CutField): H;
    release(handle: H): void;
}

interface NexradStoredFrame<H> {
    key: string;
    handle: H;
    revision: number;
    provisional: boolean;
    elevationId: number;
    /** Geometry and scaling of the field the texture holds. */
    field: Omit<CutField, 'data' | 'azimuths' | 'azimuthLut'>;
    /** The radials' azimuths and their lookup: small enough to keep for every frame, so a readout can find its gate. */
    radials: Pick<CutField, 'azimuths' | 'azimuthLut'>;
    /** Raw codes and azimuths for readout. Held only for the shown frame. */
    cpu: Pick<CutField, 'data' | 'azimuths' | 'azimuthLut'> | null;
    bytes: number;
    lastUsed: number;
    pinned: boolean;
}

interface NexradPutResult {
    accepted: boolean;
    /** Frames evicted to make room. */
    evicted: string[];
}

/** GPU frame cache with a byte budget. Shown and next-to-show frames are pinned; the rest go out least-recently-used. */
export class NexradGpuFrameStore<H> {
    private readonly frames = new ExpiringMap<string, NexradStoredFrame<H>>({ onExpire: frame => {
        this.totalBytes -= frame.bytes;
        this.uploader.release(frame.handle);
        if (this.shownKey === frame.key) this.shownKey = null;
        this.onExpire?.(frame.key);
    } });
    private readonly uploader: NexradTextureUploader<H>;
    private readonly budgetBytes: number;
    private readonly now: () => number;
    private readonly onExpire?: (key: string) => void;
    private clock = 0;
    private shownKey: string | null = null;
    private cpuKeys = new Set<string>();
    private totalBytes = 0;

    constructor(options: { budgetBytes: number; uploader: NexradTextureUploader<H>; now?: () => number; onExpire?: (key: string) => void }) {
        this.uploader = options.uploader;
        this.onExpire = options.onExpire;
        this.budgetBytes = options.budgetBytes;
        this.now = options.now ?? (() => ++this.clock);
    }

    get bytes() {
        this.frames.prune();
        return this.totalBytes;
    }
    get size() {
        return this.frames.size;
    }
    keys(): string[] {
        return [...this.frames.keys()];
    }
    get(key: string): NexradStoredFrame<H> | undefined {
        const frame = this.frames.get(key);
        if (frame) frame.lastUsed = this.now();
        return frame;
    }
    peek(key: string): NexradStoredFrame<H> | undefined {
        return this.frames.get(key);
    }

    /**
     * Accept a revision. A revision older than the one held is rejected (S after D, an archive reload). The new
     * texture replaces the old one in a single step and the old one is released.
     */
    put(key: string, elevationId: number, revision: number, provisional: boolean, field: CutField): NexradPutResult {
        const held = this.frames.get(key);
        if (held && isStaleRevision(held.revision, revision)) return { accepted: false, evicted: [] };
        const { data, azimuths, azimuthLut, ...meta } = field;
        const handle = this.uploader.upload(field);
        const keepCpu = key === this.shownKey || this.cpuKeys.has(key);
        const frame: NexradStoredFrame<H> = {
            key, handle, revision, provisional, elevationId, field: meta, radials: { azimuths, azimuthLut },
            cpu: keepCpu ? { data, azimuths, azimuthLut } : null,
            bytes: data.byteLength + azimuthLut.byteLength,
            lastUsed: this.now(),
            pinned: held?.pinned ?? false,
        };
        this.frames.set(key, frame);
        this.totalBytes += frame.bytes;
        if (held) {
            this.totalBytes -= held.bytes;
            this.uploader.release(held.handle);
        }
        return { accepted: true, evicted: this.evict(key) };
    }

    pin(keys: Iterable<string>) {
        const wanted = new Set(keys);
        for (const [key, frame] of this.frames) frame.pinned = wanted.has(key);
    }

    /** Mark the frame on screen. Returns whether its CPU copy is available for readout. */
    setShown(key: string | null): boolean {
        this.shownKey = key;
        this.dropUnwantedCpu();
        const frame = key ? this.frames.get(key) : undefined;
        return !!frame?.cpu;
    }

    /** Frames besides the shown one that keep a CPU copy (the frame about to be shown). */
    holdCpu(keys: Iterable<string>) {
        this.cpuKeys = new Set(keys);
        this.dropUnwantedCpu();
    }

    private dropUnwantedCpu() {
        for (const frame of this.frames.values()) {
            if (frame.cpu && frame.key !== this.shownKey && !this.cpuKeys.has(frame.key)) frame.cpu = null;
        }
    }

    /** Give the shown frame its CPU copy (a reload after setShown found none). */
    attachCpu(key: string, field: CutField) {
        const frame = this.frames.get(key);
        if (frame && (key === this.shownKey || this.cpuKeys.has(key))) frame.cpu = { data: field.data, azimuths: field.azimuths, azimuthLut: field.azimuthLut };
    }

    delete(key: string) {
        const frame = this.frames.get(key);
        if (!frame) return;
        this.frames.delete(key);
        this.totalBytes -= frame.bytes;
        this.uploader.release(frame.handle);
        if (this.shownKey === key) this.shownKey = null;
    }

    clear() {
        for (const key of [...this.frames.keys()]) this.delete(key);
        this.shownKey = null;
    }

    private evict(justAdded: string): string[] {
        const evicted: string[] = [];
        while (this.totalBytes > this.budgetBytes) {
            let oldest: NexradStoredFrame<H> | null = null;
            for (const frame of this.frames.values()) {
                if (frame.pinned || frame.key === justAdded || frame.key === this.shownKey) continue;
                if (!oldest || frame.lastUsed < oldest.lastUsed) oldest = frame;
            }
            if (!oldest) break;
            evicted.push(oldest.key);
            this.delete(oldest.key);
        }
        return evicted;
    }
}
