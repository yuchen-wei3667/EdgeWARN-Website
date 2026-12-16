import type { NWSAlertFeature } from '@/types';
import type { DailyRow } from '@/components/Forecast/types';
import type { LocalDiscussion } from '../hooks/useDashboardDiscussions';
import { hazardLine, warningCopy, type WarningCopy } from '@edgewarn/web-utils/alerts';
import { normalizeOfficialAlertId } from '@edgewarn/web-utils/alerts';
import { compareAlertPriority } from '@edgewarn/web-utils/alerts';
import { isDashboardTopBannerAlert, isSevereTabAlert } from '@edgewarn/web-utils/alerts';
import type { LocationHazard, OutlookCoverage } from './types';
import { clockTime } from '../utils/timeLabels';

/* ── Days ─────────────────────────────────────────────────────────────── */

/** SPC and WPC categorical outlooks are fetched for Days 1–3 only. */
const OUTLOOK_DAYS = 3;
const WEEK_DAYS = 7;
/** NWS severe thunderstorm criterion. */
const SEVERE_GUST_MPH = 58;

function zoneDate(now: Date, zone: string): { year: number; month: number; day: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).formatToParts(now);
    const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
    return { year: get('year'), month: get('month'), day: get('day') };
  } catch {
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() };
  }
}

