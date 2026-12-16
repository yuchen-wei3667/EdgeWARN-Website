import { fetchSpcActiveMesoscaleDiscussions } from '@/utils/api/spc-client';
import { fetchWpcActiveMpdDiscussions, type WpcMpdProperties } from '@/utils/api/wpc-mpd-client';
import { fetchDiscussionText } from '@/utils/api/discussion-text-client';
import { pointInGeometry } from '@edgewarn/web-utils/geo';
import { discussionFeatureExpiryMs, isExpired } from '@edgewarn/web-utils/alerts';
import type { DashboardLocation } from '../types';

export interface LocalDiscussion {
  id: string;
  source: 'SPC' | 'WPC';
  title: string;
  summary: string;
  hazards: string[];
  url: string | null;
  /** SPC "Probability of Watch Issuance" percent; null for WPC or when unknown. */
  watchProbability: number | null;
  /** When the discussion ends (ms), or null when its text gives no end time. */
  expiresAt?: number | null;
}

/** Discussions still in force at `now`. The feeds keep an expired one listed for a while. */
export function activeDiscussions(discussions: LocalDiscussion[], now = Date.now()): LocalDiscussion[] {
  return discussions.filter(discussion => !isExpired(discussion.expiresAt ?? null, now));
}

function coversLocation(feature: GeoJSON.Feature, location: DashboardLocation): boolean {
  const geometry = feature.geometry;
  return !!geometry && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon')
    && pointInGeometry(location.lat, location.lon, geometry);
}

function discussionUrl(value: unknown, source: 'SPC' | 'WPC'): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/^http:/i, 'https:'));
    const host = source === 'SPC' ? 'www.spc.noaa.gov' : 'www.wpc.ncep.noaa.gov';
    return url.protocol === 'https:' && url.hostname === host ? url.toString() : null;
  } catch {
    return null;
  }
}

export function extractDiscussionSummary(content: string): string | null {
  const start = content.search(/^\s*SUMMARY\s*(?:\.{2,}|:|[-—])\s*/im);
  if (start < 0) return null;
  const section = content.slice(start).replace(/^\s*SUMMARY\s*(?:\.{2,}|:|[-—])\s*/i, '');
  const end = section.search(/\n\s*\n|\n\s*DISCUSSION\s*(?:\.{2,}|:|[-—])/i);
  const summary = (end < 0 ? section : section.slice(0, end)).replace(/\s+/g, ' ').trim();
  if (!summary) return null;
  return summary.length <= 360 ? summary : `${summary.slice(0, 357).replace(/\s+\S*$/, '')}…`;
}

function bulletinField(content: string, field: 'Areas affected' | 'Concerning'): string | null {
  const nextField = field === 'Areas affected' ? 'Concerning|Valid' : 'Valid|SUMMARY|DISCUSSION';
  const pattern = new RegExp(`${field}\\s*(?:\\.{2,}|[:—–-])\\s*(.*?)(?=\\b(?:${nextField})\\b|$)`, 'is');
  const match = content.match(pattern);
  return match?.[1]?.replace(/\s+/g, ' ').replace(/\.{2,}/g, ' ').replace(/[—–]+/g, ' ').trim() || null;
}

export function extractPrimaryHazards(content: string, source: 'SPC' | 'WPC'): string[] {
  const narrative = [extractDiscussionSummary(content), bulletinField(content, 'Concerning')].filter(Boolean).join(' ');
  if (source === 'WPC') {
    const evidence = narrative || content;
    return /flash flood(?:ing|s)?\b/i.test(evidence) && !/flash flood(?:ing|s)?\s+(?:is\s+)?unlikely/i.test(evidence)
      ? ['heavy rainfall', 'flash flooding'] : ['heavy rainfall'];
  }
  const hazards: string[] = [];
  if (/\b(?:large|damaging|severe|very large|significant)\s+hail\b|\bhail\s+(?:up to|of|in excess)/i.test(narrative)) hazards.push('large hail');
  if (/\b(?:damaging|severe|strong|destructive)\s+(?:wind|gust)|\bwind\s+damage/i.test(narrative)) hazards.push('damaging winds');
  if (/\b(?:tornado(?:es)?|tornadic)\b/i.test(narrative) && !/\b(?:low|limited|minimal|little|no)\s+tornado\b/i.test(narrative)) hazards.push('tornadoes');
  return hazards.length ? hazards : ['severe thunderstorms'];
}

