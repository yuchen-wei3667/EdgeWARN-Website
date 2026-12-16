import { COVER_DAY_MOMENTS, DAILY_HISTORY, FRIDAY_NIGHT, RAIN_BAR, WIND } from '@/config/automation';
import {
  clockLabel, coverAdvice, dayFacts, factNote, likelyRun, pickTemplate, plainCopy, recentIds,
  type CoverHour, type CoverLayout, type CoverSun, type DailyHistoryEntry, type Fact, type FactId, type Fall,
} from './copy';

/**
 * The cover's design for one day: the leading fact, the layout
 * that leads on it, the words, and what each layout draws. Pure, like the rest of the model.
 */

/** A moment of the day as the timetable, the ribbon and the sentence's foot print it. */
export interface CoverMoment { label: string; hour: number; time: string; sub?: string }

/** What the adaptive sky is drawn from: the hour the headline is about, and the day's weather. */
export interface CoverSkyState {
  hour: number;
  altitudeDeg: number;
  /** Cloud over the day, 0 to 1. */
  cloud: number;
  /** Some hour of the day is likely wet; `falls` is what falls in those hours. */
  wet: boolean;
  falls: Fall[];
  /** Fog in the sky's hour. */
  fog: boolean;
  /** Gusts reach `WIND.topicGustMph`. */
  windy: boolean;
  seed: string;
}

/** The dial's centre figure and the line under it, and what its segments encode. */
export interface CoverDial { mode: 'wet' | 'wind' | 'temp'; centre: string; caption: string }

export interface CoverDesign {
  layout: CoverLayout;
  fact: FactId;
  templateId: string;
  adviceIds: string[];
  /** "Monday, November 16". */
  dateLine: string;
  /** The headline with `*figures*` marked; the sentence layout sets them bold. */
  copy: string;
  /** The headline as plain text. */
  head: string;
  /** The timetable's last line. */
  note: string;
  advice: string;
  sky: CoverSkyState;
  hours: CoverHour[];
  sun: CoverSun | null;
  moments: CoverMoment[];
  high: number | null;
  low: number | null;
  /** Lows and highs; yesterday's from the post log, tomorrow's from the forecast. */
  range: { yesterday: [number, number] | null; tomorrow: [number, number] | null };
  dial: CoverDial;
}

/**
 * The layouts that lead on each fact, best first. The picker takes the first one none of the last
 * `DAILY_HISTORY.layoutLookback` posts used, so a run of quiet days still rotates.
 */
export const LAYOUTS_FOR: Record<FactId, readonly CoverLayout[]> = {
  brief: ['sentence', 'ribbon', 'timetable'],
  rainWindow: ['dial', 'timetable', 'ribbon'],
  wetVsSchool: ['timetable', 'dial', 'ribbon'],
  gusts: ['dial', 'ribbon', 'sentence'],
  belowFreezingUntil: ['dial', 'range', 'ribbon'],
  heat: ['range', 'dial', 'sentence'],
  fog: ['ribbon', 'dial', 'sentence'],
  coldestSoFar: ['range', 'ribbon', 'sentence'],
  warmestSoFar: ['range', 'ribbon', 'sentence'],
  swing: ['range', 'ribbon', 'sentence'],
  vsYesterday: ['range', 'sentence', 'ribbon'],
  vsTomorrow: ['range', 'sentence', 'timetable'],
  sunsetVsPractice: ['timetable', 'ribbon', 'sentence'],
  gameNight: ['timetable', 'sentence', 'range'],
  greyDay: ['ribbon', 'sentence', 'timetable'],
  weekday: ['sentence', 'timetable', 'ribbon'],
  quietSky: ['sentence', 'ribbon', 'timetable'],
};

export function pickLayout(fact: FactId, history: DailyHistoryEntry[]): CoverLayout {
  const recent = history.slice(-DAILY_HISTORY.layoutLookback).map(entry => entry.layout);
  const options = LAYOUTS_FOR[fact];
  const fresh = options.find(layout => !recent.includes(layout));
  if (fresh) return fresh;
  // All used lately: the one used longest ago, so a layout never runs two days in a row.
  return [...options].sort((a, b) => recent.lastIndexOf(a) - recent.lastIndexOf(b))[0];
}

/** "6a", "Noon", "5p": the dial's centre. */
const dialHour = (hour: number) => (hour === 12 ? 'Noon' : hour === 24 ? '12a' : hour < 12 ? `${hour}a` : `${hour - 12}p`);