/** Today, Tomorrow, then the short weekday ("Thu"). The one day-naming helper for the page. */
export function dayLabel(dayIndex: number, now: Date, zone: string): string {
  if (dayIndex === 0) return 'Today';
  if (dayIndex === 1) return 'Tomorrow';
  const { year, month, day } = zoneDate(now, zone);
  // Noon UTC on the zone's calendar date keeps DST and midnight from shifting the weekday.
  return new Date(Date.UTC(year, month - 1, day + dayIndex, 12)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

/** The day inside a sentence: "today", "tomorrow", "on Thu". */
function dayPhrase(dayIndex: number, now: Date, zone: string): string {
  const label = dayLabel(dayIndex, now, zone);
  return dayIndex < 2 ? label.toLowerCase() : `on ${label}`;
}

/** "Today", "Today, Tomorrow", "Fri to Mon". */
function dayRange(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? '';
  if (labels.length === 2) return `${labels[0]}, ${labels[1]}`;
  return `${labels[0]} to ${labels[labels.length - 1]}`;
}

/** "3:45 PM" today, "Thu 3:45 PM" on a later day. */
function untilText(iso: string | null | undefined, now: Date, zone: string): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const end = new Date(iso);
  const sameDay = JSON.stringify(zoneDate(end, zone)) === JSON.stringify(zoneDate(now, zone));
  if (sameDay) return clockTime(iso, zone);
  const weekday = end.toLocaleDateString('en-US', { weekday: 'short', timeZone: zone });
  return `${weekday} ${clockTime(iso, zone)}`;
}

/* ── Official categories and their plain words ───────────────────────── */

type SpcCode = 'TSTM' | 'MRGL' | 'SLGT' | 'ENH' | 'MDT' | 'HIGH';
type EroCode = 'MRGL' | 'SLGT' | 'MDT' | 'HIGH';

/** The severe levels on SPC's 1–5 scale. TSTM sits below the scale. */
const SPC_LEVELS: readonly Exclude<SpcCode, 'TSTM'>[] = ['MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH'];
const ERO_LEVELS: readonly EroCode[] = ['MRGL', 'SLGT', 'MDT', 'HIGH'];

interface LevelCopy {
  /** Official category name ("Slight"). */
  name: string;
  /** Short tick label for the phone axis ("Enh"). */
  short: string;
  /** Plain-language verdict, SPC/WPC public wording. */
  verdict: string;
  /** Outlook sign headline, before the day phrase. Only for Slight and above. */
  headline: string | null;
}

const SPC_COPY: Record<SpcCode, LevelCopy> = {
  TSTM: { name: 'General thunderstorms', short: 'Tstm', verdict: 'General thunderstorms', headline: null },
  MRGL: { name: 'Marginal', short: 'Marg', verdict: 'Isolated severe storms possible', headline: null },
  SLGT: { name: 'Slight', short: 'Slight', verdict: 'Scattered severe storms possible', headline: 'Scattered severe storms' },
  ENH: { name: 'Enhanced', short: 'Enh', verdict: 'Numerous severe storms possible', headline: 'Numerous severe storms' },
  MDT: { name: 'Moderate', short: 'Mod', verdict: 'Widespread severe storms likely', headline: 'Widespread severe storms' },
  HIGH: { name: 'High', short: 'High', verdict: 'Widespread, long-lived severe storms expected', headline: 'Dangerous severe outbreak' },
};

const ERO_COPY: Record<EroCode, LevelCopy> = {
  MRGL: { name: 'Marginal', short: 'Marg', verdict: 'Isolated flash flooding possible', headline: null },
  SLGT: { name: 'Slight', short: 'Slight', verdict: 'Scattered flash flooding possible', headline: 'Scattered flash flooding' },
  MDT: { name: 'Moderate', short: 'Mod', verdict: 'Numerous flash floods likely', headline: 'Numerous flash floods' },
  HIGH: { name: 'High', short: 'High', verdict: 'Widespread, severe flash flooding expected', headline: 'Widespread flash flooding' },
};

function parseSpcCode(raw: unknown): SpcCode | null {
  const code = String(raw ?? '').trim().toUpperCase();
  return code in SPC_COPY ? code as SpcCode : null;
}

function parseEroCode(raw: unknown): EroCode | null {
  switch (String(raw ?? '').trim().split(/\s+/)[0].toUpperCase()) {
    case 'MARGINAL': case 'MRGL': return 'MRGL';
    case 'SLIGHT': case 'SLGT': return 'SLGT';
    case 'MODERATE': case 'MDT': return 'MDT';
    case 'HIGH': return 'HIGH';
    default: return null;
  }
}

/** Bar length on the shared axis: level ÷ 5. TSTM has no length. */
export function spcRatio(code: SpcCode): number | null {
  const index = SPC_LEVELS.indexOf(code as Exclude<SpcCode, 'TSTM'>);
  return index < 0 ? null : (index + 1) / SPC_LEVELS.length;
}

/** Bar length on the shared axis: level ÷ 4. */
export function eroRatio(code: EroCode): number {
  return (ERO_LEVELS.indexOf(code) + 1) / ERO_LEVELS.length;
}

const officialTerm = (source: string, name: string, level: number, of: number, inline: boolean) =>
  inline ? `${source} ${name} risk, ${level} of ${of}` : `${source} ${name} risk (${level} of ${of})`;

/** "SPC Slight risk (2 of 5)" on its own line; "SPC Slight risk, 2 of 5" inside a sentence. */
function spcOfficial(code: SpcCode, inline = false): string {
  if (code === 'TSTM') return 'Not a severe risk';
  return officialTerm('SPC', SPC_COPY[code].name, SPC_LEVELS.indexOf(code) + 1, SPC_LEVELS.length, inline);
}

/** "WPC Marginal risk (1 of 4)" on its own line; "WPC Marginal risk, 1 of 4" inside a sentence. */
function eroOfficial(code: EroCode, inline = false): string {
  return officialTerm('WPC', ERO_COPY[code].name, ERO_LEVELS.indexOf(code) + 1, ERO_LEVELS.length, inline);
}

/* ── Hazards at the point ─────────────────────────────────────────────── */

const SPC_MCD_CATEGORY = 'Mesoscale Discussion';

/** The SPC categorical outlook at the point for one day. */
function spcCategoryFor(hazards: LocationHazard[], dayIndex: number): SpcCode | null {
  let best: SpcCode | null = null;
  for (const hazard of hazards) {
    if (hazard.officialSource !== 'SPC' || hazard.dayIndex !== dayIndex || hazard.probability != null) continue;
    if (hazard.officialCategory === SPC_MCD_CATEGORY || !hazard.affectsPoint) continue;
    const code = parseSpcCode(hazard.officialCategory);
    if (code && (!best || rankSpc(code) > rankSpc(best))) best = code;
  }
  return best;
}

/** The WPC Excessive Rainfall Outlook category at the point for one day. */
function eroCategoryFor(hazards: LocationHazard[], dayIndex: number): EroCode | null {
  let best: EroCode | null = null;
  for (const hazard of hazards) {
    if (hazard.officialSource !== 'WPC' || hazard.type !== 'flood' || hazard.dayIndex !== dayIndex || !hazard.affectsPoint) continue;
    if (!/\brisk$/i.test(hazard.officialCategory?.trim() ?? '')) continue;
    const code = parseEroCode(hazard.officialCategory);
    if (code && (!best || ERO_LEVELS.indexOf(code) > ERO_LEVELS.indexOf(best))) best = code;
  }
  return best;
}

const rankSpc = (code: SpcCode) => (code === 'TSTM' ? 0 : SPC_LEVELS.indexOf(code) + 1);

type ThreatKind = 'tornado' | 'wind' | 'hail';

/** SPC's probability-to-categorical conversion (without significant-severe hatching). */
const PROBABILITY_TO_SPC: Record<ThreatKind, Array<[number, SpcCode]>> = {
  tornado: [[45, 'HIGH'], [30, 'MDT'], [10, 'ENH'], [5, 'SLGT'], [2, 'MRGL']],
  wind: [[60, 'MDT'], [30, 'ENH'], [15, 'SLGT'], [5, 'MRGL']],
  hail: [[60, 'MDT'], [30, 'ENH'], [15, 'SLGT'], [5, 'MRGL']],
};
const THREAT_ORDER: ThreatKind[] = ['tornado', 'wind', 'hail'];
const THREAT_TEXT: Record<ThreatKind, string> = {
  tornado: 'Tornadoes are the main threat',
  wind: 'Damaging wind is the main threat',
  hail: 'Large hail is the main threat',
};
function probabilityKind(hazard: LocationHazard): ThreatKind | null {
  if (hazard.officialSource !== 'SPC' || hazard.probability == null) return null;
  const match = String(hazard.officialCategory ?? '').trim().toLowerCase().match(/^(tornado|wind|hail)\b/);
  return match ? match[1] as ThreatKind : null;
}

/** SPC hazard probability within 25 miles, per kind, for one day. */
function probabilitiesFor(hazards: LocationHazard[], dayIndex: number): Record<ThreatKind, number | null> {
  const out: Record<ThreatKind, number | null> = { tornado: null, wind: null, hail: null };
  for (const hazard of hazards) {
    const kind = probabilityKind(hazard);
    if (!kind || hazard.dayIndex !== dayIndex) continue;
    const value = Number(hazard.probability);
    if (Number.isFinite(value) && (out[kind] == null || value > out[kind]!)) out[kind] = value;
  }
  return out;
}

/** The hazard whose probability maps to the highest SPC category. Ties go tornado, wind, hail. */
export function mainThreat(hazards: LocationHazard[], dayIndex: number): { kind: ThreatKind; text: string } | null {
  const probabilities = probabilitiesFor(hazards, dayIndex);
  let best: { kind: ThreatKind; rank: number } | null = null;
  for (const kind of THREAT_ORDER) {
    const value = probabilities[kind];
    if (value == null) continue;
    const code = PROBABILITY_TO_SPC[kind].find(([threshold]) => value >= threshold)?.[1];
    if (!code) continue;
    const rank = rankSpc(code);
    if (!best || rank > best.rank) best = { kind, rank };
  }
  return best ? { kind: best.kind, text: THREAT_TEXT[best.kind] } : null;
}

/** Days whose NWS forecast wind reaches the severe criterion. Lighter wind never reaches this page. */
export function severeGusts(daily: DailyRow[]): Array<{ dayIndex: number; mph: number }> {
  const out: Array<{ dayIndex: number; mph: number }> = [];
  daily.slice(0, WEEK_DAYS).forEach((day, dayIndex) => {
    const values = (day.wind.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
    const mph = values.length ? Math.max(...values) : null;
    if (mph != null && mph >= SEVERE_GUST_MPH) out.push({ dayIndex, mph });
  });
  return out;
}

const gustNote = (mph: number) => `NWS forecast: gusts near ${mph} mph`;

/* ── The week ahead ───────────────────────────────────────────────────── */

export type AxisRow =
  | { kind: 'level'; key: string; day: string; category: string; ratio: number; verdict: string; official: string; notes: string[] }
  | { kind: 'tstm'; key: string; day: string; category: 'spc-tstm'; verdict: string; official: string; notes: string[] }
  /** `span`: how many consecutive days this quiet run covers (one column per day). */
  | { kind: 'quiet'; key: string; day: string; span: number; text: string; notes: string[] };

export interface AxisBlock {
  source: 'SPC' | 'WPC';
  title: string;
  /** Tick labels, long and short. */
  ticks: Array<{ name: string; short: string }>;
  rows: AxisRow[];
  /** Set when nothing in Days 1–3 needs a row: the whole block is this one line. */
  empty: string | null;
}

type DayState = { kind: 'level'; code: string } | { kind: 'tstm'; code: string } | { kind: 'none' } | { kind: 'missing' };

function buildBlock(
  source: 'SPC' | 'WPC',
  states: DayState[],
  notesByDay: string[][],
  now: Date,
  zone: string,
): AxisBlock {
  const spc = source === 'SPC';
  const quietText = (kind: 'none' | 'missing') => spc
    ? kind === 'none' ? 'No severe storms in SPC’s outlook' : 'SPC outlook unavailable right now'
    : kind === 'none' ? 'No flooding risk in WPC’s outlook' : 'WPC rainfall outlook unavailable right now';

  const rows: AxisRow[] = [];
  let run: { kind: 'none' | 'missing'; days: number[] } | null = null;
  const flush = () => {
    if (!run) return;
    rows.push({ kind: 'quiet', key: `${run.kind}-${run.days[0]}`, day: dayRange(run.days.map(day => dayLabel(day, now, zone))), span: run.days.length, text: quietText(run.kind), notes: [] });
    run = null;
  };

  states.forEach((state, dayIndex) => {
    const day = dayLabel(dayIndex, now, zone);
    const notes = notesByDay[dayIndex] ?? [];
    if (state.kind === 'none' || state.kind === 'missing') {
      // A day with its own note can't hide inside a collapsed run.
      if (notes.length) {
        flush();
        rows.push({ kind: 'quiet', key: `${state.kind}-${dayIndex}`, day, span: 1, text: quietText(state.kind), notes });
      } else if (run && run.kind === state.kind) {
        run.days.push(dayIndex);
      } else {
        flush();
        run = { kind: state.kind, days: [dayIndex] };
      }
      return;
    }
    flush();
    if (state.kind === 'tstm') {
      rows.push({ kind: 'tstm', key: `tstm-${dayIndex}`, day, category: 'spc-tstm', verdict: SPC_COPY.TSTM.verdict, official: spcOfficial('TSTM'), notes });
      return;
    }
    const code = state.code;
    rows.push(spc
      ? { kind: 'level', key: `level-${dayIndex}`, day, category: `spc-${code.toLowerCase()}`, ratio: spcRatio(code as SpcCode) ?? 0, verdict: SPC_COPY[code as SpcCode].verdict, official: spcOfficial(code as SpcCode), notes }
      : { kind: 'level', key: `level-${dayIndex}`, day, category: `ero-${code.toLowerCase()}`, ratio: eroRatio(code as EroCode), verdict: ERO_COPY[code as EroCode].verdict, official: eroOfficial(code as EroCode), notes });
  });
  flush();

  let empty: string | null = null;
  const only = rows[0];
  if (rows.length === 1 && only.kind === 'quiet' && !only.notes.length) {
    const allNone = states.every(state => state.kind === 'none');
    empty = allNone ? `${only.text} through ${dayLabel(states.length - 1, now, zone)}.` : `${only.text}.`;
  }

  const levels = spc ? SPC_LEVELS.map(code => SPC_COPY[code]) : ERO_LEVELS.map(code => ERO_COPY[code]);
  return {
    source,
    title: spc ? 'Thunderstorms' : 'Flooding',
    ticks: levels.map(level => ({ name: level.name, short: level.short })),
    rows,
    empty,
  };
}

export interface WeekModel {
  storms: AxisBlock;
  flood: AxisBlock;
  /** Days 4–7: outlooks don't reach that far. */
  beyond: { days: string; text: string; notes: string[] };
}

export function buildWeek(
  hazards: LocationHazard[],
  coverage: OutlookCoverage,
  daily: DailyRow[],
  now: Date,
  zone: string,
): WeekModel {
  const gusts = severeGusts(daily);
  const days = Array.from({ length: OUTLOOK_DAYS }, (_, dayIndex) => dayIndex);

  const stormStates: DayState[] = days.map(dayIndex => {
    if (!coverage.spc.includes(dayIndex)) return { kind: 'missing' };
    const code = spcCategoryFor(hazards, dayIndex);
    if (!code) return { kind: 'none' };
    return code === 'TSTM' ? { kind: 'tstm', code } : { kind: 'level', code };
  });
  const stormNotes = days.map(dayIndex => {
    const notes: string[] = [];
    const state = stormStates[dayIndex];
    const threat = state.kind === 'level' ? mainThreat(hazards, dayIndex) : null;
    if (threat) notes.push(threat.text);
    const gust = gusts.find(entry => entry.dayIndex === dayIndex);
    if (gust) notes.push(gustNote(gust.mph));
    return notes;
  });

  const floodStates: DayState[] = days.map(dayIndex => {
    if (!coverage.ero.includes(dayIndex)) return { kind: 'missing' };
    const code = eroCategoryFor(hazards, dayIndex);
    return code ? { kind: 'level', code } : { kind: 'none' };
  });

  const later = Array.from({ length: WEEK_DAYS - OUTLOOK_DAYS }, (_, offset) => OUTLOOK_DAYS + offset);
  return {
    storms: buildBlock('SPC', stormStates, stormNotes, now, zone),
    flood: buildBlock('WPC', floodStates, [], now, zone),
    beyond: {
      days: dayRange(later.map(dayIndex => dayLabel(dayIndex, now, zone))),
      text: 'Outlooks aren’t issued this far ahead yet.',
      notes: gusts.filter(gust => gust.dayIndex >= OUTLOOK_DAYS).map(gust => `${gustNote(gust.mph)} ${dayLabel(gust.dayIndex, now, zone)}.`),
    },
  };
}

/* ── Alerts ───────────────────────────────────────────────────────────── */

/** Sign field, keyed to the official NWS map color. */
export type SignEvent = 'tor' | 'svr' | 'ffw' | 'toa' | 'sva' | 'ffa' | 'sps';

export interface AlertLine {
  id: string;
  event: string;
  until: string | null;
}

const eventOf = (alert: NWSAlertFeature) => (alert.properties.event || '').trim();
const isSps = (alert: NWSAlertFeature) => /^special weather statement$/i.test(eventOf(alert));

const WATCH_ORDER = ['tornado watch', 'severe thunderstorm watch', 'flash flood watch', 'flood watch'];

function isWatch(alert: NWSAlertFeature): boolean {
  return WATCH_ORDER.includes(eventOf(alert).toLowerCase());
}

/** Thunderstorm Special Weather Statements reach the top banner; other statements don't. */
function isStormStatement(alert: NWSAlertFeature): boolean {
  return isSps(alert) && isDashboardTopBannerAlert(alert);
}

function isWarning(alert: NWSAlertFeature): boolean {
  return isDashboardTopBannerAlert(alert) && !isSps(alert);
}

function signEventFor(alert: NWSAlertFeature): SignEvent {
  const event = eventOf(alert).toLowerCase();
  if (event === 'tornado warning') return 'tor';
  if (event === 'flash flood warning') return 'ffw';
  if (event === 'tornado watch') return 'toa';
  if (event === 'severe thunderstorm watch') return 'sva';
  if (event === 'flash flood watch' || event === 'flood watch') return 'ffa';
  if (event === 'special weather statement') return 'sps';
  return 'svr';
}

const alertId = (alert: NWSAlertFeature) => normalizeOfficialAlertId(alert.id || alert.properties.id);
const alertEnd = (alert: NWSAlertFeature) => alert.properties.ends || alert.properties.expires || null;

export function alertLine(alert: NWSAlertFeature, now: Date, zone: string): AlertLine {
  return { id: alertId(alert), event: eventOf(alert) || 'Weather alert', until: untilText(alertEnd(alert), now, zone) };
}

/** "Forecasters are watching your area…" lines for SPC MCDs and WPC MPDs covering the point. */
function watchingLines(discussions: LocalDiscussion[]): string[] {
  const lines = discussions.map(discussion => {
    if (discussion.source === 'WPC') return 'Forecasters are watching your area for heavy rain.';
    return discussion.watchProbability != null
      ? `Forecasters are watching your area. A watch is ${discussion.watchProbability}% likely.`
      : 'Forecasters are watching your area for severe storms.';
  });
  return [...new Set(lines)];
}

/* ── The top of the page ──────────────────────────────────────────────── */

export type SignKind = 'emergency' | 'warning' | 'watch';

export interface AlertTop extends WarningCopy {
  kind: SignKind;
  alert: NWSAlertFeature;
  id: string;
  event: SignEvent;
  hazards: string | null;
  until: string | null;
  others: AlertLine[];
  watching: string[];
  /** The one-sentence screen-reader announcement for a new top alert. */
  announcement: string;
}

export interface OutlookTop {
  kind: 'outlook';
  source: 'SPC' | 'WPC';
  category: string;
  headline: string;
  official: string;
  threat: string | null;
  command: string;
  also: string | null;
  watching: string[];
  advisories: AlertLine[];
}

export interface CalmTop {
  kind: 'calm';
  message: string;
  watching: string[];
  advisories: AlertLine[];
}

export type TopModel = AlertTop | OutlookTop | CalmTop;

interface TopInput {
  alerts: NWSAlertFeature[];
  hazards: LocationHazard[];
  coverage: OutlookCoverage;
  discussions: LocalDiscussion[];
  now: Date;
  zone: string;
}

/** True when the Severe page can lead with this alert on its sign (the home warning's "What to do now" target). */
export function hasSevereSign(alert: NWSAlertFeature): boolean {
  return isSevereTabAlert(alert) && (isWarning(alert) || isWatch(alert) || isStormStatement(alert));
}

/** Alerts that sit on the sign: banner warnings, then watches and storm statements. */
function signAlerts(alerts: NWSAlertFeature[]): { warnings: NWSAlertFeature[]; watches: NWSAlertFeature[] } {
  const warnings = alerts.filter(isWarning).sort(compareAlertPriority);
  const watches = alerts.filter(alert => isWatch(alert) || isStormStatement(alert)).sort((a, b) => {
    const rank = (alert: NWSAlertFeature) => { const index = WATCH_ORDER.indexOf(eventOf(alert).toLowerCase()); return index < 0 ? WATCH_ORDER.length : index; };
    return rank(a) - rank(b);
  });
  return { warnings, watches };
}

/** Advisories and statements in scope that never reach the sign. */
function otherAlerts(alerts: NWSAlertFeature[], now: Date, zone: string): AlertLine[] {
  return alerts.filter(alert => !isWarning(alert) && !isWatch(alert) && !isStormStatement(alert)).map(alert => alertLine(alert, now, zone));
}

/** The worst Day 1–3 category per source, earliest day on ties. */
function worstDay<T extends string>(categoryFor: (day: number) => T | null, ratio: (code: T) => number | null) {
  let best: { dayIndex: number; code: T; ratio: number } | null = null;
  for (let dayIndex = 0; dayIndex < OUTLOOK_DAYS; dayIndex += 1) {
    const code = categoryFor(dayIndex);
    const value = code ? ratio(code) : null;
    if (code && value != null && (!best || value > best.ratio)) best = { dayIndex, code, ratio: value };
  }
  return best;
}

/** Exactly one element tops the page. The first matching state wins. */
export function selectTop({ alerts, hazards, coverage, discussions, now, zone }: TopInput): TopModel {
  const watching = watchingLines(discussions);
  const { warnings, watches } = signAlerts(alerts);
  const top = warnings[0] ?? watches[0];

  if (top) {
    const copy = warningCopy(top);
    const kind: SignKind = copy.band ? 'emergency' : warnings.length ? 'warning' : 'watch';
    const until = untilText(alertEnd(top), now, zone);
    const others = [...warnings, ...watches].filter(alert => alert !== top).map(alert => alertLine(alert, now, zone));
    const announcement = [
      `${eventOf(top)}${until ? ` until ${until}` : ''}.`,
      copy.lead,
      copy.command,
    ].filter(Boolean).join(' ');
    return { kind, alert: top, id: alertId(top), event: signEventFor(top), ...copy, hazards: hazardLine(top), until, others, watching, announcement };
  }

  const advisories = otherAlerts(alerts, now, zone);
  const storms = worstDay(day => spcCategoryFor(hazards, day), spcRatio);
  const flood = worstDay(day => eroCategoryFor(hazards, day), code => eroRatio(code));
  const stormsSign = storms && SPC_COPY[storms.code].headline ? storms : null;
  const floodSign = flood && ERO_COPY[flood.code].headline ? flood : null;

  if (stormsSign || floodSign) {
    // Each code's position on its own official scale decides the lead; storms win ties.
    const leadStorms = !!stormsSign && (!floodSign || stormsSign.ratio >= floodSign.ratio);
    const when = (dayIndex: number) => dayPhrase(dayIndex, now, zone);
    const command = (dayIndex: number) => `Keep alerts turned on ${when(dayIndex)} and know where you’d shelter.`;
    if (leadStorms && stormsSign) {
      const threat = stormsSign.dayIndex < 2 ? mainThreat(hazards, stormsSign.dayIndex) : null;
      return {
        kind: 'outlook', source: 'SPC', category: `spc-${stormsSign.code.toLowerCase()}`,
        headline: `${SPC_COPY[stormsSign.code].headline} ${when(stormsSign.dayIndex)}`,
        official: `${spcOfficial(stormsSign.code, true)}.`,
        threat: threat ? `${threat.text}.` : null,
        command: command(stormsSign.dayIndex),
        also: floodSign ? `Also: ${ERO_COPY[floodSign.code].verdict.toLowerCase()} ${when(floodSign.dayIndex)} (${eroOfficial(floodSign.code, true)}).` : null,
        watching, advisories,
      };
    }
    const lead = floodSign!;
    return {
      kind: 'outlook', source: 'WPC', category: `ero-${lead.code.toLowerCase()}`,
      headline: `${ERO_COPY[lead.code].headline} ${when(lead.dayIndex)}`,
      official: `${eroOfficial(lead.code, true)}.`,
      threat: null,
      command: command(lead.dayIndex),
      also: stormsSign ? `Also: ${SPC_COPY[stormsSign.code].verdict.toLowerCase()} ${when(stormsSign.dayIndex)} (${spcOfficial(stormsSign.code, true)}).` : null,
      watching, advisories,
    };
  }

  const lastDay = dayLabel(OUTLOOK_DAYS - 1, now, zone);
  const fullyCovered = Array.from({ length: OUTLOOK_DAYS }, (_, day) => day)
    .every(day => coverage.spc.includes(day) && coverage.ero.includes(day));
  if (!fullyCovered) {
    return { kind: 'calm', message: 'No severe weather alerts for your location right now.', watching, advisories };
  }
  const marginal: string[] = [];
  if (storms?.code === 'MRGL') marginal.push(`${SPC_COPY.MRGL.verdict} ${dayPhrase(storms.dayIndex, now, zone)} (${spcOfficial('MRGL', true)}).`);
  if (flood?.code === 'MRGL') marginal.push(`${ERO_COPY.MRGL.verdict} ${dayPhrase(flood.dayIndex, now, zone)} (${eroOfficial('MRGL', true)}).`);
  const message = marginal.length
    ? `${marginal.join(' ')} Nothing more through ${lastDay}.`
    : `No severe storms or flooding expected through ${lastDay}.`;
  return { kind: 'calm', message, watching, advisories };
}

/** Source failures as one plain line each. Winter outlook failures don't belong on this page. */
export function sourceErrors(errors: string[], alertsError: string | null): string[] {
  const out: string[] = [];
  if (errors.some(error => /^SPC\b/.test(error))) out.push('Can’t load SPC outlooks right now. Warnings below are still live.');
  if (errors.some(error => /^WPC\b/.test(error))) out.push('Can’t load the WPC rainfall outlook right now.');
  if (alertsError) out.push('Can’t load NWS alerts right now. Check weather.gov for warnings.');
  return out;
}
