import { CACHE_RETENTION_MS } from './expiringMap.ts';

export interface ResponseCacheLike {
    match(url: string): Promise<Response | undefined>;
    put(url: string, response: Response): Promise<void>;
    delete(url: string): Promise<boolean>;
    keys(): Promise<ReadonlyArray<{ url: string }>>;
}

export interface ResponseCacheStorageLike {
    open(name: string): Promise<ResponseCacheLike>;
    keys(): Promise<string[]>;
    delete(name: string): Promise<boolean>;
}

interface Entry { url: string; size: number; storedAt: number; lastUsed: number }
interface Options {
    name: string;
    prefix: string;
    storage: ResponseCacheStorageLike | null;
    maxBytes: number;
    maxAgeMs: number;
    now: () => number;
    onEvict?: (reason: 'expired' | 'budget') => void;
    /**
     * Reads take no lock and do not write `lastUsed`; puts do not reconcile. Accounting is fixed on open
     * and on the sweep timer. For caches on a latency-critical read path.
     */
    lazyAccounting?: boolean;
}

/** The longest a disk cache goes without a budget sweep across every worker's and tab's entries. */
export const CACHE_BUDGET_SWEEP_MS = 15 * 60 * 1000;
const META_PREFIX = 'https://edgewarn-cache-metadata.invalid/';
const STAGING_PREFIX = 'https://edgewarn-cache-staging.invalid/';
const metaUrl = (url: string) => META_PREFIX + encodeURIComponent(url);
/** When a payload was stored: set on every payload, and on what `get` returns. */
const STORED_AT_HEADER = 'x-edgewarn-cache-stored-at';
const queues = new Map<string, Promise<unknown>>();

/** Serialize mutations in a realm, and across workers/tabs where Web Locks are available. */
async function locked<T>(name: string, action: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (locks) return locks.request(`edgewarn-cache:${name}`, action);
    const previous = queues.get(name) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(action);
    queues.set(name, next);
    try { return await next; } finally { if (queues.get(name) === next) queues.delete(name); }
}

/**
 * Each payload has its own small metadata record. Enumerating storage, rather than trusting a
 * worker-local manifest, accounts for entries written by other workers, tabs and prior sessions.
 * Legacy payloads without metadata are removed on first use. Cleanup runs on access and on a timer;
 * browsers that suspend/close the page resume cleanup the next time the cache is opened.
 */
export class PersistentResponseCache {
    private cache: ResponseCacheLike | null = null;
    private ready: Promise<void> | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private entries: Entry[] = [];
    private sweptAt = 0;
    /** Lazy accounting only: reads and expiries noted in memory, written by the next locked write. */
    private touched = new Map<string, number>();
    private stale = new Set<string>();
    disabled = false;

    private readonly options: Options;
    constructor(options: Options) {
        this.options = options;
        this.disabled = !options.storage;
    }

    get totalBytes(): number { return this.entries.reduce((n, entry) => n + entry.size, 0); }
    configure(maxBytes: number, maxAgeMs: number): void {
        this.options.maxBytes = maxBytes;
        this.options.maxAgeMs = maxAgeMs;
        void this.sweep().catch(() => {});
    }
    private get ttl(): number { return Math.min(CACHE_RETENTION_MS, this.options.maxAgeMs); }

    private init(): Promise<void> {
        return this.ready ??= (async () => {
            if (!this.options.storage) return;
            try {
                for (const name of await this.options.storage.keys()) {
                    if (name.startsWith(this.options.prefix) && name !== this.options.name) await this.options.storage.delete(name);
                }
                this.cache = await this.options.storage.open(this.options.name);
                const reconciled = locked(this.options.name, () => this.reconcileLocked());
                // Lazy reads check each entry's age themselves, so they need not wait for a scan of every entry
                // (seconds for a full cache); writes queue behind it on the lock.
                if (this.options.lazyAccounting) void reconciled.catch(() => {});
                else await reconciled;
            } catch { this.disabled = true; }
        })();
    }

    private async remove(url: string): Promise<void> {
        await this.cache!.delete(url);
        await this.cache!.delete(metaUrl(url));
    }

