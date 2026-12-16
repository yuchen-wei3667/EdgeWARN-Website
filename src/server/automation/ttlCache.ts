import { AUTOMATION_CACHE_MAX_ENTRIES } from '@/config/automation';

/**
 * Successful automation results for a few minutes, so the bot's retries and a carousel's slides do
 * not refetch every source. One cache per kind of result, each with its own lifetime. A caller can
 * vary the key (a place, an id), so each cache also holds at most `maxEntries`: past it, the oldest
 * entry is dropped, and memory stays bounded however many keys are asked for in one lifetime.
 */
export class TtlCache<T> {
  private entries = new Map<string, { value: T; at: number }>();

  private readonly ttlMs: number;

  private readonly maxEntries: number;

  constructor(ttlMs: number, maxEntries: number = AUTOMATION_CACHE_MAX_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get(key: string, now: number): T | null {
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (now - hit.at > this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    return hit.value;
  }

  /**
   * The value cached under `key`, else `make()`, kept at once: requests made while it is still
   * running share it. A rejected promise is dropped, so the next request tries again.
   */
  share<V>(this: TtlCache<Promise<V>>, key: string, now: number, make: () => Promise<V>): Promise<V> {
    const hit = this.get(key, now);
    if (hit) return hit;
    const work = make();
    this.set(key, work, now);
    work.catch(() => {
      if (this.entries.get(key)?.value === work) this.entries.delete(key);
    });
    return work;
  }

  set(key: string, value: T, now: number): void {
    for (const [stale, entry] of this.entries) if (now - entry.at > this.ttlMs) this.entries.delete(stale);
    // Map keeps insertion order: re-adding moves the key to the end, so the first key is the oldest.
    this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, at: now });
  }

  get size(): number {
    return this.entries.size;
  }
}
