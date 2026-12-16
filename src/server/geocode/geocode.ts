import { GEOCODE_QUERY_MAX_LENGTH, GEOCODE_QUERY_MIN_LENGTH } from '@/config/geocode';
import { TtlCache } from '@/server/automation/ttlCache';

/**
 * The form a search is sent and cached under, or null when it should not reach Nominatim: Unicode
 * folded (NFKC), lower case, runs of spaces made one, and between the length limits. "Edgemont  NY",
 * "edgemont ny" and " EDGEMONT NY " are one query, so changing the case or spacing cannot miss the cache.
 */
export function normalizeGeocodeQuery(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const query = raw.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (query.length < GEOCODE_QUERY_MIN_LENGTH || query.length > GEOCODE_QUERY_MAX_LENGTH) return null;
  return query;
}

type Sleep = (ms: number) => Promise<void>;
const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Spaces out calls to one upstream for the whole server: each starts at least `intervalMs` after the
 * one before, whoever made it. At most `maxWaiting` calls wait their turn; `run` returns null for any
 * more, so a flood is refused at once rather than queued without bound.
 */
export function createUpstreamGate(intervalMs: number, maxWaiting: number, deps: { now?: () => number; sleep?: Sleep } = {}) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  let nextStart = 0;
  let waiting = 0;

  return function run<T>(work: () => Promise<T>): Promise<T> | null {
    const at = now();
    const start = Math.max(at, nextStart);
    if (start > at && waiting >= maxWaiting) return null;
    nextStart = start + intervalMs;
    if (start <= at) return work();
    waiting += 1;
    return sleep(start - at).finally(() => { waiting -= 1; }).then(work);
  };
}

/**
 * Searches through `fetchRows`, one upstream call per normalised query per `ttlMs`: repeats are served
 * from memory, and searches for one query made at once share one call. Upstream calls go through
 * `gate`; null means the gate is full and the caller should answer 429. A failed call is not kept.
 */
export function createGeocoder<Row>(deps: {
  fetchRows: (query: string) => Promise<Row[]>;
  gate: <T>(work: () => Promise<T>) => Promise<T> | null;
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}) {
  const cache = new TtlCache<Promise<Row[]>>(deps.ttlMs, deps.maxEntries);
  const now = deps.now ?? Date.now;

  return function search(query: string): Promise<Row[]> | null {
    const at = now();
    const hit = cache.get(query, at);
    if (hit) return hit;
    const pending = deps.gate(() => deps.fetchRows(query));
    if (!pending) return null;
    return cache.share(query, at, () => pending);
  };
}
