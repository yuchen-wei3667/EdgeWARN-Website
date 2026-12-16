'use client';

import { ExpiringMap } from '@/utils/helpers/expiringMap';

import { useEffect, useMemo, useState } from 'react';
import { fetchSPCOutlook, type SPCDay } from '@edgewarn/web-utils/net';
import { fetchWPCEro } from '@edgewarn/web-utils/net';
import { fetchWSSI } from '@edgewarn/web-utils/net';
import { pointInGeometry } from '@edgewarn/web-utils/geo';
import type { ForecastBundle } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import type { DashboardLocation } from '../types';
import type { LocalDiscussion } from '../hooks/useDashboardDiscussions';
import type { LocationHazard, LocationHazardsResult, OutlookCoverage } from './types';
import { eroToLevel, maxLevel, severityToLevel, spcProbabilityToLevel, spcToLevel, wssiToLevel } from './level';
import { buildHazardTimeline } from './timeline';
import { polygonGeometry } from '../utils/outlookHits';
import { isDashboardTopBannerAlert } from '@edgewarn/web-utils/alerts';
import { hasEASActivationRequest, hazardTypeForAlert } from '@edgewarn/web-utils/alerts';

const CACHE_TTL_MS = 5 * 60_000;

interface CacheEntry {
  key: string;
  at: number;
  result: LocationHazardsResult;
}

const hazardCache = new ExpiringMap<string, CacheEntry>();

function featureHitsPoint(feature: GeoJSON.Feature, location: DashboardLocation): boolean {
  const geometry = polygonGeometry(feature);
  return !!geometry && pointInGeometry(location.lat, location.lon, geometry);
}

function parseSpcProbability(raw: unknown, dn: unknown): number | null {
  const candidates = [raw, dn];
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const text = String(candidate).trim();
    const percentMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
    if (percentMatch) {
      const value = Number(percentMatch[1]);
      if (Number.isFinite(value)) return value;
    }
    if (/^0?\.\d+$/.test(text)) {
      const value = Math.round(Number(text) * 100);
      if (Number.isFinite(value)) return value;
    }
    if (/^\d+$/.test(text)) {
      const value = Number(text);
      if (Number.isFinite(value) && value <= 100) return value;
    }
  }
  return null;
}

