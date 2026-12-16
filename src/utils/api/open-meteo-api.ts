import { CACHE_RETENTION_MS, ExpiringMap } from '../helpers/expiringMap.ts';
import { fetchOpenMeteoHourlyForecast, OPEN_METEO_CACHE_TTL_MS, type OpenMeteoHourlyForecast } from '@edgewarn/web-utils/net';

const CACHE_PREFIX = 'edgewarn-open-meteo-hourly-v3:';
const memoryCache = new ExpiringMap<string, OpenMeteoHourlyForecast>();
const pendingRequests = new Map<string, Promise<OpenMeteoHourlyForecast>>();
let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

/** Location history is physically removed, rather than merely ignored by the freshness check. */
function pruneForecasts(): void {
  if (cleanupTimer !== null) clearTimeout(cleanupTimer);
  cleanupTimer = null;
  if (typeof localStorage === 'undefined') return;
  const now = Date.now();
  let next = Infinity;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith('edgewarn-open-meteo-hourly-')) continue;
      let value: unknown = null;
      try { value = JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { /* remove malformed data */ }
      const at = isForecast(value) ? Date.parse(value.fetchedAt) : NaN;
      if (!key.startsWith(CACHE_PREFIX) || !Number.isFinite(at) || at > now || now - at >= CACHE_RETENTION_MS) {
        localStorage.removeItem(key);
        memoryCache.delete(key);
      } else next = Math.min(next, at + CACHE_RETENTION_MS);
    }
  } catch { /* Private browsing can block storage. */ }
  if (Number.isFinite(next)) {
    cleanupTimer = setTimeout(pruneForecasts, Math.max(1, next - now));
    (cleanupTimer as unknown as { unref?: () => void }).unref?.();
  }
}

// Small GPS variations at the same place share a forecast without mixing neighborhoods.
function cacheKey(latitude: number, longitude: number): string {
  return `${CACHE_PREFIX}${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

function isForecast(value: unknown): value is OpenMeteoHourlyForecast {
  if (!value || typeof value !== 'object') return false;
  const forecast = value as Partial<OpenMeteoHourlyForecast>;
  return typeof forecast.timeZone === 'string'
    && typeof forecast.fetchedAt === 'string'
    && Number.isFinite(Date.parse(forecast.fetchedAt))
    && Array.isArray(forecast.hours)
    && forecast.hours.length > 0
    && forecast.hours.every(hour => hour && typeof hour.time === 'string' && Number.isFinite(Date.parse(hour.time)));
}

function readStoredOpenMeteoHourlyForecast(latitude: number, longitude: number): OpenMeteoHourlyForecast | null {
  pruneForecasts();
  const key = cacheKey(latitude, longitude);
  const inMemory = memoryCache.get(key);
  if (inMemory) return inMemory;
  try {
    if (typeof localStorage === 'undefined') return null;
    const saved = localStorage.getItem(key);
    if (!saved) return null;
    const parsed: unknown = JSON.parse(saved);
    if (!isForecast(parsed)) return null;
    memoryCache.set(key, parsed, CACHE_RETENTION_MS - (Date.now() - Date.parse(parsed.fetchedAt)));
    return parsed;
  } catch {
    return null;
  }
}

function saveForecast(latitude: number, longitude: number, forecast: OpenMeteoHourlyForecast): void {
  const key = cacheKey(latitude, longitude);
  memoryCache.set(key, forecast, CACHE_RETENTION_MS - (Date.now() - Date.parse(forecast.fetchedAt)));
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(forecast));
  } catch {
    // Private browsing or storage limits can disable persistence; memory still works.
  }
  pruneForecasts();
}

export function getOpenMeteoHourlyForecast(latitude: number, longitude: number): Promise<OpenMeteoHourlyForecast> {
  const cached = readStoredOpenMeteoHourlyForecast(latitude, longitude);
  const age = cached ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;
  if (cached && age >= 0 && age < OPEN_METEO_CACHE_TTL_MS) return Promise.resolve(cached);

  const key = cacheKey(latitude, longitude);
  const pending = pendingRequests.get(key);
  if (pending) return pending;

  const request = fetchOpenMeteoHourlyForecast(latitude, longitude, undefined, undefined, { userAgent: null })
    .then(forecast => {
      saveForecast(latitude, longitude, forecast);
      return forecast;
    })
    .finally(() => pendingRequests.delete(key));
  pendingRequests.set(key, request);
  return request;
}