    private async reconcile(): Promise<void> {
        const cache = this.cache!;
        const urls = new Set((await cache.keys()).map(request => request.url));
        const now = this.options.now();
        const live: Entry[] = [];
        const stagingDeadlines: number[] = [];
        for (const url of urls) {
            if (url.startsWith(STAGING_PREFIX)) {
                const response = await cache.match(url);
                const stamp = response?.headers.get('x-edgewarn-staging-at');
                const at = stamp === null || stamp === undefined ? NaN : Number(stamp);
                if (!Number.isFinite(at) || at > now || now - at >= this.ttl) await cache.delete(url);
                else stagingDeadlines.push(at + this.ttl);
                continue;
            }
            if (url.startsWith(META_PREFIX)) {
                try {
                    if (!urls.has(decodeURIComponent(url.slice(META_PREFIX.length)))) await cache.delete(url);
                } catch { await cache.delete(url); }
                continue;
            }
            let entry: Entry | null = null;
            try { entry = await (await cache.match(metaUrl(url)))?.json() as Entry ?? null; } catch { /* corrupt or legacy */ }
            if (!entry || entry.url !== url || !Number.isFinite(entry.size) || entry.size < 0
                || !Number.isFinite(entry.storedAt) || !Number.isFinite(entry.lastUsed)
                || entry.storedAt > now || now - entry.storedAt >= this.ttl) {
                await this.remove(url);
                this.options.onEvict?.('expired');
            } else live.push(entry);
        }
        live.sort((a, b) => a.lastUsed - b.lastUsed);
        let bytes = live.reduce((n, entry) => n + entry.size, 0);
        this.entries = [];
        for (const entry of live) {
            if (bytes > this.options.maxBytes) {
                await this.remove(entry.url);
                bytes -= entry.size;
                this.options.onEvict?.('budget');
            } else this.entries.push(entry);
        }
        this.sweptAt = this.options.now();
        this.schedule(stagingDeadlines);
    }

