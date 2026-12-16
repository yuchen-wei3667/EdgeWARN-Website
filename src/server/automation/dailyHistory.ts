import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CoverLayout, DailyHistoryEntry } from '@/components/Automation/daily/copy';
import { DAILY_HISTORY } from '@/config/automation';
import { writeFileAtomic } from '@/server/atomicWrite';
import { isFiniteNumber } from '@/utils/helpers/math';

/**
 * The daily cover's post log: one entry per place and date,
 * written when the feed cover is first drawn, read when the next model is built. It is a JSON file on
 * the host (`DAILY_HISTORY_FILE`, else `data/daily-history.json`, which git ignores). A missing or
 * unreadable file is an empty log: the card still draws, only the facts that need history drop out.
 */

interface HistoryFile { version: 1; places: Record<string, DailyHistoryEntry[]> }

const LAYOUTS: ReadonlySet<string> = new Set<CoverLayout | 'horizon'>(['ribbon', 'range', 'dial', 'sentence', 'timetable', 'horizon']);
const finiteOrNull = (value: unknown) => (isFiniteNumber(value) ? value : null);

function historyFile(): string {
  return process.env.DAILY_HISTORY_FILE || path.join(process.cwd(), 'data', 'daily-history.json');
}

/** The log's key for a place. */
const placeKey = (point: { lat: number; lon: number }) => `${point.lat},${point.lon}`;

/** One entry as read from disk, or null when it is not a well-formed entry. */
function parseEntry(raw: unknown): DailyHistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.dateKey)) return null;
  if (typeof entry.layout !== 'string' || !LAYOUTS.has(entry.layout)) return null;
  return {
    dateKey: entry.dateKey,
    layout: entry.layout as DailyHistoryEntry['layout'],
    fact: typeof entry.fact === 'string' ? entry.fact : '',
    templateId: typeof entry.templateId === 'string' ? entry.templateId : '',
    adviceIds: Array.isArray(entry.adviceIds) ? entry.adviceIds.filter((id): id is string => typeof id === 'string') : [],
    walkIn: finiteOrNull(entry.walkIn),
    high: finiteOrNull(entry.high),
    low: finiteOrNull(entry.low),
  };
}

async function load(file: string): Promise<HistoryFile> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { places?: unknown };
    const places: HistoryFile['places'] = {};
    if (parsed.places && typeof parsed.places === 'object') {
      for (const [key, list] of Object.entries(parsed.places as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        places[key] = list.map(parseEntry).filter((entry): entry is DailyHistoryEntry => entry != null)
          .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      }
    }
    return { version: 1, places };
  } catch {
    return { version: 1, places: {} };
  }
}

/** The place's posts before `dateKey`, oldest first. */
export async function readHistory(point: { lat: number; lon: number }, dateKey: string, file = historyFile()): Promise<DailyHistoryEntry[]> {
  const log = await load(file);
  return (log.places[placeKey(point)] ?? []).filter(entry => entry.dateKey < dateKey);
}

/** Writes are queued, so two covers drawn at once cannot lose an entry. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Drops the places posted for least recently until at most `DAILY_HISTORY.maxPlaces` are left. Any
 * caller can name a new place, so without a cap the log, which is read on every draw, would only grow.
 */
function capPlaces(places: HistoryFile['places'], keepKey: string): void {
  const keys = Object.keys(places);
  if (keys.length <= DAILY_HISTORY.maxPlaces) return;
  const lastPost = (key: string) => places[key]?.at(-1)?.dateKey ?? '';
  const oldestFirst = keys.filter(key => key !== keepKey).sort((a, b) => lastPost(a).localeCompare(lastPost(b)));
  for (const key of oldestFirst.slice(0, keys.length - DAILY_HISTORY.maxPlaces)) delete places[key];
}

/**
 * Adds the post's entry once per place and date (a later draw of the same day changes nothing), keeping
 * the last `DAILY_HISTORY.keep` per place and at most `DAILY_HISTORY.maxPlaces` places. Written to a
 * temporary file and renamed, so a crash never leaves half a log.
 */
export function recordPost(point: { lat: number; lon: number }, entry: DailyHistoryEntry, file = historyFile()): Promise<void> {
  const write = queue.then(async () => {
    const log = await load(file);
    const key = placeKey(point);
    const list = log.places[key] ?? [];
    if (list.some(item => item.dateKey === entry.dateKey)) return;
    log.places[key] = [...list, entry].sort((a, b) => a.dateKey.localeCompare(b.dateKey)).slice(-DAILY_HISTORY.keep);
    capPlaces(log.places, key);
    await writeFileAtomic(file, JSON.stringify(log));
  });
  queue = write.catch(() => undefined);
  return write;
}
