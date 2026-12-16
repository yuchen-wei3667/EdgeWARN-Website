import { pointInGeometry } from '@edgewarn/web-utils/geo';
import { fetchWithTimeout, fetchSPCOutlook, type SPCOutlookType, fetchWPCEro } from '@edgewarn/web-utils/net';
import {
  OUTLOOK_SCALES, scaleFor, type Hazard, type HazardData, type OutlookArea, type OutlookData, type OutlookDay, type OutlookType,
} from '@/components/Automation/outlooks/model';
import { HOME_POINT } from '@/config/automation';
import { extractDiscussionText } from '@/utils/api/discussionText';
import { abortable, UpstreamError } from '../http';
import { regionOf, statesTouched } from './states';

/**
 * The outlook the card is for, read from the SPC and WPC feeds and normalised into `OutlookData`. Every
 * field the card leans on is checked: a feed whose shape has drifted fails as `UpstreamError` (the 502
 * naming SPC or WPC) rather than drawing a wrong card. Only the SPC outlook text is optional: without it
 * the lead is written from the areas.
 */

/** Where the bytes come from; the tests replace all three. */
export interface OutlookSources {
  /** An SPC `.lyr.geojson`: `day{n}otlk_{cat|torn|wind|hail}` for days 1-3, `day{n}prob` for days 4-5. */
  spcLayer(day: OutlookDay, layer: 'cat' | 'torn' | 'wind' | 'hail', signal: AbortSignal): Promise<GeoJSON.FeatureCollection>;
  wpcEro(day: OutlookDay, signal: AbortSignal): Promise<GeoJSON.FeatureCollection>;
  /** The SPC outlook page's product text (days 1-3), or the day 4-8 page's. */
  spcText(day: OutlookDay, signal: AbortSignal): Promise<string>;
}