function extractWatchProbability(content: string): number | null {
  const match = content.match(/Probability of Watch Issuance\s*\.*(\d+)\s*percent/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

export function describeDiscussion(content: string, source: 'SPC' | 'WPC'): string | null {
  const area = bulletinField(content, 'Areas affected');
  const concerning = bulletinField(content, 'Concerning');
  const summary = extractDiscussionSummary(content);
  if (summary) {
    return summary.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '').replace(/\s+/g, ' ').trim() || null;
  }
  if (source === 'SPC' && concerning) {
    const hazard = /tornado/i.test(concerning) ? 'Tornadoes' : 'Severe thunderstorms';
    const location = area ? ` from ${area}` : ' in your area';
    const watch = /watch\s+likely/i.test(concerning) ? ' A watch is likely.'
      : /watch\s+possible/i.test(concerning) ? ' A watch may be issued.' : '';
    return `${hazard} are possible${location}.${watch}`;
  }
  if (source === 'WPC' && area) {
    const likelihood = /flash flooding\s+(?:is\s+)?likely/i.test(content) ? 'Flash flooding is likely'
      : /flash flooding\s+(?:is\s+)?possible/i.test(content) ? 'Flash flooding is possible'
        : 'Heavy rainfall is being monitored';
    return `${likelihood} from ${area}.`;
  }
  return null;
}

export function localDiscussionsAtPoint(
  location: DashboardLocation,
  spc: GeoJSON.FeatureCollection | null,
  wpc: GeoJSON.FeatureCollection | null,
  now = Date.now(),
): LocalDiscussion[] {
  const discussions: LocalDiscussion[] = [];

  for (const feature of spc?.features ?? []) {
    if (feature.properties?.isTestData || !coversLocation(feature, location)) continue;
    const name = String(feature.properties?.name ?? 'Mesoscale Discussion');
    const expiresAt = discussionFeatureExpiryMs(feature, now);
    if (isExpired(expiresAt, now)) continue;
    const description = typeof feature.properties?.folderpath === 'string'
      ? describeDiscussion(feature.properties.folderpath, 'SPC') : null;
    discussions.push({
      id: `spc-${String(feature.id ?? feature.properties?.objectid ?? name)}`,
      source: 'SPC',
      title: name,
      summary: description || 'Severe weather is being monitored in your area.',
      hazards: extractPrimaryHazards(typeof feature.properties?.folderpath === 'string' ? feature.properties.folderpath : '', 'SPC'),
      url: discussionUrl(feature.properties?.popupinfo, 'SPC'),
      watchProbability: null,
      expiresAt,
    });
  }

  for (const feature of wpc?.features ?? []) {
    if (!coversLocation(feature, location)) continue;
    const properties = feature.properties as Partial<WpcMpdProperties> | null;
    const number = properties?.mpdNumber ?? '—';
    const expiresAt = discussionFeatureExpiryMs(feature, now);
    if (isExpired(expiresAt, now)) continue;
    discussions.push({
      id: `wpc-${String(feature.id ?? number)}`,
      source: 'WPC',
      title: `MPD #${number}`,
      summary: /unlikely/i.test(properties?.mpdType ?? '') ? 'Flash flooding appears unlikely at this time.'
        : /likely/i.test(properties?.mpdType ?? '') ? 'Flash flooding is likely in your area.'
          : 'Heavy rainfall is being monitored in your area.',
      hazards: extractPrimaryHazards(properties?.mpdType ?? '', 'WPC'),
      url: discussionUrl(properties?.discussionUrl, 'WPC'),
      watchProbability: null,
      expiresAt,
    });
  }

  return discussions;
}

interface LoadedDiscussions {
  discussions: LocalDiscussion[];
  /** One of the two sources failed; the other's discussions are still here. */
  partial: boolean;
}

/**
 * Active SPC and WPC discussions covering the point, each enriched from its
 * bulletin text. Throws when both sources fail. `baseUrl` makes the site's
 * own `/api/*` proxies absolute for callers outside the browser.
 */
export async function loadLocalDiscussions(location: DashboardLocation, options: { baseUrl?: string } = {}): Promise<LoadedDiscussions> {
  const baseUrl = options.baseUrl ?? '';
  const [spc, wpc] = await Promise.allSettled([
    fetchSpcActiveMesoscaleDiscussions(),
    fetchWpcActiveMpdDiscussions(baseUrl),
  ]);
  if (spc.status === 'rejected' && wpc.status === 'rejected') throw new Error('Unable to check current mesoscale discussions.');
  const local = localDiscussionsAtPoint(location, spc.status === 'fulfilled' ? spc.value : null, wpc.status === 'fulfilled' ? wpc.value : null);
  const discussions = await Promise.all(local.map(async discussion => {
    if (!discussion.url) return discussion;
    try {
      const content = await fetchDiscussionText(discussion.url, undefined, baseUrl);
      const summary = describeDiscussion(content, discussion.source);
      return {
        ...discussion,
        summary: summary ?? discussion.summary,
        hazards: extractPrimaryHazards(content, discussion.source),
        watchProbability: discussion.source === 'SPC' ? extractWatchProbability(content) : null,
      };
    } catch {
      return discussion;
    }
  }));
  return { discussions, partial: spc.status === 'rejected' || wpc.status === 'rejected' };
}