function spcCategoryLabel(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function eroCategoryLabel(raw: unknown): string {
  return String(raw ?? '').trim().split(' ')[0];
}

function alertToHazard(alert: NWSAlertFeature, nowIso: string | null): LocationHazard | null {
  const event = alert.properties.event || 'Weather Alert';
  const type = hazardTypeForAlert(event);
  if (!type) return null;
  // Severe assessment alerts are intentionally limited to severe-thunderstorm
  // and tornado watches/warnings. Flood products remain flood hazards.
  // An explicit EAS activation request in the alert text raises its severity.
  // BLOCKCHANNEL=EAS instead means delivery to EAS is blocked.
  const forcesSevere = type === 'severe'
    || hasEASActivationRequest(alert.properties.description || '');
  // Any flood watch or warning (incl. flash/coastal/lakeshore) floors at Significant,
  // regardless of the NWS severity field.
  const forcesSignificant = /\bflood\b.*\b(watch|warning)\b/i.test(event)
    || /\b(watch|warning)\b.*\bflood\b/i.test(event);
  const base = severityToLevel(alert.properties.severity);
  return {
    type,
    level: forcesSevere ? 'Severe' : forcesSignificant ? maxLevel(base, 'Significant') : base,
    dayIndex: 0,
    start: alert.properties.effective || alert.properties.sent || null,
    end: alert.properties.expires || null,
    headline: event,
    summary: alert.properties.headline || event,
    officialSource: 'NWS',
    officialCategory: event,
    probability: null,
    affectsPoint: true,
    distanceKm: 0,
    sourceUpdatedAt: nowIso,
  };
}

function maxWindMph(wind: string): number | null {
  const matches = wind.match(/(\d+(?:\.\d+)?)/g);
  if (!matches) return null;
  const values = matches.map(Number).filter(Number.isFinite);
  return values.length ? Math.max(...values) : null;
}

const SPC_DISCUSSION_CATEGORY = 'Mesoscale Discussion';
const WPC_DISCUSSION_CATEGORY = 'Mesoscale Precipitation Discussion';

function isDiscussionHazard(hazard: LocationHazard): boolean {
  return hazard.officialCategory === SPC_DISCUSSION_CATEGORY || hazard.officialCategory === WPC_DISCUSSION_CATEGORY;
}

/**
 * Point-covering SPC mesoscale discussions and WPC MPDs become Elevated
 * same-day hazards. They signal active monitoring — enough to lift the hero
 * and timeline above Minimal, never to outrank a warning.
 */
function discussionToHazards(discussions: LocalDiscussion[], nowIso: string | null): LocationHazard[] {
  return discussions.map((discussion): LocationHazard => {
    const isSpc = discussion.source === 'SPC';
    const watchProb = discussion.watchProbability;
    // A high SPC watch probability means a watch is expected imminently:
    // treat it as high (Severe-level) risk, matching SPC HIGH → Severe.
    const highRisk = isSpc && watchProb != null && watchProb >= 60;
    return {
      type: isSpc ? 'severe' : 'flood',
      level: highRisk ? 'Severe' : 'Elevated',
      dayIndex: 0,
      headline: highRisk
        ? `Severe thunderstorm watch likely (${watchProb}% issuance probability)`
        : isSpc ? 'Severe weather being monitored nearby' : 'Heavy rainfall being monitored nearby',
      summary: discussion.summary,
      officialSource: discussion.source,
      officialCategory: isSpc ? SPC_DISCUSSION_CATEGORY : WPC_DISCUSSION_CATEGORY,
      probability: watchProb,
      affectsPoint: true,
      distanceKm: 0,
      sourceUpdatedAt: nowIso,
    };
  });
}

function temperatureHazards(forecast: ForecastBundle | null, nowIso: string | null): LocationHazard[] {
  if (!forecast) return [];
  const hazards: LocationHazard[] = [];
  forecast.daily.slice(0, 7).forEach((day, dayIndex) => {
    const high = day.high;
    if (high != null) {
      if (high >= 105) {
        hazards.push({
          type: 'heat', level: 'Severe', dayIndex,
          headline: `Dangerous heat: ${high}°F`, summary: `Daytime high near ${high}°F. Limit outdoor activity and stay hydrated.`,
          officialSource: 'NWS', officialCategory: 'Heat', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (high >= 100) {
        hazards.push({
          type: 'heat', level: 'Significant', dayIndex,
          headline: `High heat: ${high}°F`, summary: `Daytime high near ${high}°F. Take heat precautions.`,
          officialSource: 'NWS', officialCategory: 'Heat', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (high >= 95) {
        hazards.push({
          type: 'heat', level: 'Elevated', dayIndex,
          headline: `Hot conditions: ${high}°F`, summary: `Daytime high near ${high}°F.`,
          officialSource: 'NWS', officialCategory: 'Heat', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (high >= 90) {
        hazards.push({
          type: 'heat', level: 'Low', dayIndex,
          headline: `Warm conditions: ${high}°F`, summary: `Daytime high near ${high}°F.`,
          officialSource: 'NWS', officialCategory: 'Heat', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      }
    }
    const low = day.low;
    if (low != null) {
      if (low <= 0) {
        hazards.push({
          type: 'cold', level: 'Severe', dayIndex,
          headline: `Extreme cold: ${low}°F`, summary: `Overnight low near ${low}°F. Protect pipes, people, and pets.`,
          officialSource: 'NWS', officialCategory: 'Cold', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (low <= 15) {
        hazards.push({
          type: 'cold', level: 'Significant', dayIndex,
          headline: `Severe cold: ${low}°F`, summary: `Overnight low near ${low}°F.`,
          officialSource: 'NWS', officialCategory: 'Cold', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (low <= 25) {
        hazards.push({
          type: 'cold', level: 'Elevated', dayIndex,
          headline: `Freezing conditions: ${low}°F`, summary: `Overnight low near ${low}°F.`,
          officialSource: 'NWS', officialCategory: 'Cold', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (low <= 32) {
        hazards.push({
          type: 'cold', level: 'Low', dayIndex,
          headline: `Near freezing: ${low}°F`, summary: `Overnight low near ${low}°F.`,
          officialSource: 'NWS', officialCategory: 'Cold', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      }
    }
    const windMph = maxWindMph(day.wind);
    if (windMph != null) {
      if (windMph >= 58) {
        hazards.push({
          type: 'wind', level: 'Severe', dayIndex,
          headline: `Damaging winds: ${day.wind}`, summary: `Wind gusts around ${windMph} mph may cause damage.`,
          officialSource: 'NWS', officialCategory: 'Wind', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (windMph >= 40) {
        hazards.push({
          type: 'wind', level: 'Significant', dayIndex,
          headline: `Strong winds: ${day.wind}`, summary: `Winds around ${windMph} mph. Secure loose objects.`,
          officialSource: 'NWS', officialCategory: 'Wind', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (windMph >= 30) {
        hazards.push({
          type: 'wind', level: 'Elevated', dayIndex,
          headline: `Gusty winds: ${day.wind}`, summary: `Winds around ${windMph} mph.`,
          officialSource: 'NWS', officialCategory: 'Wind', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      } else if (windMph >= 20) {
        hazards.push({
          type: 'wind', level: 'Low', dayIndex,
          headline: `Breezy: ${day.wind}`, summary: `Winds around ${windMph} mph.`,
          officialSource: 'NWS', officialCategory: 'Wind', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
        });
      }
    }
  });
  return hazards;
}

const emptyCoverage: OutlookCoverage = { spc: [], ero: [] };

const emptyResult: LocationHazardsResult = {
  hazards: [], heroLevel: 'Minimal', activeWarnings: [], timeline: [], updatedAt: null, errors: [], coverage: emptyCoverage,
};

export function useLocationHazards(
  location: DashboardLocation | null,
  forecast: ForecastBundle | null,
  alerts: NWSAlertFeature[],
  discussions: LocalDiscussion[] = [],
): LocationHazardsResult & { loading: boolean } {
  const [outlookHazards, setOutlookHazards] = useState<LocationHazard[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<OutlookCoverage>(emptyCoverage);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!location) {
      setOutlookHazards([]);
      setErrors([]);
      setUpdatedAt(null);
      setCoverage(emptyCoverage);
      setLoading(false);
      return;
    }
    const key = `${location.lat.toFixed(3)},${location.lon.toFixed(3)}`;
    const cache = hazardCache.get('latest');
    if (cache && cache.key === key && Date.now() - cache.at < CACHE_TTL_MS) {
      // Discussion hazards are derived live below; restoring them here would duplicate them.
      setOutlookHazards(cache.result.hazards.filter(h => (h.officialSource === 'SPC' || h.officialSource === 'WPC') && !isDiscussionHazard(h)));
      setErrors(cache.result.errors);
      setUpdatedAt(cache.result.updatedAt);
      setCoverage(cache.result.coverage);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const load = async () => {
      const nowIso = new Date().toISOString();
      const spcDays: SPCDay[] = [1, 2, 3];
      const eroDays = [1, 2, 3] as const;
      const wssiDays = [1, 2, 3] as const;
      const requests: Array<Promise<GeoJSON.FeatureCollection>> = [
        ...spcDays.map(day => fetchSPCOutlook(day, 'categorical', { userAgent: null })),
        ...([1, 2] as const).flatMap(day => (['tornado', 'hail', 'wind'] as const).map(kind => fetchSPCOutlook(day, kind, { userAgent: null }))),
        ...eroDays.map(day => fetchWPCEro(day, { userAgent: null })),
        ...wssiDays.map(day => fetchWSSI(day, { userAgent: null })),
      ];
      const results = await Promise.allSettled(requests);
      if (cancelled) return;
      const hazards: LocationHazard[] = [];
      const nextErrors: string[] = [];
      const nextCoverage: OutlookCoverage = { spc: [], ero: [] };
      let cursor = 0;

      spcDays.forEach((day, index) => {
        const result = results[cursor + index];
        const dayIndex = day - 1;
        if (result.status === 'fulfilled') {
          nextCoverage.spc.push(dayIndex);
          let best: { raw: string; level: ReturnType<typeof spcToLevel> } | null = null;
          for (const feature of result.value.features ?? []) {
            if (!featureHitsPoint(feature, location)) continue;
            const raw = spcCategoryLabel(feature.properties?.LABEL ?? feature.properties?.LABEL2);
            const level = spcToLevel(raw);
            if (!level) continue;
            if (!best || (level && best.level && ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'].indexOf(level) > ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'].indexOf(best.level))) {
              best = { raw, level };
            }
          }
          if (best && best.level) {
            hazards.push({
              type: 'severe', level: best.level, dayIndex,
              headline: `SPC Day ${day}: ${best.raw}`,
              summary: best.level === 'Severe' ? 'A major severe-weather episode is possible.'
                : best.level === 'Significant' ? 'Numerous severe thunderstorms may develop.'
                : best.level === 'Elevated' ? 'Scattered severe thunderstorms are possible.'
                : 'Thunderstorms are possible.',
              officialSource: 'SPC', officialCategory: best.raw, probability: null,
              affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
            });
          }
        } else {
          nextErrors.push(`SPC Day ${day} outlook is unavailable.`);
        }
      });
      cursor += spcDays.length;

      ([1, 2] as const).forEach(day => {
        const dayIndex = day - 1;
        (['tornado', 'hail', 'wind'] as const).forEach(kind => {
          const result = results[cursor];
          cursor += 1;
          if (result.status !== 'fulfilled') {
            nextErrors.push(`SPC Day ${day} ${kind} outlook is unavailable.`);
            return;
          }
          let bestProb: number | null = null;
          let bestRaw: string | null = null;
          for (const feature of result.value.features ?? []) {
            if (!featureHitsPoint(feature, location)) continue;
            const prob = parseSpcProbability(feature.properties?.LABEL2 ?? feature.properties?.LABEL, feature.properties?.DN);
            if (prob != null && (bestProb == null || prob > bestProb)) {
              bestProb = prob;
              bestRaw = String(feature.properties?.LABEL2 ?? feature.properties?.LABEL ?? `${prob}%`);
            }
          }
          if (bestProb != null) {
            const level = spcProbabilityToLevel(bestProb);
            if (!level || level === 'Minimal') return;
            hazards.push({
              type: 'severe', level, dayIndex,
              headline: `SPC Day ${day} ${kind}: ${bestProb}%`,
              summary: `${kind === 'tornado' ? 'Tornado' : kind === 'hail' ? 'Large hail' : 'Damaging wind'} probability ${bestProb}% within 25 miles of a point.`,
              officialSource: 'SPC', officialCategory: `${kind} ${bestRaw ?? `${bestProb}%`}`, probability: bestProb,
              affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
            });
          }
        });
      });

      eroDays.forEach((day, index) => {
        const result = results[cursor + index];
        const dayIndex = day - 1;
        if (result.status === 'fulfilled') {
          nextCoverage.ero.push(dayIndex);
          let best: { raw: string; level: ReturnType<typeof eroToLevel> } | null = null;
          for (const feature of result.value.features ?? []) {
            if (!featureHitsPoint(feature, location)) continue;
            const raw = eroCategoryLabel(feature.properties?.outlook);
            const level = eroToLevel(raw);
            if (!level) continue;
            if (!best || (level && best.level && ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'].indexOf(level) > ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'].indexOf(best.level))) {
              best = { raw, level };
            }
          }
          if (best && best.level && best.level !== 'Minimal') {
            hazards.push({
              type: 'flood', level: best.level, dayIndex,
              headline: `WPC Day ${day}: ${best.raw} Risk`,
              summary: 'Excessive rainfall may lead to flash flooding.',
              officialSource: 'WPC', officialCategory: `${best.raw} Risk`, probability: null,
              affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
            });
          }
        } else {
          nextErrors.push(`WPC Day ${day} rainfall outlook is unavailable.`);
        }
      });
      cursor += eroDays.length;

      wssiDays.forEach((day, index) => {
        const result = results[cursor + index];
        const dayIndex = day - 1;
        if (result.status === 'fulfilled') {
          let best: { raw: string; level: ReturnType<typeof wssiToLevel> } | null = null;
          for (const feature of result.value.features ?? []) {
            if (!featureHitsPoint(feature, location)) continue;
            const raw = String(feature.properties?.impact ?? '').trim();
            const level = wssiToLevel(raw);
            if (!level) continue;
            if (!best || (level && best.level && ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'].indexOf(level) > ['Minimal', 'Low', 'Elevated', 'Significant', 'Severe'].indexOf(best.level))) {
              best = { raw, level };
            }
          }
          if (best && best.level && best.level !== 'Minimal') {
            hazards.push({
              type: 'winter', level: best.level, dayIndex,
              headline: `WSSI Day ${day}: ${best.raw}`,
              summary: 'Winter weather may cause travel impacts.',
              officialSource: 'WPC', officialCategory: best.raw, probability: null,
              affectsPoint: true, distanceKm: 0, sourceUpdatedAt: nowIso,
            });
          }
        } else {
          nextErrors.push(`Winter storm outlook Day ${day} is unavailable.`);
        }
      });

      if (cancelled) return;
      setOutlookHazards(hazards);
      // Deduplicate error strings so repeated SPC probability failures don't flood the UI.
      setErrors([...new Set(nextErrors)].slice(0, 4));
      setUpdatedAt(nowIso);
      setCoverage(nextCoverage);
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [location]);

  const nowIso = updatedAt;
  const alertHazardEntries = (location ? alerts : [])
    .map(alert => ({ alert, hazard: alertToHazard(alert, nowIso) }))
    .filter((entry): entry is { alert: NWSAlertFeature; hazard: LocationHazard } => entry.hazard !== null);
  const alertHazards = alertHazardEntries.map(entry => entry.hazard);
  const tempWindHazards = location ? temperatureHazards(forecast, nowIso) : [];
  const discussionHazards = useMemo(
    () => (location ? discussionToHazards(discussions, nowIso) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the coordinates, not the location object's identity.
    [discussions, nowIso, location?.lat, location?.lon],
  );
  // V1 stubs: tropical / fire return [] (types reserved).
  const allHazards = [...alertHazards, ...outlookHazards, ...discussionHazards, ...tempWindHazards];
  const activeWarnings = alertHazardEntries
    .filter(({ alert }) => isDashboardTopBannerAlert(alert))
    .map(({ hazard }) => hazard);
  const pointHazards = allHazards.filter(hazard => hazard.affectsPoint);
  const heroLevel = pointHazards.length ? maxLevel(...pointHazards.map(hazard => hazard.level)) : 'Minimal';
  const timeline = location ? buildHazardTimeline(allHazards, forecast?.daily ?? [], forecast?.location.timeZone) : [];

  const combined: LocationHazardsResult = {
    hazards: location ? allHazards : [],
    heroLevel: location ? heroLevel : 'Minimal',
    activeWarnings: location ? activeWarnings : [],
    timeline,
    updatedAt,
    errors,
    coverage,
  };

  const locationLat = location?.lat;
  const locationLon = location?.lon;
  useEffect(() => {
    if (locationLat == null || locationLon == null || !updatedAt || loading) return;
    const key = `${locationLat.toFixed(3)},${locationLon.toFixed(3)}`;
    hazardCache.set('latest', { key, at: Date.parse(updatedAt), result: combined });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `combined` is rebuilt every render; cache it once per settled load.
  }, [locationLat, locationLon, updatedAt, loading]);

  if (!location) return { ...emptyResult, loading: false };

  return { ...combined, loading };
}
