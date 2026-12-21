import { GOES_TILE_CACHE_VERSION } from '../../config/goes.ts';
import { MRMS_GZ_CACHE_VERSION } from '../../config/mrms.ts';
import { PersistentResponseCache, type ResponseCacheStorageLike } from './persistentResponseCache.ts';

interface SourceStoreOptions {
    maxBytes: number;
    maxAgeMs: number;
    cacheName?: string;
    /** Defaults to the page's Cache Storage; null keeps nothing on disk. */
    storage?: ResponseCacheStorageLike | null;
    now?: () => number;
    /** Told each time an entry goes for its age or to fit the byte budget. */
    onEvict?: (reason: 'expired' | 'budget') => void;
}

const storeFor = (name: string, prefix: string, o: SourceStoreOptions, lazyAccounting = false) => new PersistentResponseCache({
    name: o.cacheName ?? name, prefix,
    storage: o.storage === undefined ? globalThis.caches ?? null : o.storage,
    maxBytes: o.maxBytes, maxAgeMs: o.maxAgeMs, now: o.now ?? (() => Date.now()), onEvict: o.onEvict, lazyAccounting,
});

/**
 * The Cache Storage behind the GOES tile cache (`utils/goes/tileCache.ts`). Many small entries read while
 * drawing, so accounting is lazy. The `goes-` prefix clears every older GOES cache, raw bytes included.
 */
export const goesTileStore = (o: SourceStoreOptions) => storeFor(GOES_TILE_CACHE_VERSION, 'goes-', o, true);
/**
 * The Cache Storage behind the MRMS file cache (`GzCache` in `@edgewarn/web-utils/mrms`). Every download looks here
 * first, and playback stores hundreds of files, so accounting is lazy: a lookup never waits for a write's scan.
 */
export const mrmsGzStore = (o: SourceStoreOptions) => storeFor(MRMS_GZ_CACHE_VERSION, 'mrms-gz-', o, true);
