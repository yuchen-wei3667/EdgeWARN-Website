import type { ForecastBundle } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import type { OutlookHit } from '../types';
import type { LocalDiscussion } from './loadDiscussions';
import { hourlyHazardLabel, summarizeHazardWindow } from './hazardTiming';
import { withoutDuplicateNextHour } from './hourlyDisplay';
import { analyzeEverydayWeather, generatePracticalActions, selectPracticalActions } from './everydayBriefing';
import { formatExpiresIn } from '@edgewarn/web-utils/time';
import { LIGHTNING_SOURCES, type LightningCandidate } from '@edgewarn/web-utils/mrms';
import {
  findAssociatedStorm,
  qualifiesForImminentBriefing,
  qualifiesForNearTermBriefing,
  qualifiesForSignificantImmediateHazard,
  selectPriorityStorm,
  stormProbTimingPhrase,
  type StormProbImpact,
} from './stormProb';

export interface DashboardBrief {
  title: string;
  detail: string;
  guidance: string[];
  action?: string;
  kind?: 'everyday' | 'hazard' | 'unavailable';
  timing?: 'current' | 'upcoming' | 'extended';
  confidence: string;
  sources: string;
}

interface DashboardBriefInput {
  alerts: NWSAlertFeature[];
  outlook: OutlookHit[];
  forecast: ForecastBundle | null;
  discussions: LocalDiscussion[];
  stormProb?: StormProbImpact[];
  /** Null until lightning loads, and always null on the server (no MRMS decode there): no candidate, not "no lightning". */
  lightning?: LightningCandidate | null;
}

function conciseStormGuidance(storm: StormProbImpact): string {
  const minutes = Math.ceil(storm.minutesUntilImpact ?? storm.earliestLead ?? 60);
  return `Thunderstorm may approach within about ${minutes} minutes (StormProb).`;
}