export const OUTLOOK_SOURCES: OutlookSources = {
  spcLayer: (day, layer, signal) => abortable(fetchSPCOutlook(day, SPC_LAYER_TYPES[layer], { userAgent: null }), signal),
  wpcEro: (day, signal) => abortable(fetchWPCEro(day, { userAgent: null }), signal),
  async spcText(day, signal) {
    const url = day >= 4 ? 'https://www.spc.noaa.gov/products/exper/day4-8/' : `https://www.spc.noaa.gov/products/outlook/day${day}otlk.html`;
    const response = await fetchWithTimeout(url, { signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return extractDiscussionText(await response.text());
  },
};

const SPC_LAYER_TYPES: Record<'cat' | 'torn' | 'wind' | 'hail', SPCOutlookType> = { cat: 'categorical', torn: 'tornado', wind: 'wind', hail: 'hail' };

class FeedShapeError extends Error {}

function multiPolygonOf(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.MultiPolygon | null {
  if (geometry?.type === 'Polygon') return geometry.coordinates.length ? { type: 'MultiPolygon', coordinates: [geometry.coordinates] } : null;
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates.length ? geometry : null;
  if (geometry?.type === 'GeometryCollection' && geometry.geometries.length === 0) return null;
  if (!geometry) return null;
  throw new FeedShapeError(`unexpected geometry ${geometry.type}`);
}

function features(collection: GeoJSON.FeatureCollection): GeoJSON.Feature[] {
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new FeedShapeError('not a FeatureCollection');
  return collection.features;
}

const isoOf = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
/** WPC writes `2026-11-20 07:35:00`, in UTC. */
const wpcIso = (value: unknown): string | null => (typeof value === 'string' ? isoOf(`${value.trim().replace(' ', 'T')}Z`) : null);

const atHome = (geometry: GeoJSON.MultiPolygon) => pointInGeometry(HOME_POINT.lat, HOME_POINT.lon, geometry);

/** The SPC probability a hazard feature stands for, in percent: `LABEL` 0.15 or 15, else `DN`. Null for SIGN/CIG. */
function probabilityOf(props: GeoJSON.GeoJsonProperties): number | null {
  const label = String(props?.LABEL ?? '').trim();
  if (/^0?\.\d+$/.test(label)) return Math.round(Number(label) * 100);
  if (/^\d+$/.test(label)) return Number(label);
  if (/sign|cig|conditional/i.test(`${label} ${props?.LABEL2 ?? ''}`)) return null;
  const dn = Number(props?.DN);
  return Number.isFinite(dn) && dn > 0 ? dn : null;
}

const isIntense = (props: GeoJSON.GeoJsonProperties) => /^sign$|cig|conditional intensity|significant/i.test(`${props?.LABEL ?? ''} ${props?.LABEL2 ?? ''}`.trim());

function hazardData(hazard: Hazard, collection: GeoJSON.FeatureCollection): HazardData {
  const data: HazardData = { hazard, max: null, atHome: null, intense: false, intenseAtHome: false };
  for (const feature of features(collection)) {
    const geometry = multiPolygonOf(feature.geometry);
    if (!geometry) continue;
    const inside = atHome(geometry);
    if (isIntense(feature.properties)) {
      data.intense = true;
      data.intenseAtHome ||= inside;
      continue;
    }
    const value = probabilityOf(feature.properties);
    if (value === null) throw new FeedShapeError(`${hazard} area without a probability`);
    data.max = Math.max(data.max ?? 0, value);
    if (inside) data.atHome = Math.max(data.atHome ?? 0, value);
  }
  return data;
}

interface Times { issued: string | null; validStart: string | null; validEnd: string | null }

/** SPC areas by level, read from `LABEL` (days 1-3) or `DN`/`LABEL` (days 4-5), and the outlook's times. */
function spcAreas(day: OutlookDay, collection: GeoJSON.FeatureCollection): { areas: OutlookArea[]; times: Times; predictabilityTooLow: boolean } {
  const scale = OUTLOOK_SCALES[scaleFor('spc', day)];
  const list = features(collection);
  const first = list[0]?.properties;
  const times = { issued: isoOf(first?.ISSUE_ISO), validStart: isoOf(first?.VALID_ISO), validEnd: isoOf(first?.EXPIRE_ISO) };
  if (!list.length || !times.issued || !times.validStart) throw new FeedShapeError('SPC outlook without its times');
  const areas: OutlookArea[] = [];
  let predictabilityTooLow = false;
  for (const feature of list) {
    const geometry = multiPolygonOf(feature.geometry);
    const label = String(feature.properties?.LABEL ?? '').trim();
    if (/predictability too low/i.test(label)) predictabilityTooLow = true;
    if (!geometry) continue;
    const code = day >= 4 ? String(probabilityOf(feature.properties) ?? '') : label.toUpperCase();
    const level = scale.findIndex(entry => entry.code === code);
    if (level < 0) throw new FeedShapeError(`unknown SPC level ${label}`);
    areas.push({ level, geometry });
  }
  return { areas, times, predictabilityTooLow };
}

function eroAreas(collection: GeoJSON.FeatureCollection): { areas: OutlookArea[]; times: Times } {
  const scale = OUTLOOK_SCALES['wpc-ero'];
  const list = features(collection);
  const first = list[0]?.properties;
  const times = { issued: wpcIso(first?.issue_time), validStart: wpcIso(first?.start_time), validEnd: wpcIso(first?.end_time) };
  const areas: OutlookArea[] = [];
  for (const feature of list) {
    const category = String(feature.properties?.outlook ?? '').trim().split(' ')[0];
    const level = scale.findIndex(entry => entry.code === category);
    if (level < 0) throw new FeedShapeError(`unknown ERO category ${feature.properties?.outlook}`);
    const geometry = multiPolygonOf(feature.geometry);
    if (geometry) areas.push({ level, geometry });
  }
  if (list.length && (!times.issued || !times.validStart)) throw new FeedShapeError('ERO without its times');
  return { areas, times };
}

/** 12Z of the outlook's day, for an empty ERO, which carries no times of its own. */
function nominalStart(day: OutlookDay, now: number): string {
  const date = new Date(now);
  const startToday = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12);
  const first = now < startToday ? startToday - 86_400_000 : startToday;
  return new Date(first + (day - 1) * 86_400_000).toISOString();
}

/** `...SUMMARY...` (days 1-3), or the first sentence of `...DISCUSSION...` (days 4-5), on one line. */
export function outlookSummary(text: string, day: OutlookDay): string | null {
  const heading = day >= 4 ? 'DISCUSSION' : 'SUMMARY';
  const match = text.match(new RegExp(`\\.{3}${heading}\\.{3}\\s*([\\s\\S]*?)(?:\\n\\s*\\n|$)`, 'i'));
  const paragraph = match?.[1].replace(/\s+/g, ' ').trim();
  if (!paragraph) return null;
  if (day < 4) return paragraph;
  return paragraph.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? paragraph;
}

const levelAtHome = (areas: OutlookArea[]) => areas.reduce<number | null>((best, area) => (atHome(area.geometry) && (best === null || area.level > best) ? area.level : best), null);

const sourceError = (type: 'SPC' | 'WPC', error: unknown, signal: AbortSignal) => (signal.aborted ? error : new UpstreamError(type, error));

/** The outlook for `type` and `day`, ready for `buildOutlookCard`. */
export async function loadOutlook(request: { type: OutlookType; day: OutlookDay }, sources: OutlookSources, signal: AbortSignal, now = Date.now()): Promise<OutlookData> {
  const { type, day } = request;
  const scale = scaleFor(type, day);
  let areas: OutlookArea[];
  let times: Times;
  let predictabilityTooLow = false;
  let hazards: HazardData[] | null = null;
  let summary: string | null = null;

  if (type === 'wpc') {
    try {
      ({ areas, times } = eroAreas(await sources.wpcEro(day, signal)));
    } catch (error) {
      throw sourceError('WPC', error, signal);
    }
  } else {
    const hazardLayers = day <= 2 ? (['torn', 'wind', 'hail'] as const) : [];
    const text = sources.spcText(day, signal).then(body => outlookSummary(body, day), () => null);
    try {
      const [categorical, ...layers] = await Promise.all([sources.spcLayer(day, 'cat', signal), ...hazardLayers.map(layer => sources.spcLayer(day, layer, signal))]);
      ({ areas, times, predictabilityTooLow } = spcAreas(day, categorical));
      if (hazardLayers.length) hazards = (['tornado', 'wind', 'hail'] as const).map((hazard, index) => hazardData(hazard, layers[index]));
    } catch (error) {
      throw sourceError('SPC', error, signal);
    }
    summary = await text;
  }

  areas.sort((a, b) => a.level - b.level);
  const top = areas.length ? areas[areas.length - 1].level : null;
  const touched = top === null ? [] : statesTouched(areas.filter(area => area.level === top).map(area => area.geometry));
  return {
    homeName: HOME_POINT.name,
    type, day, scale,
    issued: times.issued,
    validStart: times.validStart ?? nominalStart(day, now),
    validEnd: times.validEnd,
    areas, top, home: levelAtHome(areas),
    hazards, summary, predictabilityTooLow,
    topStates: touched.map(state => state.name),
    topRegion: regionOf(touched),
  };
}
