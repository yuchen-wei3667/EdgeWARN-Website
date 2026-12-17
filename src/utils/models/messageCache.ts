import { MODEL_MSG_CACHE_VERSION } from '../../config/models.ts';
import { MODEL_CACHE_WRITE_QUEUE } from '@edgewarn/web-utils/models';
import { ExpiringMap } from '../helpers/expiringMap.ts';
import { PersistentResponseCache, type ResponseCacheStorageLike } from '../helpers/persistentResponseCache.ts';
interface ModelMessageCacheOptions {
    memoryBytes: number;
    maxBytes: number;
    maxAgeMs: number;
    cacheName?: string;
    storage?: ResponseCacheStorageLike | null;
    now?: () => number;
}

const CACHE_PREFIX = 'model-msg-';

/**
 * Delete every stored model message cache (all versions), for a "clear stored data" control. Returns how
 * many caches were removed; 0 without Cache Storage. A running worker still holds its in-memory copies until
 * the page reloads.
 */
export async function clearModelCaches(storage: Pick<ResponseCacheStorageLike, 'keys' | 'delete'> | null = globalThis.caches ?? null): Promise<number> {
    if (!storage) return 0;
    let removed = 0;
    for (const name of await storage.keys()) {
        if (name.startsWith(CACHE_PREFIX) && await storage.delete(name)) removed++;
    }
    return removed;
}
const entryUrl = (key: string) => `https://model-msg.invalid/${encodeURIComponent(key)}`;

/** Compressed messages in a bounded memory LRU and shared, self-accounting disk cache. */
export class ModelMessageCache {
    private readonly disk: PersistentResponseCache;
    private readonly memory: ExpiringMap<string, Uint8Array>;
    private memoryUsed = 0;
    private pending: Array<{ key: string; bytes: Uint8Array; signal?: AbortSignal; priority: number }> = [];
    private draining: Promise<void> | null = null;
    stats = { memoryHits: 0, diskHits: 0, misses: 0, puts: 0, evictions: 0, droppedWrites: 0 };
    private readonly opts: ModelMessageCacheOptions;
    constructor(opts: ModelMessageCacheOptions) {
        this.opts = opts;
        this.memory = new ExpiringMap({
            now: opts.now, ttlMs: opts.maxAgeMs,
            onExpire: bytes => { this.memoryUsed -= bytes.byteLength; },
        });
        this.disk = new PersistentResponseCache({
            name: opts.cacheName ?? MODEL_MSG_CACHE_VERSION, prefix: CACHE_PREFIX,
            storage: opts.storage === undefined ? globalThis.caches ?? null : opts.storage,
            maxBytes: opts.maxBytes, maxAgeMs: opts.maxAgeMs, now: opts.now ?? (() => Date.now()),
            onEvict: () => { this.stats.evictions++; },
            lazyAccounting: true,
        });
    }
    get diskBytes(): number { return this.disk.totalBytes; }
    configure(memoryBytes: number, maxBytes: number, maxAgeMs: number): void {
        Object.assign(this.opts, { memoryBytes, maxBytes, maxAgeMs });
        this.disk.configure(maxBytes, maxAgeMs);
        this.trimMemory();
    }
    async get(key: string): Promise<Uint8Array | null> {
        const mem = this.memory.get(key);
        if (mem) { this.memory.touch(key); this.stats.memoryHits++; return mem; }
        const response = await this.disk.get(entryUrl(key));
        if (!response) { this.stats.misses++; return null; }
        const bytes = new Uint8Array(await response.arrayBuffer());
        this.remember(key, bytes, Number(response.headers.get('x-edgewarn-cache-stored-at')));
        this.stats.diskHits++;
        return bytes;
    }
    /**
     * Fills the memory cache now and writes to disk behind the caller, one write at a time, so the disk never
     * sits on a frame's path. A write whose `signal` has aborted is skipped. Past `MODEL_CACHE_WRITE_QUEUE` waiting
     * writes the least urgent is dropped (`priority`: lower is more urgent, as in the pipeline; the oldest among equals),
     * so the cursor frame's bytes outlive look-ahead's.
     */
    put(key: string, bytes: Uint8Array, signal?: AbortSignal, priority = 0): void {
        this.remember(key, bytes);
        this.pending.push({ key, bytes, signal, priority });
        while (this.pending.length > MODEL_CACHE_WRITE_QUEUE) {
            let drop = 0;
            this.pending.forEach((write, i) => { if (write.priority > this.pending[drop].priority) drop = i; });
            this.pending.splice(drop, 1);
            this.stats.droppedWrites++;
        }
        this.draining ??= this.drain();
    }
    /** Resolves when every queued disk write has finished. */
    async flush(): Promise<void> { while (this.draining) await this.draining; }
    private async drain(): Promise<void> {
        try {
            for (let job = this.pending.shift(); job; job = this.pending.shift()) {
                if (job.signal?.aborted) continue;
                try {
                    // A Response copies the bytes it is built from, so no copy here.
                    if (await this.disk.put(entryUrl(job.key), new Response(job.bytes as Uint8Array<ArrayBuffer>), job.bytes.byteLength)) this.stats.puts++;
                } catch { /* a failed disk write only costs a later re-download */ }
            }
        } finally { this.draining = null; }
    }
    private remember(key: string, bytes: Uint8Array, storedAt = (this.opts.now?.() ?? Date.now())): void {
        if (bytes.byteLength > this.opts.memoryBytes) return;
        const old = this.memory.get(key);
        if (old) this.memoryUsed -= old.byteLength;
        this.memory.set(key, bytes, Math.max(0, this.opts.maxAgeMs - ((this.opts.now?.() ?? Date.now()) - storedAt)));
        this.memoryUsed += bytes.byteLength;
        this.trimMemory();
    }
    private trimMemory(): void {
        for (const [key, bytes] of this.memory) {
            if (this.memoryUsed <= this.opts.memoryBytes) break;
            this.memory.delete(key);
            this.memoryUsed -= bytes.byteLength;
        }
    }
}
