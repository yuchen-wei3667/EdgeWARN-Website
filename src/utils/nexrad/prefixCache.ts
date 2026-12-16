import { PersistentResponseCache, type ResponseCacheStorageLike } from '../helpers/persistentResponseCache.ts';

export interface NexradPrefixStore {
    /** The longest prefix kept for `key`, or null. */
    get(key: string): Promise<Uint8Array | null>;
    /** Keep `bytes` as the prefix of `key` if it is longer than what is held. */
    put(key: string, bytes: Uint8Array): Promise<void>;
    /** Drop the entry (it could not be decoded). */
    forget?(key: string): Promise<void>;
}

interface PrefixCacheOptions {
    maxBytes: number;
    maxAgeMs: number;
    name?: string;
    now?: () => number;
    storage?: ResponseCacheStorageLike;
}

/** Archive prefixes expire after six hours, including files no longer read by any station. */
export class CacheStoragePrefixStore implements NexradPrefixStore {
    private readonly disk: PersistentResponseCache;
    private readonly maxBytes: number;
    constructor(options: PrefixCacheOptions) {
        this.maxBytes = options.maxBytes;
        this.disk = new PersistentResponseCache({
            name: options.name ?? 'edgewarn-nexrad-prefix-v1', prefix: 'edgewarn-nexrad-prefix-',
            storage: options.storage ?? globalThis.caches ?? null,
            maxBytes: options.maxBytes, maxAgeMs: options.maxAgeMs, now: options.now ?? (() => Date.now()),
        });
    }
    async get(key: string): Promise<Uint8Array | null> {
        const response = await this.disk.get(key);
        return response ? new Uint8Array(await response.arrayBuffer()) : null;
    }
    async forget(key: string): Promise<void> { await this.disk.forget(key); }
    async put(key: string, bytes: Uint8Array): Promise<void> {
        if (!bytes.length || bytes.length > this.maxBytes) return;
        await this.disk.put(key, new Response(bytes.slice() as Uint8Array<ArrayBuffer>, {
            headers: { 'x-nexrad-bytes': String(bytes.byteLength) },
        }), bytes.byteLength, held => Number(held?.headers.get('x-nexrad-bytes') ?? 0) < bytes.byteLength);
    }
}