function dialFor(hours: CoverHour[], nowHour: number, lead: Fact, start: string, walkIn: number | null): CoverDial {
  const run = likelyRun(hours, nowHour) ?? likelyRun(hours, hours[0]?.hour ?? 0);
  if (run) {
    return { mode: 'wet', centre: `${dialHour(run.from)}–${dialHour(run.to)}`, caption: `${run.what.toLowerCase()}, up to ${run.peak}%` };
  }
  const gusts = hours.filter(hour => hour.gust != null);
  const peak = gusts.length ? gusts.reduce((best, hour) => (hour.gust! > best.gust! ? hour : best)) : null;
  if (peak && peak.gust! >= WIND.topicGustMph) return { mode: 'wind', centre: `${peak.gust} mph`, caption: `gusts, around ${clockLabel(peak.hour)}` };
  if (lead.id === 'belowFreezingUntil' && walkIn != null) {
    const thaw = hours.find(hour => (hour.temp ?? -Infinity) > 32 && hour.hour > lead.hour);
    return { mode: 'temp', centre: `${walkIn}°`, caption: thaw ? `${start}, below 32° until ${clockLabel(thaw.hour)}` : start };
  }
  const fog = hours.filter(hour => hour.fog);
  if (fog.length) return { mode: 'temp', centre: dialHour(fog.at(-1)!.hour + 1), caption: 'fog lifts' };
  const temps = hours.filter(hour => hour.temp != null);
  if (!temps.length) return { mode: 'temp', centre: '–', caption: 'temperature not available' };
  const warmest = temps.reduce((best, hour) => (hour.temp! > best.temp! ? hour : best));
  return { mode: 'temp', centre: `${warmest.temp}°`, caption: `high, around ${clockLabel(warmest.hour)}` };
}

interface CoverDesignInput {
  hours: CoverHour[];
  nowHour: number;
  schoolDay: boolean;
  weekday: number;
  dateKey: string;
  dateLine: string;
  high: number | null;
  low: number | null;
  tomorrow: { name: string; high: number | null; low: number | null } | null;
  history: DailyHistoryEntry[];
  sun: CoverSun | null;
  skyWord: string;
  cloud: number;
  hazardBrief: string | null;
  /** The wear tiles' labels, in order. */
  advice: string[];
  /** The sun's altitude (degrees) at a local hour of the day. */
  altitudeAt: (hour: number) => number;
}

export function buildCoverDesign(input: CoverDesignInput): CoverDesign {
  const { hours, schoolDay, weekday, dateKey, history, sun } = input;
  const recent = history.slice(-DAILY_HISTORY.recent);
  const base = schoolDay ? COVER_DAY_MOMENTS.school : COVER_DAY_MOMENTS.off;
  const game = schoolDay && weekday === 5 && sun != null && sun.set < FRIDAY_NIGHT.from;
  const moments: CoverMoment[] = [...base.slice(0, 4), game ? COVER_DAY_MOMENTS.game : base[4]].map(moment => ({ ...moment }));

  const facts = dayFacts({
    hours, nowHour: input.nowHour, schoolDay, weekday, dateKey, high: input.high, low: input.low, moments,
    tomorrow: input.tomorrow, history: recent, sun, skyWord: input.skyWord, cloud: input.cloud, hazardBrief: input.hazardBrief,
  });
  const lead = facts[0];
  const layout = pickLayout(lead.id, recent);
  const template = pickTemplate(lead, layout, dateKey, recentIds(recent, entry => [entry.templateId]));
  const advice = coverAdvice(input.advice, schoolDay, dateKey, recentIds(recent, entry => entry.adviceIds));

  const likely = hours.filter(hour => (hour.chance ?? 0) >= RAIN_BAR.likely);
  const falls = likely.map(hour => hour.fall).filter((fall, index, all) => all.indexOf(fall) === index);
  const skyHour = lead.hour;
  const walkIn = hours.find(hour => hour.hour === moments[0].hour)?.temp ?? null;
  const yesterday = recent.at(-1);
  const yesterdayRange = yesterday && yesterday.high != null && yesterday.low != null && yesterday.dateKey < dateKey
    ? [yesterday.low, yesterday.high] as [number, number] : null;
  const next = input.tomorrow;

  return {
    layout,
    fact: lead.id,
    templateId: template.id,
    adviceIds: advice.ids,
    dateLine: input.dateLine,
    copy: template.text,
    head: plainCopy(template.text),
    note: factNote(facts, lead) ?? advice.text,
    advice: advice.text,
    sky: {
      hour: skyHour,
      altitudeDeg: input.altitudeAt(skyHour),
      cloud: input.cloud,
      wet: likely.length > 0,
      falls,
      fog: hours.find(hour => hour.hour === skyHour)?.fog ?? false,
      windy: hours.some(hour => (hour.gust ?? 0) >= WIND.topicGustMph),
      seed: `cover-${dateKey}-${skyHour}`,
    },
    hours,
    sun,
    moments,
    high: input.high,
    low: input.low,
    range: {
      yesterday: yesterdayRange,
      tomorrow: next?.high != null && next.low != null ? [next.low, next.high] : null,
    },
    dial: dialFor(hours, input.nowHour, lead, moments[0].label.toLowerCase(), walkIn),
  };
}

/** The log entry a post of this design leaves. */
export function historyEntry(dateKey: string, design: CoverDesign | null, fallback: { high: number | null; low: number | null; walkIn: number | null }): DailyHistoryEntry {
  return {
    dateKey,
    layout: design?.layout ?? 'horizon',
    fact: design?.fact ?? 'warning',
    templateId: design?.templateId ?? '',
    adviceIds: design?.adviceIds ?? [],
    walkIn: fallback.walkIn,
    high: fallback.high,
    low: fallback.low,
  };
}
