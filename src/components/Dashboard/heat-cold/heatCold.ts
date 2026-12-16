import type { OpenMeteoHour } from '@edgewarn/web-utils/net';
import { steadmanApparentTemperature, convertMilesPerHour } from '@edgewarn/web-utils/met';
import { hourLabel } from '../utils/timeLabels';

export type Season = 'heat' | 'cold';
export type Risk = 'Low' | 'Moderate' | 'High' | 'Extreme';
export type ElevatedRisk = Exclude<Risk, 'Low'>;

export const RISK_ABBREVIATION: Record<Risk, string> = { Low: 'LOW', Moderate: 'MDT', High: 'HIGH', Extreme: 'XTR' };
export type Unit = 'F' | 'C';

// Feels-like thresholds in °F. Heat starts at or above the value, cold at or below it.
export const THRESHOLDS: Record<Season, Record<ElevatedRisk, number>> = {
  heat: { Moderate: 90, High: 100, Extreme: 110 },
  cold: { Moderate: 32, High: 0, Extreme: -20 },
};
const WARM_NIGHT_VERY_LIMITED = 80;
const WARM_NIGHT_LIMITED = 75;
const WARM_NIGHT_REDUCED = 70;
const NIGHT_START_HOUR = 18;
const NIGHT_END_HOUR = 9;
const HOUR_MS = 3_600_000;
const OUTLOOK_HOURS = 24;
const WEEK_DAYS = 7;
const MIN_STRETCH_DAYS = 2;
const HEAT_SEASON_MIDPOINT = 55;
const COPY_EXTRAS = 2;

const alertPattern = /^(Heat Advisory|Extreme Heat Watch|Extreme Heat Warning|Cold Weather Advisory|Extreme Cold Watch|Extreme Cold Warning|Frost Advisory|Freeze Watch|Freeze Warning)$/i;
export const isHeatColdAlert = (event: string) => alertPattern.test(event);

function rank(risk: Risk): number {
  return { Low: 0, Moderate: 1, High: 2, Extreme: 3 }[risk];
}

export function feelsLike(hour: OpenMeteoHour): number | null {
  // Open-Meteo's apparent temperature is the canonical feels-like value for
  // this forecast. Keep the local Steadman estimate only as a fallback.
  return hour.apparentTemperature ?? steadmanApparentTemperature(hour.temperature, hour.humidity, hour.windSpeed);
}

function riskFor(season: Season, feels: number | null): Risk {
  if (feels == null || !Number.isFinite(feels)) return 'Low';
  const limits = THRESHOLDS[season];
  const reached = (limit: number) => (season === 'heat' ? feels >= limit : feels <= limit);
  if (reached(limits.Extreme)) return 'Extreme';
  if (reached(limits.High)) return 'High';
  if (reached(limits.Moderate)) return 'Moderate';
  return 'Low';
}
export const heatRisk = (feels: number | null) => riskFor('heat', feels);
export const coldRisk = (feels: number | null) => riskFor('cold', feels);

interface Assessment { season: Season | null; level: Risk }

/** The one place an hour is graded. Heat and cold thresholds never overlap. */
export function assessHour(hour: OpenMeteoHour): Assessment {
  const feels = feelsLike(hour);
  const heat = heatRisk(feels);
  if (heat !== 'Low') return { season: 'heat', level: heat };
  const cold = coldRisk(feels);
  if (cold !== 'Low') return { season: 'cold', level: cold };
  return { season: null, level: 'Low' };
}

function worstOf(hours: OpenMeteoHour[]): Assessment {
  return hours.reduce<Assessment>((best, hour) => {
    const next = assessHour(hour);
    return rank(next.level) > rank(best.level) ? next : best;
  }, { season: null, level: 'Low' });
}

// ---------- Units and time formatting ----------

