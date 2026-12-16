import { ExpiringMap } from '../helpers/expiringMap.ts';
import type { MetarData, MetarEntry } from '@/types';
import { fetchWithTimeout, metarHourTimestamps, metarStampToIso } from '@edgewarn/web-utils/net';

const METAR_HOURS = 24;
const METAR_TIMEOUT_MS = 45_000;
const CACHE_LIMIT = 30;

const hourCache = new ExpiringMap<string, Promise<MetarEntry[]>>();

/** Whole UTC hours the layer can show: the last 24, oldest first. */
export function listMetarTimestamps(nowMs = Date.now()): string[] {
    return metarHourTimestamps(nowMs, METAR_HOURS);
}

/** Surface observations for one hourly stamp, from this site's `/api/metar` route. */
export function fetchMetar(timestamp: string): Promise<MetarData> {
    const iso = metarStampToIso(timestamp);
    if (!iso) return Promise.reject(new Error(`Invalid METAR timestamp: ${timestamp}`));
    let entries = hourCache.get(timestamp);
    if (!entries) {
        entries = fetchWithTimeout(`/api/metar?time=${encodeURIComponent(iso)}`, { timeoutMs: METAR_TIMEOUT_MS })
            .then(async (response) => {
                if (!response.ok) throw new Error(`METAR request failed: ${response.status}`);
                return await response.json() as MetarEntry[];
            });
        hourCache.set(timestamp, entries);
        entries.catch(() => hourCache.delete(timestamp));
        if (hourCache.size > CACHE_LIMIT) hourCache.delete(hourCache.keys().next().value as string);
    }
    return entries.then((data) => ({ type: 'metar', timestamp, data }));
}
