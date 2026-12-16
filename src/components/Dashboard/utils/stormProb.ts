import type { Cell, NWSAlertFeature } from '@/types';
import { pointInGeometry } from '@edgewarn/web-utils/geo';
import {
  getNumberProperty,
  getStormProbData,
  getStormProbLeads,
  type StormProbLead,
} from '@/components/Map/utils/stormCells';
import { cellPolygonRing } from '@/components/Map/maplibre/cellsMaplibreGeo';

/**
 * StormProb location-specific impact assessment for the dashboard briefing.
 *
 * Uses the existing EdgeWARN-StormProb response format (BuiltinStormProbAdapter):
 * `modules.StormProb.leads[]` with `lead_minutes`, `valid_time`, and GeoJSON
 * `polygon`. No duplicate schema is introduced; this module only derives
 * briefing-relevant impact/confidence state from that output.
 */

export type StormProbBriefingState = 'current' | 'imminent' | 'approaching' | 'early';

export interface StormProbImpact {
  stormId: string | number;
  /** Earliest overlapping lead in minutes (0 when currently overlapping). Null when no overlap. */
  minutesUntilImpact: number | null;
  hasCurrentImpact: boolean;
  hasProjectedImpact: boolean;
  overlaps: { current: boolean; 15: boolean; 30: boolean; 45: boolean; 60: boolean };
  /** Earliest lead (minutes) whose polygon overlaps the user, ignoring current footprint. */
  earliestLead: 15 | 30 | 45 | 60 | null;
  probSevere: number | null;
  probTornado: number | null;
  probWind: number | null;
  probHail: number | null;
  /** Threat level derived from the storm's own hazard info (never 0 merely for overlap). */
  threatLevel: number;
  state: StormProbBriefingState | null;
  /** Forecast-status label; quantitative confidence words only when evidence supports them. */
  confidenceLabel: string;
  isFresh: boolean;
  issuedAtMs: number | null;
  analysisTimeMs: number | null;
  /** Storm centroid as [lat, lon] for alert association. */
  centroidLatLon: [number, number] | null;
  /** Lead predicted centroids as [lat, lon] by lead time. */
  leadCentroids: Partial<Record<15 | 30 | 45 | 60, [number, number]>>;
  /** Explicit alert IDs attached to the storm, when the backend provides them. */
  associatedAlertIds: string[];
  /** Active alerts spatially associated with the storm (centroid inside alert geometry or id match). */
  associatedAlerts: NWSAlertFeature[];
  /** Subset of associated alerts that also cover the user's location. */
  alertsCoveringUser: NWSAlertFeature[];
  hasOfficialLocalWarning: boolean;
  snapshotTimestampMs: number | null;
}

/** Maximum age for StormProb guidance to be considered fresh. */
const STORMPROB_MAX_AGE_MS = 20 * 60 * 1000;
/** Grace period after a lead's valid time before it is treated as expired. */
const VALID_TIME_GRACE_MS = 5 * 60 * 1000;

export function parseBackendTimestampMs(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value).trim();
  if (!text) return null;
  // EdgeWARN backend timestamps (e.g. StormProb `analysis_time`) are UTC
  // ISO strings WITHOUT a designator. Date.parse would read those as local
  // time, pushing the analysis hours into the future anywhere west of UTC
  // and permanently failing the freshness check. Assume UTC when the
  // string carries a date+time but no offset. Strings that already carry
  // an offset (NWS expires, StormProb valid_time) are parsed unchanged.
  const naiveUtc =
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?$/.test(text);
  const parsed = Date.parse(naiveUtc ? `${text.replace(' ', 'T')}Z` : text);
  return Number.isNaN(parsed) ? null : parsed;
}

function normalizeId(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

/** Parse `YYYYMMDD-HHMMSS`-style EdgeWARN snapshot timestamps (UTC) to epoch ms. */
export function parseSnapshotTimestampMs(timestamp: string | null | undefined): number | null {
  if (!timestamp) return null;
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(timestamp.trim());
  if (match) {
    const [, y, mo, d, h, mi, s] = match;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  }
  return parseBackendTimestampMs(timestamp);
}

function leadPolygon(lead: StormProbLead): GeoJSON.Polygon | null {
  const coords = lead.polygon?.coordinates;
  if (!Array.isArray(coords) || !Array.isArray(coords[0]) || (coords[0]?.length ?? 0) < 4) return null;
  const ring = coords[0].filter(
    (point): point is number[] => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]),
  );
  if (ring.length < 4) return null;
  return { type: 'Polygon', coordinates: [ring.map(([lon, lat]) => [lon > 180 ? lon - 360 : lon, lat])] };
}