    private schedule(stagingDeadlines: number[] = []): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        if (!this.entries.length && !stagingDeadlines.length) return;
        // Accounting that sees only this instance's entries can run over budget with several workers or tabs; a
        // sweep, which enumerates storage, brings it back. Fixed from the last sweep, not pushed back by writes.
        // Expiry has no sweep of its own: reads already reject expired entries, and a sweep per expiry rescans
        // storage on nearly every write when the age is short. Expired entries go at the next sweep, at most one
        // interval late.
        const deadline = this.sweptAt + CACHE_BUDGET_SWEEP_MS;
        const ref = new WeakRef(this);
        this.timer = setTimeout(() => {
            const owner = ref.deref();
            if (!owner) return;
            owner.timer = null;
            void owner.sweep().catch(() => {});
        }, Math.max(1, deadline - this.options.now()));
        (this.timer as unknown as { unref?: () => void }).unref?.();
    }

    async sweep(): Promise<void> {
        await this.init();
        if (this.cache) await locked(this.options.name, () => this.reconcileLocked());
    }

    /** `reconcile`, after the lazy bookkeeping when it is on; with it off this is `reconcile` itself. */
    private reconcileLocked(): Promise<void> {
        return this.options.lazyAccounting ? this.flushLocked().then(() => this.reconcile()) : this.reconcile();
    }

    /** Lazy accounting: delete expired entries noted by reads and write the recorded `lastUsed` times. Call inside the lock. */
    private async flushLocked(): Promise<void> {
        const stale = [...this.stale], touched = [...this.touched];
        this.stale.clear();
        this.touched.clear();
        for (const url of stale) {
            await this.remove(url);
            this.entries = this.entries.filter(held => held.url !== url);
        }
        for (const [url, at] of touched) {
            let entry: Entry | null = null;
            try { entry = await (await this.cache!.match(metaUrl(url)))?.json() as Entry ?? null; } catch { /* corrupt */ }
            if (!entry || entry.url !== url) continue;
            entry.lastUsed = Math.max(entry.lastUsed, at);
            await this.cache!.put(metaUrl(url), Response.json(entry));
        }
    }

    /** Lazy accounting: record the entry in memory and evict the least recently used over budget, with no storage scan. */
    private async account(entry: Entry): Promise<void> {
        this.entries = this.entries.filter(held => held.url !== entry.url);
        this.entries.push(entry);
        this.entries.sort((a, b) => a.lastUsed - b.lastUsed);
        let bytes = this.totalBytes;
        while (bytes > this.options.maxBytes && this.entries.length > 1) {
            const victim = this.entries[0];
            if (victim.url === entry.url) break;
            this.entries.shift();
            await this.remove(victim.url);
            bytes -= victim.size;
            this.options.onEvict?.('budget');
        }
        this.schedule();
    }

    /** One `match` per hit: the payload carries its own `storedAt`. An entry written before it did falls back to its metadata. */
    private async getLazy(url: string): Promise<Response | null> {
        await this.init();
        if (!this.cache) return null;
        try {
            const response = await this.cache.match(url);
            if (!response) return null;
            let storedAt = Number(response.headers.get(STORED_AT_HEADER) ?? NaN);
            if (!Number.isFinite(storedAt)) {
                let entry: Entry | null = null;
                try { entry = await (await this.cache.match(metaUrl(url)))?.json() as Entry ?? null; } catch { /* corrupt */ }
                if (!entry || entry.url !== url || !Number.isFinite(entry.storedAt)) return null;
                storedAt = entry.storedAt;
            }
            const now = this.options.now();
            if (storedAt > now || now - storedAt >= this.ttl) {
                this.stale.add(url);
                this.options.onEvict?.('expired');
                return null;
            }
            this.touched.set(url, now);
            const held = this.entries.find(e => e.url === url);
            if (held) held.lastUsed = now;
            if (response.headers.get(STORED_AT_HEADER) !== null) return response;
            const headers = new Headers(response.headers);
            headers.set(STORED_AT_HEADER, String(storedAt));
            return new Response(response.body, { headers });
        } catch { return null; }
    }

    async get(url: string): Promise<Response | null> {
        if (this.options.lazyAccounting) return this.getLazy(url);
        await this.init();
        if (!this.cache) return null;
        try {
            return await locked(this.options.name, async () => {
                let entry: Entry | null = null;
                try { entry = await (await this.cache!.match(metaUrl(url)))?.json() as Entry ?? null; } catch { /* corrupt */ }
                if (!entry || entry.url !== url || !Number.isFinite(entry.storedAt)
                    || entry.storedAt > this.options.now() || this.options.now() - entry.storedAt >= this.ttl) {
                    await this.remove(url);
                    this.entries = this.entries.filter(held => held.url !== url);
                    if (entry) this.options.onEvict?.('expired');
                    return null;
                }
                const response = await this.cache!.match(url);
                if (!response) { await this.remove(url); return null; }
                entry.lastUsed = this.options.now();
                await this.cache!.put(metaUrl(url), Response.json(entry));
                const headers = new Headers(response.headers);
                headers.set(STORED_AT_HEADER, String(entry.storedAt));
                return new Response(response.body, { headers });
            });
        } catch { return null; }
    }

    /** `size` is evaluated after Cache.put drains the stream, allowing MRMS to stay off the heap. */
    async put(url: string, response: Response, size: number | (() => number), replace?: (held: Response | undefined) => boolean): Promise<boolean> {
        await this.init();
        if (!this.cache) { await response.body?.cancel().catch(() => {}); return false; }
        // Stream network bodies to disk immediately. Holding the shared mutation lock during a
        // download would leave other tee branches unread, buffering whole MRMS files in memory.
        let staging: string | null = null;
        if (typeof size === 'function') {
            staging = STAGING_PREFIX + crypto.randomUUID();
            const headers = new Headers(response.headers);
            headers.set('x-edgewarn-staging-at', String(this.options.now()));
            try {
                await this.cache.put(staging, new Response(response.body, { headers }));
                const held = await this.cache.match(staging);
                if (!held) return false;
                response = held;
            } catch {
                await this.cache.delete(staging).catch(() => {});
                return false;
            }
        }
        try { return await locked(this.options.name, async () => {
            try {
                if (this.options.lazyAccounting) await this.flushLocked();
                if (replace) {
                    await this.reconcile();
                    if (!replace(await this.cache!.match(url))) {
                        await response.body?.cancel().catch(() => {});
                        return false;
                    }
                }
                const now = this.options.now();
                const headers = new Headers(response.headers);
                headers.set(STORED_AT_HEADER, String(now));
                await this.cache!.put(url, new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
                const entry: Entry = { url, size: typeof size === 'number' ? size : size(), storedAt: now, lastUsed: now };
                await this.cache!.put(metaUrl(url), Response.json(entry));
                if (this.options.lazyAccounting && !replace) await this.account(entry);
                else await this.reconcile();
                return true;
            } catch {
                await this.remove(url).catch(() => {});
                return false;
            }
        }); } finally { if (staging) await this.cache.delete(staging).catch(() => {}); }
    }

    async forget(url: string): Promise<void> {
        await this.init();
        if (this.cache) await locked(this.options.name, async () => { await this.remove(url); await this.reconcile(); });
    }
}