/** Keep timing and other guidance once, including when it already appears in the lead. */
function deduplicateBrief(brief: DashboardBrief): DashboardBrief {
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').toLowerCase();
  const seen = new Set([brief.title, brief.detail, brief.action ?? ''].map(normalize));
  return { ...brief, guidance: brief.guidance.filter(item => {
    const key = normalize(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }) };
}

function hazardAction(brief: DashboardBrief, alert?: NWSAlertFeature): string {
  const instruction = alert?.properties.instruction?.trim();
  if (instruction) return instruction;
  const text = `${brief.title} ${brief.detail}`.toLowerCase();
  if (brief.timing === 'upcoming' || brief.timing === 'extended') {
    if (/heat/.test(text)) return 'Plan for water and a cool place, and review the latest heat forecast before outdoor plans.';
    if (/cold|winter|snow|ice/.test(text)) return 'Prepare warm clothing and check the latest forecast before travel.';
    return 'Review the latest forecast and official guidance before making outdoor plans.';
  }
  if (/tornado/.test(text)) return 'Move to an interior room on the lowest floor and follow official alerts.';
  if (/lightning/.test(text)) return brief.confidence.startsWith('Observed lightning')
    ? 'Move indoors and follow official weather guidance.'
    : 'Plan indoor shelter for outdoor activities and follow official weather guidance.';
  if (/thunderstorm|stormprob|damaging winds|large hail/.test(text)) return 'Move indoors, stay away from windows, and follow official alerts.';
  if (/flash flood|flooding/.test(text)) return 'Avoid flooded roads and move to higher ground if flooding threatens your location.';
  if (/freezing|ice|snow|winter/.test(text)) return 'Check travel conditions and allow extra time if you need to go out.';
  if (/heat/.test(text)) return 'Wear lightweight clothing, bring water, and take breaks in a cool place.';
  if (/cold/.test(text)) return 'Wear warm layers and limit time outdoors when possible.';
  if (/rain/.test(text)) return 'Bring rain protection and check conditions before traveling.';
  if (alert) return 'Review the official alert for specific instructions and follow updates from the National Weather Service.';
  return 'Review the latest forecast before making outdoor plans.';
}

function withPracticalGuidance(brief: DashboardBrief, forecast: ForecastBundle | null, now: number, alert?: NWSAlertFeature): DashboardBrief {
  if (brief.kind === 'unavailable') return brief;
  if (brief.kind === 'everyday') {
    const selected = selectPracticalActions(generatePracticalActions(forecast, now));
    return { ...brief, action: selected.map(item => `${item.action}.`).join(' ') || 'Check the latest forecast before heading out.' };
  }
  const everyday = analyzeEverydayWeather(forecast, now);
  const isUpcoming = brief.timing === 'upcoming' || brief.timing === 'extended';
  const outlook = isUpcoming && everyday
    ? `Current outlook: ${everyday.detail} ${selectPracticalActions(everyday.actions, 1).map(item => `${item.action}.`).join(' ')}`
    : null;
  return {
    ...brief,
    kind: 'hazard',
    action: hazardAction(brief, alert),
    guidance: outlook && !brief.guidance.includes(outlook) ? [...brief.guidance, outlook] : brief.guidance,
  };
}

type SourceType = 'mesoscale_discussion' | 'official_outlook' | 'temperature_forecast' | 'lightning';

interface ForecastCandidate {
  id: string;
  sourceType: SourceType;
  threatLevel: number;
  /** Hours from now when the hazard period starts (approximate for daily products). */
  startHours: number;
  /** Hours from now when the hazard period ends. */
  endHours: number;
  title: string;
  detail: string;
  dayIndex?: number;
}

const SOURCE_PRIORITY: Record<SourceType, number> = {
  mesoscale_discussion: 0,
  official_outlook: 1,
  temperature_forecast: 2,
  lightning: 3,
};

function discussionThreatLevel(discussion: LocalDiscussion): number {
  const text = `${discussion.summary} ${discussion.hazards.join(' ')}`.toLowerCase();
  if (discussion.source === 'SPC') {
    if ((discussion.watchProbability ?? 0) >= 60) return 0;
    if ((discussion.watchProbability ?? 0) >= 30 || /tornado|damaging winds|large hail/.test(text)) return 2;
    if (/severe thunderstorm/.test(text)) return 4;
    return 6;
  }
  if (/flash flooding is likely|flooding is likely/.test(text)) return 2;
  if (/flash flooding|heavy rainfall/.test(text)) return /possible/.test(text) ? 6 : 8;
  return 8;
}

function outlookThreatLevel(priority: number): number {
  return Math.min(10, Math.max(0, 12 - priority * 2));
}

/**
 * User-friendly briefing title for an active mesoscale discussion.
 *
 * Raw discussion identifiers (e.g. "MD 0123", "Mesoscale Discussion 2286",
 * "MPD #0042") are meaningful to forecasters but not to dashboard users,
 * so the briefing title is derived from the decoded hazards, summary, and
 * SPC watch probability instead of reusing `discussion.title`.
 */
function discussionBriefTitle(discussion: LocalDiscussion): string {
  const summary = discussion.summary.toLowerCase();
  if (discussion.source === 'WPC') {
    if (/flash flood(?:ing|s)?.*(?:likely)|(?:likely).*flash flood(?:ing|s)?|flooding.*likely|likely.*flooding/.test(summary)) {
      return 'Flash flooding likely in your area';
    }
    if (/flash flood(?:ing|s)?/.test(summary) || discussion.hazards.some((hazard) => /flash flood/i.test(hazard))) {
      return 'Flash flooding possible in your area';
    }
    return 'Heavy rainfall being monitored in your area';
  }
  const hazards = discussion.hazards.map((hazard) => hazard.toLowerCase());
  const hasTornado = hazards.some((hazard) => hazard.includes('tornado'));
  const hasHail = hazards.some((hazard) => hazard.includes('hail'));
  const hasWind = hazards.some((hazard) => hazard.includes('wind'));
  const watchProbability = discussion.watchProbability ?? 0;
  const watchSuffix = watchProbability >= 60 ? ' — watch likely' : watchProbability >= 40 ? ' — watch possible' : '';
  if (hasTornado) return `Tornado risk being monitored${watchSuffix}`;
  if (hasHail && hasWind) return `Severe storms with large hail and damaging winds possible${watchSuffix}`;
  if (hasHail) return `Large hail possible${watchSuffix}`;
  if (hasWind) return `Damaging winds possible${watchSuffix}`;
  if (/severe thunderstorm/.test(summary)) return `Severe thunderstorms possible${watchSuffix}`;
  return `Severe weather being monitored${watchSuffix}`;
}

function temperatureCandidates(forecast: ForecastBundle | null): ForecastCandidate[] {
  if (!forecast) return [];
  const out: ForecastCandidate[] = [];
  for (let dayIndex = 0; dayIndex < forecast.daily.length; dayIndex += 1) {
    const day = forecast.daily[dayIndex];
    const startHours = dayIndex * 24;
    const endHours = (dayIndex + 1) * 24;
    if (startHours >= 168) break;
    const dayLabel = dayIndex === 0 ? 'Today' : dayIndex === 1 ? 'Tomorrow' : day.day || `Day ${dayIndex + 1}`;
    if (day.high != null) {
      let threat: number | null = null;
      let title = '';
      if (day.high >= 105) { threat = 0; title = 'Dangerous heat expected'; }
      else if (day.high >= 100) { threat = 2; title = 'Dangerous heat expected'; }
      else if (day.high >= 95) { threat = 6; title = 'High heat expected'; }
      else if (day.high >= 90) { threat = 8; title = 'Heat risk expected'; }
      if (threat != null) {
        out.push({
          id: `heat-${dayIndex}`,
          sourceType: 'temperature_forecast',
          threatLevel: threat,
          startHours,
          endHours,
          title,
          detail: `${dayLabel}: high near ${day.high}°F. Limit prolonged outdoor activity and stay hydrated.`,
          dayIndex,
        });
      }
    }
    if (day.low != null) {
      let threat: number | null = null;
      let title = '';
      if (day.low <= 0) { threat = 0; title = 'Extreme cold expected'; }
      else if (day.low <= 15) { threat = 2; title = 'Extreme cold expected'; }
      else if (day.low <= 25) { threat = 6; title = 'Severe cold expected'; }
      else if (day.low <= 32) { threat = 8; title = 'Cold risk expected'; }
      if (threat != null) {
        out.push({
          id: `cold-${dayIndex}`,
          sourceType: 'temperature_forecast',
          threatLevel: threat,
          startHours,
          endHours,
          title,
          detail: `${dayLabel}: low near ${day.low}°F. Protect people, pets, and exposed pipes.`,
          dayIndex,
        });
      }
    }
  }
  return out;
}

function outlookCandidates(outlook: OutlookHit[]): ForecastCandidate[] {
  // Current outlook fetches are Day 1 products, so they belong to the
  // immediate (0–24h) window. Threat level 10 (general thunder / winter
  // weather area) does not qualify as a briefing hazard.
  return outlook.flatMap((hit): ForecastCandidate[] => {
    const threatLevel = outlookThreatLevel(hit.priority);
    if (threatLevel >= 10) return [];
    return [{
      id: `outlook-${hit.kind}`,
      sourceType: 'official_outlook',
      threatLevel,
      startHours: 0,
      endHours: 24,
      title: hit.summary,
      detail: hit.summary,
    }];
  });
}

function discussionCandidates(discussions: LocalDiscussion[]): ForecastCandidate[] {
  // Active discussions are treated as immediate hazards; their exact onset
  // is unknown so the product validity (now) is used, not an invented time.
  return discussions.map((discussion) => ({
    id: `discussion-${discussion.id}`,
    sourceType: 'mesoscale_discussion',
    threatLevel: discussionThreatLevel(discussion),
    startHours: 0,
    endHours: 24,
    title: discussionBriefTitle(discussion),
    detail: discussion.summary,
  }));
}

function isWithinWindow(candidate: ForecastCandidate, start: number, end: number): boolean {
  return candidate.startHours < end && candidate.endHours > start;
}

function selectBest(items: ForecastCandidate[], preferEarlier = false): ForecastCandidate | null {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => {
    if (a.threatLevel !== b.threatLevel) return a.threatLevel - b.threatLevel;
    if (preferEarlier) {
      const timeDifference = a.startHours - b.startHours;
      if (timeDifference !== 0) return timeDifference;
    }
    const sourceDifference = SOURCE_PRIORITY[a.sourceType] - SOURCE_PRIORITY[b.sourceType];
    if (sourceDifference !== 0) return sourceDifference;
    const timeDifference = a.startHours - b.startHours;
    if (timeDifference !== 0) return timeDifference;
    return String(a.id).localeCompare(String(b.id));
  });
  return sorted[0];
}