/** Match vertices once, then blend the evolving footprint at each sampled time. */
function polygonInterpolator(a: GeoJSON.Polygon, b: GeoJSON.Polygon): (fraction: number) => GeoJSON.Polygon {
  const sample = (polygon: GeoJSON.Polygon, count: number): number[][] => {
    const ring = polygon.coordinates[0].slice(0, -1);
    const lengths = ring.map((point, i) => Math.hypot(
      ring[(i + 1) % ring.length][0] - point[0],
      ring[(i + 1) % ring.length][1] - point[1],
    ));
    const perimeter = lengths.reduce((sum, length) => sum + length, 0);
    if (!perimeter) return Array.from({ length: count }, () => ring[0]);
    return Array.from({ length: count }, (_, i) => {
      let distance = i * perimeter / count;
      for (let edge = 0; edge < ring.length; edge += 1) {
        if (distance <= lengths[edge] || edge === ring.length - 1) {
          const t = lengths[edge] ? distance / lengths[edge] : 0;
          const next = ring[(edge + 1) % ring.length];
          return [ring[edge][0] + (next[0] - ring[edge][0]) * t, ring[edge][1] + (next[1] - ring[edge][1]) * t];
        }
        distance -= lengths[edge];
      }
      return ring[0];
    });
  };
  const count = Math.max(32, a.coordinates[0].length - 1, b.coordinates[0].length - 1);
  const first = sample(a, count);
  const second = sample(b, count);
  // Rings may start at different vertices or wind in opposite directions.
  let best = second;
  let bestDistance = Infinity;
  for (const direction of [1, -1]) {
    for (let offset = 0; offset < count; offset += 1) {
      const candidate = first.map((_, i) => second[(offset + direction * i + count * 2) % count]);
      const distance = candidate.reduce((sum, point, i) => sum + (point[0] - first[i][0]) ** 2 + (point[1] - first[i][1]) ** 2, 0);
      if (distance < bestDistance) { bestDistance = distance; best = candidate; }
    }
  }
  return (fraction) => {
    const ring = first.map((point, i) => [
      point[0] + (best[i][0] - point[0]) * fraction,
      point[1] + (best[i][1] - point[1]) * fraction,
    ]);
    return { type: 'Polygon', coordinates: [[...ring, ring[0]]] };
  };
}

function currentFootprint(cell: Cell): GeoJSON.Polygon | null {
  const ring = cellPolygonRing(cell);
  if (!ring || ring.length < 4) return null;
  return { type: 'Polygon', coordinates: [ring] };
}

function centroidLatLon(cell: Cell): [number, number] | null {
  const bbox = cell.bbox;
  if (!Array.isArray(bbox) || bbox.length === 0) return null;
  let sumLat = 0;
  let sumLon = 0;
  let count = 0;
  for (const point of bbox) {
    if (!Array.isArray(point) || point.length < 2) continue;
    // Reuse the sign-based [lat,lon]/[lon,lat] disambiguation used elsewhere.
    const [a, b] = [Number(point[0]), Number(point[1])];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    let lat: number;
    let lon: number;
    if (a < 0 && b >= 0) { lon = a; lat = b; }
    else if (b < 0 && a >= 0) { lat = a; lon = b; }
    else if (Math.abs(a) > 90) { lon = a; lat = b; }
    else { lat = a; lon = b; }
    if (lon > 180) lon -= 360;
    sumLat += lat;
    sumLon += lon;
    count += 1;
  }
  if (!count) return null;
  return [sumLat / count, sumLon / count];
}

