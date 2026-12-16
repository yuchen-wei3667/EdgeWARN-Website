'use client';

/**
 * Settings › Data and storage › Cached data: the data the site keeps on this device to load faster next time,
 * namely the Cache Storage behind radar, satellite and model files and the model run counts in localStorage.
 * Settings, saved places and colour tables are not cache and are kept.
 */

/** The localStorage keys that hold cached data rather than choices. */
const CACHE_KEYS = ['edgewarn-model-runs-v1', 'edgewarn-model-multipage-v1'] as const;

/** Bytes this site stores, as the browser counts them; null when it will not say. */
export async function cachedDataBytes(): Promise<number | null> {
    try {
        const estimate = await navigator.storage?.estimate?.();
        return typeof estimate?.usage === 'number' ? estimate.usage : null;
    } catch {
        return null;
    }
}

/** Deletes every cache; open pages refill them as they read. */
export async function clearCachedData(): Promise<void> {
    try {
        if (typeof caches !== 'undefined') {
            const names = await caches.keys();
            await Promise.all(names.map((name) => caches.delete(name)));
        }
    } catch { /* Cache Storage unavailable */ }
    for (const key of CACHE_KEYS) {
        try { window.localStorage.removeItem(key); } catch { /* storage blocked */ }
    }
}
