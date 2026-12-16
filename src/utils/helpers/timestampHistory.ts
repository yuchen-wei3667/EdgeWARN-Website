import { CACHE_RETENTION_MS } from './expiringMap.ts';

type HistoryStorage = Pick<Storage, 'getItem' | 'setItem'>;
const timers = new WeakMap<HistoryStorage, Map<string, ReturnType<typeof setTimeout>>>();

/** Drop legacy untimed records and expired history, and schedule cleanup even if no new event arrives. */
export function readTimestampHistory(storage: HistoryStorage, key: string, now = Date.now()): Record<string, number> {
    let recent: Record<string, number> = {};
    try {
        const value: unknown = JSON.parse(storage.getItem(key) ?? '{}');
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            recent = Object.fromEntries(Object.entries(value).filter(([, at]) =>
                typeof at === 'number' && Number.isFinite(at) && at <= now && now - at < CACHE_RETENTION_MS));
        }
        storage.setItem(key, JSON.stringify(recent));
    } catch { /* Storage can be unavailable. */ }
    const active = timers.get(storage) ?? new Map<string, ReturnType<typeof setTimeout>>();
    timers.set(storage, active);
    const old = active.get(key);
    if (old !== undefined) clearTimeout(old);
    active.delete(key);
    const times = Object.values(recent);
    if (times.length) {
        const ref = new WeakRef(storage);
        const timer = setTimeout(() => {
            const target = ref.deref();
            if (target) readTimestampHistory(target, key);
        }, Math.max(1, Math.min(...times) + CACHE_RETENTION_MS - now));
        (timer as unknown as { unref?: () => void }).unref?.();
        active.set(key, timer);
    }
    return recent;
}

export function recordTimestampHistory(storage: HistoryStorage, key: string, ids: Iterable<string>, now = Date.now()): void {
    const entries = readTimestampHistory(storage, key, now);
    for (const id of ids) entries[id] = now;
    try { storage.setItem(key, JSON.stringify(entries)); } catch { /* Storage can be unavailable. */ }
    readTimestampHistory(storage, key, now);
}