/** Collect explicitly attached NWS alert IDs from known cell/StormProb locations. */
function getStormAssociatedAlertIds(cell: Cell): string[] {
  const ids = new Set<string>();
  const props = (cell.properties ?? {}) as Record<string, unknown>;
  const modules = ((cell.modules ?? props.modules) ?? {}) as Record<string, unknown>;
  const stormProb = (modules as Record<string, unknown>).StormProb ?? (modules as Record<string, unknown>).stormprob;
  const candidates: unknown[] = [
    // Primary source: the `alerts` key of each `/api/v3/cells` and
    // `/api/v3/storm-snapshots` cell snapshot entry.
    cell.alerts,
    props.alert_ids, props.alertIds, props.nws_alert_ids, props.nwsAlertIds,
    (stormProb as Record<string, unknown> | undefined)?.alert_ids,
    (stormProb as Record<string, unknown> | undefined)?.alertIds,
  ];
  const extractId = (entry: unknown): string | null => {
    if (typeof entry === 'string') return entry.trim() || null;
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const nestedProps = obj.properties as Record<string, unknown> | undefined;
      for (const key of ['id', 'alertId', 'alert_id', 'oid']) {
        const value = obj[key] ?? nestedProps?.[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
        if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      }
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) return String(entry);
    return null;
  };
  for (const candidate of candidates) {
    const list = Array.isArray(candidate) ? candidate : candidate != null ? [candidate] : [];
    for (const entry of list) {
      const id = extractId(entry);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

function getStormProbabilities(cell: Cell): { probSevere: number | null; probTornado: number | null; probWind: number | null; probHail: number | null } {
  const num = (value: number | undefined): number | null =>
    value === undefined || !Number.isFinite(value) ? null : Math.max(0, Math.min(100, value));
  return {
    probSevere: num(getNumberProperty(cell, 'ProbSevere', 'prob_severe', 'probSevere')),
    probTornado: num(getNumberProperty(cell, 'ProbTor', 'prob_tor', 'probTor', 'prob_tornado', 'ProbTornado')),
    probWind: num(getNumberProperty(cell, 'ProbWind', 'prob_wind', 'probWind')),
    probHail: num(getNumberProperty(cell, 'ProbHail', 'prob_hail', 'probHail')),
  };
}

/**
 * Threat level from the storm's own hazard information. Overlap alone never
 * qualifies: a storm with no probability, observed, or alert evidence stays
 * at level 8.
 *
 * The ML probabilities lead, but observed radar/lightning severity can
 * uplift the classification: a 54 dBZ storm with GLM lightning overhead is
 * a real thunderstorm even when ProbSevere reads 1%.
 */
export function stormProbThreatLevel(
  probs: { probSevere: number | null; probTornado: number | null; probWind: number | null; probHail: number | null },
  observed?: { reflectivityDbz: number | null; hasLightning: boolean },
): number {
  const { probSevere, probTornado, probWind, probHail } = probs;
  let threat = 8;
  if ((probTornado ?? 0) >= 30) threat = 0;
  else if ((probSevere ?? 0) >= 75 || (probTornado ?? 0) >= 15) threat = 2;
  else if ((probSevere ?? 0) >= 50 || (probWind ?? 0) >= 50 || (probHail ?? 0) >= 50) threat = 4;
  else if ((probSevere ?? 0) >= 30 || (probWind ?? 0) >= 30 || (probHail ?? 0) >= 30 || (probTornado ?? 0) >= 5) threat = 6;

  if (observed) {
    const refl = observed.reflectivityDbz;
    const lightning = observed.hasLightning;
    let observedThreat = 8;
    if (refl != null && refl >= 55 && lightning) observedThreat = 2;
    else if (refl != null && refl >= 50 && lightning) observedThreat = 4;
    else if ((refl != null && refl >= 50) || lightning) observedThreat = 6;
    threat = Math.min(threat, observedThreat);
  }
  return threat;
}

/** Observed convective severity from cell properties (radar + lightning). */
function getStormObservedSeverity(cell: Cell): { reflectivityDbz: number | null; hasLightning: boolean } {
  const props = (cell.properties ?? {}) as Record<string, unknown>;
  const num = (...keys: string[]): number | null => {
    for (const key of keys) {
      const raw = props[key];
      if (raw == null) continue;
      const v = typeof raw === 'string' ? Number.parseFloat(raw) : Number(raw);
      if (Number.isFinite(v)) return v;
    }
    return null;
  };
  const reflectivityDbz = num('CompRef', 'max_refl', 'maxRef');
  const flash = num('FlashRate', 'GLM_FLASH_COUNT', 'FlashDensity', 'maxCGFlashDensity');
  return { reflectivityDbz, hasLightning: (flash ?? 0) > 0 };
}

function alertGeometry(alert: NWSAlertFeature): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  const geometry = alert.geometry;
  if (!geometry) return null;
  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') return geometry;
  return null;
}

function isAlertActive(alert: NWSAlertFeature, nowMs: number): boolean {
  const expiresMs = parseBackendTimestampMs(alert.properties?.expires ?? alert.properties?.ends);
  if (expiresMs == null) return true;
  return expiresMs > nowMs;
}

function alertCoversPoint(alert: NWSAlertFeature, lat: number, lon: number): boolean {
  const geometry = alertGeometry(alert);
  if (!geometry) return false;
  try {
    return pointInGeometry(lat, lon, geometry);
  } catch {
    return false;
  }
}

interface StormImpactInput {
  cell: Cell;
  lat: number;
  lon: number;
  nowMs: number;
  snapshotTimestampMs: number | null;
}

/** Evaluate one storm's geographic impact against the user's location. */
export function evaluateStormImpact({ cell, lat, lon, nowMs, snapshotTimestampMs }: StormImpactInput): StormProbImpact | null {
  const modules = ((cell.modules ?? cell.properties?.modules) ?? {}) as Record<string, unknown> | undefined;
  const stormProb = getStormProbData(modules);
  const leads = getStormProbLeads(modules);
  if (!stormProb || stormProb.status === 'failed' || stormProb.status === 'error') return null;
  if (leads.length === 0) return null;

  const analysisTimeMs = parseBackendTimestampMs(stormProb.analysis_time);
  const referenceMs = analysisTimeMs ?? snapshotTimestampMs;
  const ageMs = referenceMs == null ? null : nowMs - referenceMs;
  // Stale model data must never produce briefings: require a recent reference time.
  const isFresh = ageMs != null && ageMs >= -60_000 && ageMs <= STORMPROB_MAX_AGE_MS;

  const probs = getStormProbabilities(cell);
  const centroid = centroidLatLon(cell);

  const current = currentFootprint(cell);
  let currentOverlap = false;
  if (current) {
    try {
      currentOverlap = pointInGeometry(lat, lon, current);
    } catch {
      currentOverlap = false;
    }
  }

  const overlaps: StormProbImpact['overlaps'] = { current: currentOverlap, 15: false, 30: false, 45: false, 60: false };
  const leadCentroids: StormProbImpact['leadCentroids'] = {};
  let earliestLead: StormProbImpact['earliestLead'] = null;
  let minutesUntilImpact: number | null = currentOverlap ? 0 : null;
  const timedPolygons: { timeMs: number; polygon: GeoJSON.Polygon }[] = [];
  if (current && referenceMs != null) timedPolygons.push({ timeMs: referenceMs, polygon: current });

  for (const lead of leads) {
    const leadMinutes = Number(lead.lead_minutes);
    if (leadMinutes !== 15 && leadMinutes !== 30 && leadMinutes !== 45 && leadMinutes !== 60) continue;
    const polygon = leadPolygon(lead);
    if (!polygon) continue;
    const predicted = Array.isArray(lead.predicted_centroid) && lead.predicted_centroid.length >= 2
      ? (() => {
          const cLat = Number(lead.predicted_centroid![0]);
          let cLon = Number(lead.predicted_centroid![1]);
          if (!Number.isFinite(cLat) || !Number.isFinite(cLon)) return null;
          if (cLon > 180) cLon -= 360;
          return [cLat, cLon] as [number, number];
        })()
      : null;
    if (predicted) leadCentroids[leadMinutes] = predicted;

    // Skip expired leads: a lead whose valid time has passed must not drive briefings.
    const validMs = parseBackendTimestampMs(lead.valid_time);
    if (validMs != null && validMs + VALID_TIME_GRACE_MS < nowMs) continue;
    const timeMs = validMs ?? (referenceMs != null ? referenceMs + leadMinutes * 60_000 : null);
    if (timeMs != null) timedPolygons.push({ timeMs, polygon });

    let inside = false;
    try {
      inside = pointInGeometry(lat, lon, polygon);
    } catch {
      inside = false;
    }
    if (!inside) continue;
    overlaps[leadMinutes] = true;
    if (earliestLead == null || leadMinutes < earliestLead) earliestLead = leadMinutes;
    // Assess arrival using valid times, not raw lead times: a 30-minute
    // forecast issued 10 minutes ago arrives in ~20 minutes.
    let effectiveMinutes: number;
    if (validMs != null) {
      effectiveMinutes = Math.max(0, Math.round((validMs - nowMs) / 60000));
    } else if (referenceMs != null) {
      effectiveMinutes = Math.max(0, Math.round(leadMinutes - (nowMs - referenceMs) / 60000));
    } else {
      effectiveMinutes = leadMinutes;
    }
    if (minutesUntilImpact == null || effectiveMinutes < minutesUntilImpact) {
      minutesUntilImpact = effectiveMinutes;
    }
  }

  timedPolygons.sort((a, b) => a.timeMs - b.timeMs);
  for (let i = 1; i < timedPolygons.length; i += 1) {
    const before = timedPolygons[i - 1];
    const after = timedPolygons[i];
    if (after.timeMs <= nowMs || after.timeMs <= before.timeMs) continue;
    const bounds = [...before.polygon.coordinates[0], ...after.polygon.coordinates[0]];
    if (bounds.every((point) => point[0] < lon) || bounds.every((point) => point[0] > lon)
      || bounds.every((point) => point[1] < lat) || bounds.every((point) => point[1] > lat)) continue;
    const startMs = Math.max(nowMs, before.timeMs);
    const interpolate = polygonInterpolator(before.polygon, after.polygon);
    // One-minute samples locate the first overlap while both translation and
    // morphology evolve linearly between forecast leads.
    const steps = Math.max(1, Math.ceil((after.timeMs - startMs) / 60_000));
    for (let step = 0; step <= steps; step += 1) {
      const sampleMs = Math.min(after.timeMs, startMs + step * 60_000);
      const fraction = (sampleMs - before.timeMs) / (after.timeMs - before.timeMs);
      if (pointInGeometry(lat, lon, interpolate(fraction))) {
        const eta = Math.max(0, Math.ceil((sampleMs - nowMs) / 60_000));
        if (minutesUntilImpact == null || eta < minutesUntilImpact) minutesUntilImpact = eta;
        break;
      }
    }
  }

  const hasCurrentImpact = currentOverlap;
  const hasProjectedImpact = earliestLead != null || minutesUntilImpact != null && !currentOverlap;
  if (!hasCurrentImpact && !hasProjectedImpact) return null;

  if (minutesUntilImpact == null && earliestLead != null) minutesUntilImpact = earliestLead;

  const state: StormProbBriefingState =
    hasCurrentImpact ? 'current'
    : minutesUntilImpact != null && minutesUntilImpact <= 15 ? 'imminent'
    : minutesUntilImpact != null && minutesUntilImpact <= 30 ? 'approaching'
    : 'early';

  // Forecast-status labels by default; quantitative confidence wording is
  // assigned by assessStormConfidence() only when evidence supports it.
  const confidenceLabel =
    state === 'current' ? 'Current impact · StormProb short-term forecast'
    : state === 'imminent' ? 'Imminent impact · 15-minute forecast'
    : state === 'approaching' ? 'Approaching · 30-minute forecast'
    : 'Early indication · 45–60-minute forecast';

  return {
    stormId: cell.id,
    minutesUntilImpact,
    hasCurrentImpact,
    hasProjectedImpact,
    overlaps,
    earliestLead,
    ...probs,
    threatLevel: stormProbThreatLevel(probs, getStormObservedSeverity(cell)),
    state,
    confidenceLabel,
    isFresh,
    issuedAtMs: referenceMs,
    analysisTimeMs,
    centroidLatLon: centroid,
    leadCentroids,
    associatedAlertIds: getStormAssociatedAlertIds(cell),
    associatedAlerts: [],
    alertsCoveringUser: [],
    hasOfficialLocalWarning: false,
    snapshotTimestampMs,
  };
}

/** Resolve official alert associations for one assessed storm. */
export function attachAssociatedAlerts(
  storm: StormProbImpact,
  alerts: NWSAlertFeature[],
  userLat: number,
  userLon: number,
  nowMs: number,
): StormProbImpact {
  const active = alerts.filter((alert) => isAlertActive(alert, nowMs));
  const idSet = new Set(storm.associatedAlertIds.map(normalizeId));
  const associated = active.filter((alert) => {
    const alertId = normalizeId(alert.id || alert.properties?.id);
    if (alertId && idSet.has(alertId)) return true;
    // Spatial association: the storm's observed centroid inside the alert
    // polygon ties the forecast to authoritative hazard information.
    if (storm.centroidLatLon) {
      try {
        if (alertCoversPoint(alert, storm.centroidLatLon[0], storm.centroidLatLon[1])) return true;
      } catch {
        // fall through
      }
    }
    return false;
  });
  const coveringUser = active.filter((alert) => {
    try {
      return alertCoversPoint(alert, userLat, userLon);
    } catch {
      return false;
    }
  });
  // Alerts covering the user are hazard context, not proof of track accuracy;
  // keep them separate from spatially associated alerts.
  const associatedCoveringUser = associated.filter((alert) => coveringUser.includes(alert));
  return {
    ...storm,
    associatedAlerts: associated,
    alertsCoveringUser: associatedCoveringUser,
    hasOfficialLocalWarning: associatedCoveringUser.length > 0,
  };
}

function hasHazardEvidence(storm: StormProbImpact): boolean {
  if (storm.threatLevel <= 6) return true;
  if (storm.associatedAlerts.length > 0) return true;
  return false;
}

/**
 * Imminent briefing gate: current overlap or impact within 15 minutes, with
 * freshness and hazard evidence. A bare polygon intersection is not enough.
 */
export function qualifiesForImminentBriefing(storm: StormProbImpact): boolean {
  if (!storm.isFresh) return false;
  if (!storm.hasCurrentImpact && (storm.minutesUntilImpact == null || storm.minutesUntilImpact > 15)) return false;
  return hasHazardEvidence(storm);
}

/** Near-term gate (15–30 min): same freshness bar plus stronger severity evidence. */
export function qualifiesForNearTermBriefing(storm: StormProbImpact): boolean {
  if (!storm.isFresh) return false;
  if (storm.minutesUntilImpact == null || storm.minutesUntilImpact <= 15 || storm.minutesUntilImpact > 30) return false;
  if (storm.threatLevel <= 4) return true;
  if (storm.threatLevel <= 6 && storm.associatedAlerts.length > 0) return true;
  return false;
}

/**
 * High-severity 45–60-minute candidates may compete in Stage 1 alongside
 * official outlooks when severity and confidence meet explicit thresholds.
 */
export function qualifiesForSignificantImmediateHazard(storm: StormProbImpact): boolean {
  if (!storm.isFresh) return false;
  if (storm.minutesUntilImpact == null || storm.minutesUntilImpact <= 30 || storm.minutesUntilImpact > 60) return false;
  if (storm.threatLevel > 2) return false;
  if (storm.associatedAlerts.length > 0) return true;
  if ((storm.probSevere ?? 0) >= 70) return true;
  return false;
}

/** Priority ordering among qualifying storms: earliest impact, then severity, then stable id. */
export function selectPriorityStorm(storms: StormProbImpact[]): StormProbImpact | null {
  if (!storms.length) return null;
  const sorted = [...storms].sort((a, b) => {
    const aMinutes = a.hasCurrentImpact ? 0 : (a.minutesUntilImpact ?? 999);
    const bMinutes = b.hasCurrentImpact ? 0 : (b.minutesUntilImpact ?? 999);
    if (aMinutes !== bMinutes) return aMinutes - bMinutes;
    if (a.threatLevel !== b.threatLevel) return a.threatLevel - b.threatLevel;
    const aProb = a.probSevere ?? -1;
    const bProb = b.probSevere ?? -1;
    if (aProb !== bProb) return bProb - aProb;
    return String(a.stormId).localeCompare(String(b.stormId));
  });
  return sorted[0];
}

/** Find the storm strongly associated with an official alert (id match or centroid inside). */
export function findAssociatedStorm(alert: NWSAlertFeature, storms: StormProbImpact[]): StormProbImpact | null {
  const alertId = normalizeId(alert.id || alert.properties?.id);
  const geometry = alertGeometry(alert);
  const scored = storms.map((storm) => {
    if (alertId && storm.associatedAlertIds.map(normalizeId).includes(alertId)) return { storm, strong: true };
    if (geometry && storm.centroidLatLon) {
      try {
        if (pointInGeometry(storm.centroidLatLon[0], storm.centroidLatLon[1], geometry)) return { storm, strong: true };
      } catch {
        // ignore
      }
    }
    return { storm, strong: false };
  });
  const strong = scored.filter((entry) => entry.strong).map((entry) => entry.storm);
  return selectPriorityStorm(strong);
}

export function stormProbTimingPhrase(storm: StormProbImpact): string {
  if (storm.hasCurrentImpact) return 'currently affecting your location';
  const minutes = storm.minutesUntilImpact;
  if (minutes == null) return 'forecast to approach your location';
  if (minutes <= 15) return 'forecast to affect your location within approximately 15 minutes';
  if (minutes <= 30) return 'forecast to affect your location within approximately 30 minutes';
  if (minutes <= 45) return 'forecast to approach your location within approximately 45 minutes';
  return 'may approach your location within the next hour';
}
