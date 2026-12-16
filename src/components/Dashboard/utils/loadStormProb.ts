import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { normalizeStormcellFeatures } from '@edgewarn/web-utils/net';
import type { Cell, NWSAlertFeature } from '@/types';
import { distanceMiles } from '@edgewarn/web-utils/geo';
import type { DashboardLocation } from '../types';
import {
  attachAssociatedAlerts,
  evaluateStormImpact,
  parseBackendTimestampMs,
  parseSnapshotTimestampMs,
  type StormProbImpact,
} from './stormProb';
import { getStormProbData, normalizeCellBbox } from '@/components/Map/utils/stormCells';

/** Only storms within this distance are considered for per-cell hydration. */
const PREFETCH_RADIUS_MILES = 150;
/** Cap per-cell history fetches per evaluation to bound request fan-out. */
const MAX_HYDRATE = 12;
/** Parallel history fetches in flight at once. */
const HYDRATE_CONCURRENCY = 6;

function bboxCentroid(cell: Cell): { lat: number; lon: number } | null {
  if (!cell.bbox || !Array.isArray(cell.bbox) || cell.bbox.length === 0) return null;
  try {
    const coords = normalizeCellBbox(cell.bbox as number[][]);
    if (!coords.length) return null;
    let sumLat = 0;
    let sumLon = 0;
    for (const [lat, lon] of coords) {
      sumLat += lat;
      sumLon += lon;
    }
    const lat = sumLat / coords.length;
    const lon = sumLon / coords.length;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon };
  } catch {
    return null;
  }
}

/**
 * Snapshots normally embed full `modules.StormProb.leads[]` output, but fall
 * back to lightweight cells that only list module names
 * (`modules: ["StormProb"]`). Those carry no lead polygons, so nearby ones
 * are hydrated through the per-cell history resource before evaluation.
 */
function needsHydration(cell: Cell): boolean {
  const modules = (cell.modules ?? cell.properties?.modules) as Record<string, unknown> | string[] | undefined;
  if (!modules) return false;
  if (getStormProbData(modules as Record<string, unknown>)?.leads?.length) return false;
  if (Array.isArray(modules)) {
    return modules.some((entry) => String(entry ?? '').toLowerCase() === 'stormprob');
  }
  return false;
}

/**
 * Pick the history entry closest to the snapshot time. Falls back to the
 * newest entry when nothing parses.
 */
function selectHistoryEntry(history: Cell[], snapshotMs: number | null): Cell | null {
  if (!history.length) return null;
  if (snapshotMs == null) return history[history.length - 1];
  let best: Cell | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  let newest: Cell | null = null;
  let newestMs = Number.NEGATIVE_INFINITY;
  for (const entry of history) {
    const raw = (entry as { timestamp?: unknown }).timestamp;
    const ms = parseBackendTimestampMs(raw);
    if (ms == null) continue;
    if (ms > newestMs) {
      newestMs = ms;
      newest = entry;
    }
    const diff = Math.abs(ms - snapshotMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = entry;
    }
  }
  return best ?? newest ?? history[history.length - 1];
}

async function hydrateWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R | null>,
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      try {
        const value = await worker(items[current]);
        if (value) results.push(value);
      } catch {
        // A single failed hydration must not sink the briefing.
      }
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Location-specific StormProb impact assessment for one stormcell snapshot.
 *
 * Downloads the snapshot (which carries the operational StormProb `leads[]`
 * output), keeps only storms whose current or forecast footprint polygons
 * contain the location, and resolves official alert associations. Snapshot
 * cells that only list module names are hydrated through the per-cell
 * history resource first. Earliest impact first.
 */
export async function loadStormProbImpacts(
  location: Pick<DashboardLocation, 'lat' | 'lon'>,
  api: EdgeWARNAPI,
  timestamp: string,
  alerts: NWSAlertFeature[],
  now: number,
): Promise<StormProbImpact[]> {
  const snapshotMs = parseSnapshotTimestampMs(timestamp);
  const { lat, lon } = location;
  const payload = await api.downloadStormcellList(timestamp);
  const cells = normalizeStormcellFeatures(payload);
  const assess = (cell: Cell): StormProbImpact | null => {
    try {
      const impact = evaluateStormImpact({ cell, lat, lon, nowMs: now, snapshotTimestampMs: snapshotMs });
      if (!impact) return null;
      try {
        return attachAssociatedAlerts(impact, alerts, lat, lon, now);
      } catch {
        return impact;
      }
    } catch {
      return null;
    }
  };
  const impacts: StormProbImpact[] = [];
  const hydrationCandidates: Cell[] = [];
  for (const cell of cells) {
    if (needsHydration(cell)) {
      const centroid = bboxCentroid(cell);
      if (!centroid) continue;
      const distance = distanceMiles(lat, lon, centroid.lat, centroid.lon);
      if (!Number.isFinite(distance) || distance > PREFETCH_RADIUS_MILES) continue;
      hydrationCandidates.push(cell);
      continue;
    }
    const impact = assess(cell);
    if (impact) impacts.push(impact);
  }
  hydrationCandidates
    .sort((a, b) => {
      const aCentroid = bboxCentroid(a);
      const bCentroid = bboxCentroid(b);
      const aDist = aCentroid ? distanceMiles(lat, lon, aCentroid.lat, aCentroid.lon) : 999;
      const bDist = bCentroid ? distanceMiles(lat, lon, bCentroid.lat, bCentroid.lon) : 999;
      return aDist - bDist;
    });
  const hydrated = await hydrateWithConcurrency(
    hydrationCandidates.slice(0, MAX_HYDRATE),
    HYDRATE_CONCURRENCY,
    async (cell) => {
      try {
        const history = await api.downloadCellHistory(cell.id);
        const selected = selectHistoryEntry(history, snapshotMs);
        return assess(selected ?? cell);
      } catch {
        return null;
      }
    },
  );
  impacts.push(...hydrated);
  impacts.sort((a, b) => {
    const aMinutes = a.hasCurrentImpact ? 0 : (a.minutesUntilImpact ?? 999);
    const bMinutes = b.hasCurrentImpact ? 0 : (b.minutesUntilImpact ?? 999);
    return aMinutes - bMinutes;
  });
  return impacts;
}