function findImpactfulHourlyWeather(forecast: ForecastBundle | null, now: number): string | null {
  if (!forecast) return null;
  const next12 = withoutDuplicateNextHour(forecast.hourly, now).slice(0, 12);
  const hazardous = next12.filter((hour) => hourlyHazardLabel(hour) !== 'Quiet');
  if (!hazardous.length) return null;
  return summarizeHazardWindow(next12);
}

function outlookSourceLabel(kind: OutlookHit['kind']): string {
  if (kind === 'spc') return 'SPC';
  return 'WPC';
}

function timingFor(candidate: ForecastCandidate): DashboardBrief['timing'] {
  return candidate.startHours >= 48 ? 'extended' : candidate.startHours >= 24 ? 'upcoming' : 'current';
}

/**
 * The dashboard home brief: the same precedence rules the `/dashboard` hero
 * uses. Pure, so the home page hook
 * and the `/automation/daily` route share it; `now` is the only clock (the
 * route passes its request time, the hook takes the default).
 */
export function buildDashboardBrief(input: DashboardBriefInput, now = Date.now()): DashboardBrief {
  const { alerts, outlook, forecast, discussions } = input;
  const stormProb = input.stormProb ?? [];
  const lightning = input.lightning ?? null;
  const selected = ((): DashboardBrief => {
    const assessedStorms = stormProb.filter((storm) => storm.hasCurrentImpact || storm.hasProjectedImpact);
    const upcomingStorms = assessedStorms.filter(
      (storm) => (storm.minutesUntilImpact ?? 999) > 30 && (storm.minutesUntilImpact ?? 999) <= 60,
    );
    const hourlyTiming = findImpactfulHourlyWeather(forecast, now);

    function buildStormProbBriefing(storm: StormProbImpact, state: 'current' | 'imminent' | 'approaching'): DashboardBrief {
      const timing = stormProbTimingPhrase(storm);
      const associatedWarning = storm.associatedAlerts[0];
      const guidance: string[] = [];
      // 45–60-minute overlaps stay visible as advance guidance without
      // displacing the leading briefing.
      for (const upcoming of upcomingStorms) {
        if (upcoming.stormId === storm.stormId) continue;
        guidance.push(conciseStormGuidance(upcoming));
      }
      if (hourlyTiming && !guidance.includes(hourlyTiming)) guidance.push(hourlyTiming);

      if (associatedWarning && !storm.hasOfficialLocalWarning) {
        const event = associatedWarning.properties?.event ?? 'Severe weather';
        return {
          title: `${event}-warned storm approaching`,
          detail: `The warned storm is ${timing}. Your location is outside the official warning area.`,
          guidance,
          confidence: `StormProb short-term forecast · ${storm.confidenceLabel}`,
          sources: 'EdgeWARN StormProb · National Weather Service',
        };
      }
      if (state === 'current') {
        return {
          title: 'Thunderstorm currently affecting your location',
          detail: '',
          guidance,
          confidence: storm.confidenceLabel,
          sources: 'StormProb',
        };
      }
      if (state === 'imminent') {
        return {
          title: 'Thunderstorm expected shortly',
          detail: 'StormProb estimates arrival within 15 minutes.',
          guidance,
          confidence: storm.confidenceLabel,
          sources: 'EdgeWARN StormProb',
        };
      }
      return {
        title: 'Thunderstorm approaching your location',
        detail: 'StormProb estimates arrival within 30 minutes.',
        guidance,
        confidence: storm.confidenceLabel,
        sources: 'EdgeWARN StormProb',
      };
    }

    // Gate 1 — active NWS alerts take unconditional precedence. The caller
    // passes the dashboard's sorted alert list, so the first alert leads.
    // Only tornado and severe thunderstorm warnings use associated StormProb
    // timing; a storm's arrival is not the onset of flooding or other hazards.
    if (alerts.length > 0) {
      const top = alerts[0];
      const supportsStormTiming = ['Tornado Warning', 'Severe Thunderstorm Warning'].includes(top.properties.event);
      const associatedStorm = supportsStormTiming ? findAssociatedStorm(top, assessedStorms) : null;
      const temps = temperatureCandidates(forecast);
      const bestTemp = selectBest(temps, true);
      const guidance: string[] = [];
      if (bestTemp) guidance.push(`Heat & cold outlook: ${bestTemp.detail}`);
      for (const item of discussions.slice(0, 2)) {
        if (!guidance.includes(item.summary)) guidance.push(item.summary);
      }
      if (hourlyTiming && !guidance.includes(hourlyTiming)) guidance.push(hourlyTiming);
      const stormTiming = associatedStorm
        ? `Approximate ETA ${associatedStorm.hasCurrentImpact ? '0' : String(associatedStorm.minutesUntilImpact ?? '?')} minutes (StormProb model forecast).`
        : '';
      const expiry = formatExpiresIn(top.properties.expires, now);
      return {
        title: `${top.properties.event} affects your location${expiry.startsWith('Expires in ') ? ` (${expiry})` : ''}`,
        detail: stormTiming,
        guidance,
        confidence: 'Official alert in effect',
        sources: associatedStorm ? 'National Weather Service · EdgeWARN StormProb' : 'National Weather Service',
      };
    }

    // StormProb imminent stage — current overlap or impact within 15 minutes.
    const imminentStorms = assessedStorms.filter(qualifiesForImminentBriefing);
    if (imminentStorms.length > 0) {
      const storm = selectPriorityStorm(imminentStorms);
      if (storm) return buildStormProbBriefing(storm, storm.hasCurrentImpact ? 'current' : 'imminent');
    }

    // StormProb near-term stage — impact in 15–30 minutes with severity evidence.
    const approachingStorms = assessedStorms.filter(qualifiesForNearTermBriefing);
    if (approachingStorms.length > 0) {
      const storm = selectPriorityStorm(approachingStorms);
      if (storm) return buildStormProbBriefing(storm, 'approaching');
    }

    const candidates: ForecastCandidate[] = [
      ...outlookCandidates(outlook),
      ...discussionCandidates(discussions),
      ...temperatureCandidates(forecast),
      ...(lightning && lightning.stage !== 'probability60' ? [{
        id: 'lightning', sourceType: 'lightning' as const, threatLevel: lightning.threatLevel,
        startHours: 0, endHours: 1, title: lightning.title, detail: lightning.detail,
      }] : []),
    ].filter((candidate) => candidate.threatLevel < 10);

    const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const discussionById = new Map(discussions.map((discussion) => [`discussion-${discussion.id}`, discussion]));
    const outlookByKind = new Map(outlook.map((hit) => [`outlook-${hit.kind}`, hit]));

    function buildGuidance(leadingId: string | null, includeUpcoming: boolean): string[] {
      const guidance: string[] = [];
      // StormProb advance guidance: 45–60-minute overlaps provide advance
      // notice without displacing the leading briefing.
      for (const upcoming of upcomingStorms.slice(0, 2)) {
        const label = conciseStormGuidance(upcoming);
        if (!guidance.includes(label)) guidance.push(label);
      }
      const leading = leadingId ? candidateById.get(leadingId) : null;
      // Heat & cold guidance: highest-priority qualifying temperature
      // candidate that is not the leader (earliest on ties).
      const tempOptions = candidates.filter(
        (candidate) => candidate.sourceType === 'temperature_forecast' && candidate.id !== leadingId,
      );
      const bestTemp = selectBest(tempOptions, true);
      if (bestTemp && leading?.sourceType !== 'temperature_forecast') {
        guidance.push(`${bestTemp.startHours >= 48 ? 'Extended heat & cold outlook (subject to change)' : 'Heat & cold outlook'}: ${bestTemp.detail}`);
      }
      // Mesoscale discussion guidance: preserve relevant discussions that
      // are not already leading.
      const discussionOptions = candidates
        .filter((candidate) => candidate.sourceType === 'mesoscale_discussion' && candidate.id !== leadingId)
        .sort((a, b) => a.threatLevel - b.threatLevel || a.startHours - b.startHours);
      for (const option of discussionOptions.slice(0, 2)) {
        const discussion = discussionById.get(option.id);
        const summary = discussion?.summary ?? option.detail;
        if (!guidance.includes(summary)) guidance.push(summary);
      }
      // Upcoming hazard guidance: surface significant upcoming/extended
      // hazards not already represented.
      if (includeUpcoming) {
        const upcoming = candidates.filter(
          (candidate) =>
            candidate.id !== leadingId &&
            candidate.id !== bestTemp?.id &&
            (isWithinWindow(candidate, 24, 48) || isWithinWindow(candidate, 48, 168)) &&
            candidate.threatLevel <= 6,
        );
        const bestUpcoming = selectBest(upcoming, true);
        if (bestUpcoming) {
          const label = bestUpcoming.startHours >= 48 ? `Extended outlook (subject to change): ${bestUpcoming.detail}` : bestUpcoming.detail;
          if (!guidance.includes(label)) guidance.push(label);
        }
      }
      // Hourly timing guidance: support the leader with timing instead of
      // creating a competing briefing.
      if (hourlyTiming && leading?.sourceType !== 'temperature_forecast') {
        if (!guidance.includes(hourlyTiming)) guidance.push(hourlyTiming);
      }
      return guidance;
    }

    function renderCandidate(candidate: ForecastCandidate, includeUpcoming: boolean): DashboardBrief {
      const guidance = buildGuidance(candidate.id, includeUpcoming);
      if (candidate.sourceType === 'lightning' && lightning) {
        return { title: lightning.title, detail: lightning.detail, guidance, confidence: lightning.confidence, sources: LIGHTNING_SOURCES };
      }
      if (candidate.sourceType === 'mesoscale_discussion') {
        const discussion = discussionById.get(candidate.id);
        const source = discussion?.source ?? 'SPC';
        return {
          title: discussion ? discussionBriefTitle(discussion) : candidate.title,
          detail: discussion?.summary ?? candidate.detail,
          guidance: guidance.filter((item) => item !== (discussion?.summary ?? candidate.detail)),
          timing: timingFor(candidate),
          confidence: `Active ${source} mesoscale discussion`,
          sources: source,
        };
      }
      if (candidate.sourceType === 'official_outlook') {
        const hit = outlookByKind.get(candidate.id);
        return {
          title: candidate.title,
          detail: hourlyTiming ?? 'Timing remains uncertain.',
          guidance,
          timing: timingFor(candidate),
          confidence: 'Official outlook guidance',
          sources: hit ? outlookSourceLabel(hit.kind) : 'SPC and WPC',
        };
      }
      return {
        title: candidate.title,
        detail: candidate.detail,
        guidance,
        timing: timingFor(candidate),
        confidence: candidate.startHours >= 48 ? 'Extended forecast; timing and impacts may change' : 'Based on the latest NWS forecast',
        sources: 'National Weather Service',
      };
    }

    // Fresh, nearby 5-minute observations lead outlooks because the hazard is already present.
    // Candidates have passed the source freshness check; keep severity at 6 and use raw distance.
    if (lightning?.stage === 'activity5' && lightning.distanceMiles != null && lightning.distanceMiles <= 10) {
      const leading = candidateById.get('lightning')!;
      const brief = renderCandidate(leading, true);
      const officialOutlook = selectBest(candidates.filter(candidate => candidate.sourceType === 'official_outlook'));
      return {
        ...brief,
        guidance: officialOutlook ? [officialOutlook.detail, ...brief.guidance] : brief.guidance,
      };
    }

    // Stage 1 — significant immediate hazards (threat 0–6 within 24h).
    // High-severity StormProb candidates (45–60 min, explicit thresholds)
    // compete here alongside official outlooks instead of displacing them.
    const significantImmediate = candidates.filter(
      (candidate) => candidate.threatLevel <= 6 && isWithinWindow(candidate, 0, 24),
    );
    const significantStorms = assessedStorms.filter(qualifiesForSignificantImmediateHazard);
    if (significantImmediate.length > 0 || significantStorms.length > 0) {
      const best = selectBest(significantImmediate);
      const bestStorm = selectPriorityStorm(significantStorms);
      if (bestStorm && (!best || bestStorm.threatLevel < best.threatLevel)) {
        return {
          title: 'Thunderstorm may approach your location',
          detail: 'Possible storm impact within an hour (StormProb).',
          guidance: buildGuidance(null, true),
          confidence: `Early indication · ${bestStorm.earliestLead ?? 60}-minute forecast`,
          sources: 'EdgeWARN StormProb',
        };
      }
      if (best) return renderCandidate(best, true);
    }

    // Stage 2 — major/extreme upcoming hazards (threat 0–2 within 24–48h).
    const majorUpcoming = candidates.filter(
      (candidate) => candidate.threatLevel <= 2 && isWithinWindow(candidate, 24, 48),
    );
    if (majorUpcoming.length > 0) {
      const best = selectBest(majorUpcoming);
      if (best) return renderCandidate(best, false);
    }

    // Stage 3 — impactful hourly weather within 12 hours.
    if (hourlyTiming) {
      return {
        title: hourlyTiming,
        detail: '',
        guidance: buildGuidance(null, false).filter((item) => item !== hourlyTiming),
        confidence: 'Based on the latest hourly forecast',
        sources: 'National Weather Service',
      };
    }

    // Stage 4 — minor immediate hazards (threat 8 within 24h).
    const minorImmediate = candidates.filter(
      (candidate) => candidate.threatLevel === 8 && isWithinWindow(candidate, 0, 24),
    );
    if (minorImmediate.length > 0) {
      const best = selectBest(minorImmediate);
      if (best) return renderCandidate(best, false);
    }

    // Stage 5 — other upcoming hazards (threat 4–8 within 24–48h).
    const otherUpcoming = candidates.filter(
      (candidate) => candidate.threatLevel >= 4 && candidate.threatLevel <= 8 && isWithinWindow(candidate, 24, 48),
    );
    if (otherUpcoming.length > 0) {
      const best = selectBest(otherUpcoming);
      if (best) return renderCandidate(best, false);
    }

    // The 60-minute probability is advance guidance, without claiming a StormProb arrival time.
    // It leads only after the existing immediate/upcoming hazard and hourly-weather gates.
    if (lightning?.stage === 'probability60') {
      return {
        title: lightning.title, detail: lightning.detail, guidance: buildGuidance(null, true),
        confidence: lightning.confidence, sources: LIGHTNING_SOURCES,
      };
    }

    // Stage 6 — ordinary weather leads when current and hourly data are usable.
    const everyday = analyzeEverydayWeather(forecast, now);
    if (everyday) {
      return {
        title: everyday.title,
        detail: everyday.detail,
        guidance: buildGuidance(null, true),
        kind: 'everyday',
        confidence: 'Based on the latest available forecast',
        sources: everyday.source,
      };
    }

    // Stage 7 — significant extended hazards (threat 0–6, 48h through day 7).
    const extendedHazards = candidates.filter(
      (candidate) => candidate.threatLevel <= 6 && isWithinWindow(candidate, 48, 168),
    );
    if (extendedHazards.length > 0) {
      const best = selectBest(extendedHazards, true);
      if (best) return renderCandidate(best, false);
    }

    // Stage 8 — the available data cannot support a complete briefing.
    return {
      title: 'Weather briefing unavailable',
      detail: 'Current forecast information is insufficient to provide a complete weather briefing for your location.',
      guidance: [],
      kind: 'unavailable',
      confidence: 'Forecast information incomplete',
      sources: forecast?.details?.source === 'Open-Meteo' ? 'Open-Meteo' : 'National Weather Service',
    };
  })();
  // Preserve the strongest lightning evidence even when an official alert or StormProb leads.
  const supported = lightning && selected.sources !== LIGHTNING_SOURCES
    ? { ...selected, guidance: [...selected.guidance, lightning.detail || `${lightning.title}.`] }
    : selected;
  return deduplicateBrief(withPracticalGuidance(supported, forecast, now, alerts[0]));
}