function toDisplay(value: number, unit: Unit): number {
  return Math.round(unit === 'C' ? (value - 32) * 5 / 9 : value);
}
export function formatTemp(value: number | null | undefined, unit: Unit): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${toDisplay(value, unit)}°${unit}`;
}
export function formatDegrees(value: number | null | undefined, unit: Unit): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${toDisplay(value, unit)}°`;
}
export function formatWind(mph: number | null | undefined, unit: Unit): string {
  if (mph == null || !Number.isFinite(mph)) return '—';
  const wind = unit === 'C' ? 'km/h' : 'mph';
  return `${Math.round(convertMilesPerHour(mph, wind))} ${wind}`;
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const dayName = (time: string, zone: string) => new Date(time).toLocaleDateString('en-US', { weekday: 'short', timeZone: zone });
const dayKey = (time: string, zone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date(time));
export const dayAndHour = (time: string, zone: string) => clean(new Date(time).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: zone }));
const hourOfDay = (time: string, zone: string) => Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zone }).format(new Date(time)));
const previousDay = (key: string) => {
  const day = new Date(`${key}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
};

/** "1 to 6 PM" when both ends share a period, otherwise "11 AM to 2 PM". */
export function windowText(startTime: string, endTime: string, zone: string): string {
  const start = hourLabel(startTime, zone);
  const end = hourLabel(endTime, zone);
  const [startNumber, startPeriod] = start.split(' ');
  return startPeriod === end.split(' ')[1] ? `${startNumber} to ${end}` : `${start} to ${end}`;
}

// ---------- Windows, nights and stretches ----------

interface RiskWindow { start: string; end: string }

/** The first run of consecutive hours at or above `level` for `season`. */
export function riskWindow(hours: OpenMeteoHour[], season: Season, level: ElevatedRisk): RiskWindow | null {
  let start: OpenMeteoHour | null = null;
  let last: OpenMeteoHour | null = null;
  for (const hour of hours) {
    const assessed = assessHour(hour);
    const inside = assessed.season === season && rank(assessed.level) >= rank(level);
    if (inside && start && last && Date.parse(hour.time) - Date.parse(last.time) === HOUR_MS) { last = hour; continue; }
    if (start) break;
    if (inside) { start = hour; last = hour; }
  }
  return start && last ? { start: start.time, end: new Date(Date.parse(last.time) + HOUR_MS).toISOString() } : null;
}

export interface Night { key: string; lowAir: number | null; lowAirTime: string | null; lowFeels: number | null }

/** Nights run from 6 PM on day D to 9 AM on day D+1, in the forecast's time zone. */
export function overnightLows(hours: OpenMeteoHour[], zone: string): Night[] {
  const nights = new Map<string, OpenMeteoHour[]>();
  for (const hour of hours) {
    const clock = hourOfDay(hour.time, zone);
    if (clock < NIGHT_START_HOUR && clock >= NIGHT_END_HOUR) continue;
    const day = dayKey(hour.time, zone);
    const key = clock >= NIGHT_START_HOUR ? day : previousDay(day);
    nights.set(key, [...(nights.get(key) ?? []), hour]);
  }
  return [...nights].map(([key, group]) => {
    const air = group.filter(hour => hour.temperature != null);
    const lowest = air.reduce<OpenMeteoHour | null>((best, hour) => !best || hour.temperature! < best.temperature! ? hour : best, null);
    const feels = group.map(feelsLike).filter((value): value is number => value != null);
    return { key, lowAir: lowest?.temperature ?? null, lowAirTime: lowest?.time ?? null, lowFeels: feels.length ? Math.min(...feels) : null };
  });
}

export interface DaySummary {
  key: string;
  label: string;
  partial: boolean;
  season: Season | null;
  level: Risk;
  highFeels: number | null;
  lowFeels: number | null;
}

export function summarizeDays(hours: OpenMeteoHour[], zone: string): DaySummary[] {
  const groups = new Map<string, OpenMeteoHour[]>();
  for (const hour of hours) {
    const key = dayKey(hour.time, zone);
    groups.set(key, [...(groups.get(key) ?? []), hour]);
  }
  return [...groups].slice(0, WEEK_DAYS).map(([key, group], index) => {
    const feels = group.map(feelsLike).filter((value): value is number => value != null);
    const worst = worstOf(group);
    return {
      key,
      label: index === 0 ? 'Today' : dayName(group[0].time, zone),
      partial: index === 0 && group.length < OUTLOOK_HOURS,
      season: worst.season,
      level: worst.level,
      highFeels: feels.length ? Math.max(...feels) : null,
      lowFeels: feels.length ? Math.min(...feels) : null,
    };
  });
}

export type Stretch = { kind: 'run'; season: Season; from: string; to: string } | { kind: 'count'; season: Season; count: number };

/** Longest run of consecutive risky days, else a count of risky days. */
export function findStretch(days: DaySummary[]): Stretch | null {
  let best: { season: Season; start: number; end: number } | null = null;
  let current: { season: Season; start: number; end: number } | null = null;
  days.forEach((day, index) => {
    if (day.season == null || day.level === 'Low') { current = null; return; }
    current = current && current.season === day.season ? { ...current, end: index } : { season: day.season, start: index, end: index };
    if (!best || current.end - current.start > best.end - best.start) best = current;
  });
  const run = best as { season: Season; start: number; end: number } | null;
  if (run && run.end - run.start + 1 >= MIN_STRETCH_DAYS) return { kind: 'run', season: run.season, from: days[run.start].label, to: days[run.end].label };
  for (const season of ['heat', 'cold'] as const) {
    const count = days.filter(day => day.season === season && day.level !== 'Low').length;
    if (count >= MIN_STRETCH_DAYS) return { kind: 'count', season, count };
  }
  return null;
}
export function stretchText(stretch: Stretch): string {
  const word = stretch.season === 'heat' ? 'hot' : 'cold';
  return stretch.kind === 'run'
    ? `${word === 'hot' ? 'Hot' : 'Cold'} stretch ${stretch.from} to ${stretch.to}.`
    : `${stretch.count} ${word} days this week.`;
}

// ---------- Copy ----------

interface LevelCopy { command: (window: string | null) => string; extras: string[] }
interface SeasonCopy {
  noun: string;
  thresholdLabel: string;
  comparison: string;
  night: string;
  levels: Record<ElevatedRisk, LevelCopy>;
}
const withWindow = (sentence: string) => (window: string | null) => `${sentence}${window ? ` ${window}` : ''}.`;

/** Direct instructions based on NWS heat and cold safety guidance. */
export const RISK_COPY: Record<Season, SeasonCopy> = {
  heat: {
    noun: 'heat',
    thresholdLabel: 'heat risk starts',
    comparison: 'Above',
    night: 'Run the AC overnight, or go to a cooling center if you have none.',
    levels: {
      Moderate: { command: withWindow('Limit time outside'), extras: ['Drink water before you feel thirsty.', 'Take breaks in the shade.'] },
      High: { command: withWindow('Stay out of the sun'), extras: ['Check on older neighbors.', 'Never leave kids or pets in a parked car.'] },
      Extreme: { command: withWindow('Stay inside'), extras: ['Go to a cooling center if you have no AC.', 'Check on older neighbors today.'] },
    },
  },
  cold: {
    noun: 'cold',
    thresholdLabel: 'cold risk starts',
    comparison: 'Below',
    night: 'Keep the heat on and bring pets inside tonight.',
    levels: {
      Moderate: { command: withWindow('Wear layers and a hat outside'), extras: ['Cover exposed skin.', 'Keep pets inside.'] },
      High: { command: withWindow('Limit time outside'), extras: ['Cover all exposed skin.', 'Check on older neighbors tonight.'] },
      Extreme: { command: withWindow('Stay inside'), extras: ['Frostbite can set in within minutes.', 'Check on neighbors who live alone.'] },
    },
  },
};

// ---------- The top-of-page model ----------

export interface OfficialAlert { event: string; id: string; until: string | null }
export interface SignModel {
  season: Season;
  level: ElevatedRisk;
  official: { primary: OfficialAlert; others: OfficialAlert[]; until: string | null } | null;
  command: string;
  extras: string[];
  windowLine: string | null;
  also: string | null;
}
type TopModel =
  | { kind: 'sign'; sign: SignModel }
  | { kind: 'calm'; message: string };

function officialTone(event: string): { season: Season; level: ElevatedRisk } {
  const season: Season = /heat/i.test(event) ? 'heat' : 'cold';
  if (/extreme .*warning/i.test(event)) return { season, level: 'Extreme' };
  if (/warning/i.test(event)) return { season, level: 'High' };
  return { season, level: 'Moderate' };
}

function isComplete(hours: OpenMeteoHour[]): boolean {
  return hours.length === OUTLOOK_HOURS
    && hours.every(hour => { const feels = feelsLike(hour); return feels != null && Number.isFinite(feels); })
    && hours.every((hour, index) => index === 0 || Date.parse(hour.time) - Date.parse(hours[index - 1].time) === HOUR_MS);
}

interface SeasonPeak { season: Season; level: ElevatedRisk; hour: OpenMeteoHour; value: number }
function peakFor(timeline: OpenMeteoHour[], season: Season): SeasonPeak | null {
  let best: SeasonPeak | null = null;
  for (const hour of timeline) {
    const assessed = assessHour(hour);
    if (assessed.season !== season || assessed.level === 'Low') continue;
    const value = feelsLike(hour)!;
    const beats = !best || rank(assessed.level) > rank(best.level)
      || (rank(assessed.level) === rank(best.level) && (season === 'heat' ? value > best.value : value < best.value));
    if (beats) best = { season, level: assessed.level, hour, value };
  }
  return best;
}

function forecastSign(timeline: OpenMeteoHour[], zone: string, unit: Unit, forced?: { season: Season; level: ElevatedRisk }): Omit<SignModel, 'official'> | null {
  const heat = peakFor(timeline, 'heat');
  const cold = peakFor(timeline, 'cold');
  const peaks = [heat, cold].filter((peak): peak is SeasonPeak => peak != null);
  if (!peaks.length) return null;
  const sorted = [...peaks].sort((a, b) => rank(b.level) - rank(a.level) || Date.parse(a.hour.time) - Date.parse(b.hour.time));
  const main = forced ? peaks.find(peak => peak.season === forced.season) : sorted[0];
  if (!main) return null;
  const other = peaks.find(peak => peak.season !== main.season);
  const copy = RISK_COPY[main.season];
  const window = riskWindow(timeline, main.season, main.level);
  const windowLabel = window ? windowText(window.start, window.end, zone) : null;
  const limit = formatTemp(THRESHOLDS[main.season][main.level], unit);
  return {
    season: main.season,
    level: main.level,
    command: copy.levels[main.level].command(windowLabel),
    extras: copy.levels[main.level].extras.slice(0, COPY_EXTRAS),
    windowLine: `Feels like ${formatTemp(main.value, unit)} at ${hourLabel(main.hour.time, zone)}.${windowLabel ? ` ${copy.comparison} ${limit} from ${windowLabel}.` : ''}`,
    also: other ? `${RISK_COPY[other.season].noun[0].toUpperCase()}${RISK_COPY[other.season].noun.slice(1)} risk also reaches ${other.level} at ${hourLabel(other.hour.time, zone)}.` : null,
  };
}

export function buildTop(timeline: OpenMeteoHour[], zone: string, unit: Unit, alerts: OfficialAlert[]): TopModel {
  if (alerts.length) {
    const ranked = [...alerts].sort((a, b) => rank(officialTone(b.event).level) - rank(officialTone(a.event).level));
    const [primary, ...others] = ranked;
    const tone = officialTone(primary.event);
    const forecast = isComplete(timeline) ? forecastSign(timeline, zone, unit, tone) : null;
    const copy = RISK_COPY[tone.season].levels[tone.level];
    return {
      kind: 'sign',
      sign: {
        season: tone.season,
        level: tone.level,
        official: { primary, others, until: primary.until },
        command: forecast?.command ?? copy.command(null),
        extras: forecast?.extras ?? copy.extras.slice(0, COPY_EXTRAS),
        windowLine: forecast?.windowLine ?? null,
        also: null,
      },
    };
  }
  if (!isComplete(timeline)) return { kind: 'calm', message: 'Some hours are missing. Check again later.' };
  const sign = forecastSign(timeline, zone, unit);
  if (sign) return { kind: 'sign', sign: { ...sign, official: null } };
  const values = timeline.map(feelsLike).filter((value): value is number => value != null);
  return { kind: 'calm', message: `No heat or cold concerns today. Feels like ${formatTemp(Math.min(...values), unit)} to ${formatTemp(Math.max(...values), unit)}.` };
}

/** Which season's levels the "More details" table explains. */
export function tableSeason(top: TopModel, timeline: OpenMeteoHour[]): Season {
  if (top.kind === 'sign') return top.sign.season;
  const values = timeline.map(feelsLike).filter((value): value is number => value != null);
  const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : HEAT_SEASON_MIDPOINT;
  return mean >= HEAT_SEASON_MIDPOINT ? 'heat' : 'cold';
}

export function reliefText(lowAir: number | null): string {
  if (lowAir == null) return 'Overnight low unavailable.';
  if (lowAir >= WARM_NIGHT_VERY_LIMITED) return 'Very little relief overnight.';
  if (lowAir >= WARM_NIGHT_LIMITED) return 'Little relief overnight.';
  if (lowAir >= WARM_NIGHT_REDUCED) return 'Some relief overnight.';
  return 'Cooler overnight.';
}
export const isWarmNight = (lowAir: number | null) => lowAir != null && lowAir >= WARM_NIGHT_LIMITED;

// ---------- Bar geometry (unitless ratios only; CSS turns them into sizes) ----------

export function barRatios(values: (number | null)[]): number[] {
  const valid = values.filter((value): value is number => value != null);
  if (!valid.length) return values.map(() => 0);
  const min = Math.min(...valid);
  const span = Math.max(...valid) - min;
  return values.map(value => value == null ? 0 : span === 0 ? 0.5 : (value - min) / span);
}
