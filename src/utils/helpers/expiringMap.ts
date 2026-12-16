/** Maximum retention for runtime weather caches. Reads never extend an entry's lifetime. */
export const CACHE_RETENTION_MS = 6 * 60 * 60 * 1000;

interface ExpiringMapOptions<K, V> {
    ttlMs?: number;
    now?: () => number;
    onExpire?: (value: V, key: K) => void;
}

/** A Map with absolute expiry, including cleanup when no one reads it again.
 * The timer holds only a weak reference, so component-owned caches can be collected.
 */
export class ExpiringMap<K, V> extends Map<K, V> {
    private deadlines = new Map<K, number>();
    private timer: ReturnType<typeof setTimeout> | null = null;
    private nextExpiry = Infinity;
    private timerAt = Infinity;
    private readonly options: ExpiringMapOptions<K, V>;

    constructor(options: ExpiringMapOptions<K, V> = {}) {
        super();
        this.options = options;
    }

    private now(): number { return this.options.now?.() ?? Date.now(); }

    prune(): void {
        const now = this.now();
        if (now < this.nextExpiry) return;
        this.nextExpiry = Infinity;
        for (const [key, deadline] of this.deadlines) {
            if (deadline > now) { this.nextExpiry = Math.min(this.nextExpiry, deadline); continue; }
            const value = super.get(key)!;
            super.delete(key);
            this.deadlines.delete(key);
            this.options.onExpire?.(value, key);
        }
        if (!this.deadlines.size && this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
            this.timerAt = Infinity;
        }
    }

    private schedule(): void {
        if (!this.deadlines.size || (this.timer !== null && this.timerAt <= this.nextExpiry)) return;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timerAt = this.nextExpiry;
        const ref = new WeakRef(this);
        this.timer = setTimeout(() => {
            const cache = ref.deref();
            if (!cache) return;
            cache.timer = null;
            cache.timerAt = Infinity;
            cache.prune();
            cache.schedule();
        }, Math.max(1, this.nextExpiry - this.now()));
        // Node caches must not keep an otherwise idle process alive.
        (this.timer as unknown as { unref?: () => void }).unref?.();
    }

    override set(key: K, value: V, ttlMs = this.options.ttlMs ?? CACHE_RETENTION_MS): this {
        this.prune();
        super.set(key, value);
        const deadline = this.now() + Math.min(ttlMs, CACHE_RETENTION_MS);
        this.deadlines.set(key, deadline);
        this.nextExpiry = Math.min(this.nextExpiry, deadline);
        this.schedule();
        return this;
    }

    override get(key: K): V | undefined { this.prune(); return super.get(key); }
    /** Move to the LRU tail without extending absolute expiry. */
    touch(key: K): void {
        this.prune();
        if (!super.has(key)) return;
        const value = super.get(key)!;
        super.delete(key);
        super.set(key, value);
    }
    /** Copy for immutable React state updates without renewing existing deadlines. */
    copy(): ExpiringMap<K, V> {
        this.prune();
        const copy = new ExpiringMap<K, V>(this.options);
        const now = this.now();
        for (const [key, value] of super.entries()) copy.set(key, value, this.deadlines.get(key)! - now);
        return copy;
    }
    override has(key: K): boolean { this.prune(); return super.has(key); }
    override get size(): number { this.prune(); return super.size; }
    override entries(): MapIterator<[K, V]> { this.prune(); return super.entries(); }
    override keys(): MapIterator<K> { this.prune(); return super.keys(); }
    override values(): MapIterator<V> { this.prune(); return super.values(); }
    override [Symbol.iterator](): MapIterator<[K, V]> { return this.entries(); }
    override forEach(callback: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void {
        this.prune();
        super.forEach(callback, thisArg);
    }
    override delete(key: K): boolean {
        this.deadlines.delete(key);
        const deleted = super.delete(key);
        if (!this.deadlines.size) {
            if (this.timer !== null) clearTimeout(this.timer);
            this.timer = null;
            this.timerAt = Infinity;
            this.nextExpiry = Infinity;
        }
        return deleted;
    }
    override clear(): void {
        super.clear();
        this.deadlines.clear();
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.timerAt = Infinity;
        this.nextExpiry = Infinity;
    }
}

export class ExpiringSet<T> implements Iterable<T> {
    private readonly entries = new ExpiringMap<T, true>();
    add(value: T): this { this.entries.set(value, true); return this; }
    has(value: T): boolean { return this.entries.has(value); }
    delete(value: T): boolean { return this.entries.delete(value); }
    clear(): void { this.entries.clear(); }
    get size(): number { return this.entries.size; }
    [Symbol.iterator](): MapIterator<T> { return this.entries.keys(); }
}
