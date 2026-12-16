import { COVER_FACTS, DAILY_HISTORY, FRIDAY_NIGHT, HOT_HIGH_F, RAIN_BAR, STRIP_HOURS } from '@/config/automation';
import { lowerFirst, upperFirst } from '@/utils/helpers/format';
import { isFiniteNumber } from '@/utils/helpers/math';

/**
 * The cover's own words. Pure: every sentence is built from
 * the forecast, the date and the post log, and the same inputs always give the same words.
 *
 * `dayFacts` lists every notable fact that is true today with a score; each fact carries its sentence
 * templates, already filled in. `pickTemplate` picks one for a layout by a seed of the date, skipping
 * the templates the last posts used. A template marks its figures `*like this*`: the sentence layout
 * sets them bold, every other layout prints the plain text.
 */

/** What falls in an hour: rain, snow, sleet, freezing rain or thunderstorms. */
export type Fall = 'rain' | 'snow' | 'mix' | 'ice' | 'storm';

export type CoverLayout = 'ribbon' | 'range' | 'dial' | 'sentence' | 'timetable';

/** One hour of the cover's day, 6 AM to 9 PM. */
export interface CoverHour {
  hour: number;
  temp: number | null;
  chance: number | null;
  gust: number | null;
  /** What would fall in this hour, from the forecast's own type or the air temperature. */
  fall: Fall;
  fog: boolean;
}

/** Sunrise and sunset as local hours (6.72 is 6:43 AM), with their clock labels. */
export interface CoverSun { rise: number; set: number; riseLabel: string; setLabel: string }

/** One post, as the log keeps it. */
export interface DailyHistoryEntry {
  dateKey: string;
  layout: CoverLayout | 'horizon';
  fact: string;
  templateId: string;
  adviceIds: string[];
  walkIn: number | null;
  high: number | null;
  low: number | null;
}

export type FactId =
  | 'brief' | 'rainWindow' | 'wetVsSchool' | 'gusts' | 'belowFreezingUntil' | 'heat' | 'fog'
  | 'coldestSoFar' | 'warmestSoFar' | 'swing' | 'vsYesterday' | 'vsTomorrow'
  | 'sunsetVsPractice' | 'gameNight' | 'greyDay' | 'weekday' | 'quietSky';

interface Template { id: string; text: string }

export interface Fact {
  id: FactId;
  score: number;
  /** Rain, gusts and freezing: what a hazard brief may lead with. */
  hazard: boolean;
  /** The hour the headline is about; the cover's sky is drawn for it. */
  hour: number;
  templates: Template[];
  /** One more true sentence about the same fact, for the timetable's note. */
  detail: string | null;
}

interface FactInput {
  hours: CoverHour[];
  nowHour: number;
  schoolDay: boolean;
  /** 0 Sunday to 6 Saturday. */
  weekday: number;
  dateKey: string;
  high: number | null;
  low: number | null;
  /** The five moments of the day (`COVER_DAY_MOMENTS`); the first is the walk in, or the morning. */
  moments: readonly { label: string; hour: number }[];
  tomorrow: { name: string; high: number | null } | null;
  /** Posts before today, oldest first. */
  history: DailyHistoryEntry[];
  sun: CoverSun | null;
  /** "Sunny", "Partly sunny", "Cloudy", "Clear". */
  skyWord: string;
  /** Sky covered by cloud over the day, 0 to 1. */
  cloud: number;
  /** The dashboard brief's title when it is a hazard lead, else null. */
  hazardBrief: string | null;
}

/** Longest headline, in characters, each layout takes; the sentence layout's is the whole sentence. */
export const COPY_LIMITS: Record<CoverLayout, number> = { ribbon: 46, range: 40, dial: 40, sentence: 96, timetable: 40 };

const NOTE_LIMIT = 48;
const FALL_WORDS: Record<Fall, string> = { rain: 'rain', snow: 'snow', mix: 'sleet', ice: 'freezing rain', storm: 'storms' };
const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "noon", "midnight", "2 PM", "10 AM". */
export function clockLabel(hour: number): string {
  if (hour === 12) return 'noon';
  if (hour === 24) return 'midnight';
  return hour > 12 ? `${hour - 12} PM` : `${hour} AM`;
}

/** A window as the cover prints it: "4 to 8 PM", "10 AM to 2 PM", "Noon to 3 PM", "Around 3 PM". */
export function windowLabel(from: number, to: number): string {
  // One AM or PM when both ends share it; noon and midnight are named.
  const sameHalf = (from < 12 && to < 12) || (from > 12 && to > 12 && to < 24);
  const label = to - from === 1 ? `around ${clockLabel(from)}`
    : sameHalf ? `${from % 12} to ${clockLabel(to)}` : `${clockLabel(from)} to ${clockLabel(to)}`;
  return upperFirst(label);
}

/** "a", "a and b", "a, b and c". */
export function listPhrases(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** A compact hour of the day for tick labels: "9a", "12p", "3p". */
export function hourLabel(hour: number): string {
  return hour === 12 ? '12p' : hour > 12 ? `${hour - 12}p` : `${hour}a`;
}

/** `key` plus `days` calendar days. */
export function addDays(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Day of the week (0 is Sunday) of a `YYYY-MM-DD` date key. */
export const weekdayOf = (key: string): number => new Date(`${key}T12:00:00Z`).getUTCDay();
const shortDate = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(8, 10))}`;

/** A stable 32-bit hash, so a date always picks the same template. */
function hashSeed(seed: string): number {
  let h = 2166136261;
  for (const char of seed) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** A template's text as runs: `*figures*` bold. */
export function copyRuns(text: string): { text: string; bold: boolean }[] {
  return text.split(/(\*[^*]+\*)/).filter(Boolean).map(part => (part.startsWith('*') && part.endsWith('*') && part.length > 2
    ? { text: part.slice(1, -1), bold: true } : { text: part, bold: false }));
}

export const plainCopy = (text: string) => text.replace(/\*/g, '');

/** What falls, from the forecast's own words, else the air temperature (`COVER_FACTS.snowF`, `sleetF`). */
export function fallOf(condition: string, temp: number | null, thunder: boolean): Fall {
  if (thunder) return 'storm';
  if (/freezing (rain|drizzle)/i.test(condition)) return 'ice';
  if (/sleet|ice pellets|wintry mix/i.test(condition)) return 'mix';
  if (/snow|flurr/i.test(condition)) return 'snow';
  if (temp == null) return 'rain';
  const named = /rain|drizzle|shower/i.test(condition);
  if (temp <= COVER_FACTS.snowF) return named ? 'ice' : 'snow';
  if (temp <= COVER_FACTS.sleetF && !named) return 'mix';
  return 'rain';
}

export const fallWord = (fall: Fall) => FALL_WORDS[fall];

/** The first run of likely hours from `fromHour`, with what falls in it in order and its peak. */
export function likelyRun(hours: CoverHour[], fromHour: number) {
  const likely = (hour: CoverHour) => (hour.chance ?? 0) >= RAIN_BAR.likely;
  const start = hours.findIndex(hour => hour.hour >= fromHour && likely(hour));
  if (start < 0) return null;
  let end = start;
  while (end + 1 < hours.length && likely(hours[end + 1])) end += 1;
  const run = hours.slice(start, end + 1);
  const peakHour = run.reduce((best, hour) => ((hour.chance ?? 0) > (best.chance ?? 0) ? hour : best));
  const falls = run.map(hour => hour.fall).filter((fall, index, all) => all.indexOf(fall) === index);
  const words = falls.map(fallWord).join(', then ');
  return {
    from: run[0].hour, to: run.at(-1)!.hour + 1, peak: peakHour.chance ?? 0, peakHour: peakHour.hour, falls,
    /** "Rain", "Snow, then sleet". */
    what: upperFirst(words),
    plural: falls.length === 1 && falls[0] === 'storm',
  };
}

function fact(id: FactId, score: number, hour: number, templates: [string, string | null | false][], detail: string | null = null, hazard = false): Fact {
  return {
    id, score, hour, hazard, detail,
    templates: templates.filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([key, text]) => ({ id: `${id}.${key}`, text })),
  };
}

/** A season's first day on or before `dateKey`. */
function seasonStart(dateKey: string, season: { month: number; day: number }): string {
  const year = Number(dateKey.slice(0, 4));
  const start = (y: number) => `${y}-${String(season.month).padStart(2, '0')}-${String(season.day).padStart(2, '0')}`;
  return start(year) <= dateKey ? start(year) : start(year - 1);
}

/**
 * "of the season" when the log reaches back to the season's first week, else "since Oct 28" (its first
 * logged day in the season), so a record never claims more than the log has seen. Null with too few posts.
 */
function recordSpan(history: DailyHistoryEntry[], dateKey: string, season: { month: number; day: number }) {
  const start = seasonStart(dateKey, season);
  const posts = history.filter(entry => entry.dateKey >= start && entry.dateKey < dateKey);
  if (posts.length < DAILY_HISTORY.minSeasonPosts) return null;
  const covered = posts[0].dateKey <= addDays(start, DAILY_HISTORY.seasonGraceDays);
  return { posts, of: covered ? 'of the season' : `since ${shortDate(posts[0].dateKey)}`, yet: covered ? 'yet' : `since ${shortDate(posts[0].dateKey)}` };
}

/** Every notable fact that is true today, best first. */
export function dayFacts(input: FactInput): Fact[] {
  const { hours, schoolDay, weekday, dateKey, history, sun, moments } = input;
  const at = (hour: number) => hours.find(item => item.hour === hour);
  const tempAt = (hour: number) => at(hour)?.temp ?? null;
  const temps = hours.filter(hour => hour.temp != null);
  const warmest = temps.length ? temps.reduce((best, hour) => (hour.temp! > best.temp! ? hour : best)) : null;
  const high = input.high ?? warmest?.temp ?? null;
  const highHour = warmest?.hour ?? 14;
  const first = moments[0];
  const start = first.label.toLowerCase();
  // "on the walk in", "in the morning".
  const onFirst = schoolDay ? `on the ${start}` : `in the ${start}`;
  const walkIn = tempAt(first.hour);
  const lunch = tempAt(moments[1].hour);
  const later = tempAt(moments[3].hour);
  const facts: Fact[] = [];
  const dry = (from: number, to: number) => hours.filter(hour => hour.hour >= from && hour.hour <= to).every(hour => hour.chance != null && hour.chance < RAIN_BAR.faint);
  const yesterday = history.at(-1)?.dateKey === addDays(dateKey, -1) ? history.at(-1)! : null;

  const run = likelyRun(hours, input.nowHour);
  if (run) {
    const { what, from, to, peak, peakHour } = run;
    const span = lowerFirst(windowLabel(from, to));
    const word = what.toLowerCase();
    const umbrella = run.falls.every(fall => fall === 'rain' || fall === 'storm');
    // "Storms start", "Rain starts".
    const verb = run.plural ? '' : 's';
    facts.push(fact('rainWindow', 100, peakHour, [
      ['1', `${what} ${span}.`],
      ['2', `${what} from ${clockLabel(from)}, up to *${peak}%*.`],
      ['3', to - from > 1 && `${what} ${span}, heaviest around ${clockLabel(peakHour)}.`],
      ['4', to - from > 1 && `${what} start${verb} near *${clockLabel(from)}* and lasts to *${clockLabel(to)}*, up to ${peak}%.`],
      ['5', umbrella && `Bring an umbrella. ${what} from *${clockLabel(from)}* to *${clockLabel(to)}*, up to ${peak}%.`],
      ['6', run.falls.length === 1 && `${peak}% chance of ${word} by ${clockLabel(peakHour)}.`],
    ], `Heaviest around ${clockLabel(peakHour)}, up to ${peak}%.`, true));

    // Placed against the day's moments: which part stays dry.
    const wetAt = (hour: number) => hour >= from && hour < to;
    const firstWet = moments.findIndex(moment => wetAt(moment.hour));
    if (firstWet > 0) {
      const before = moments.slice(0, firstWet);
      const allDry = before.every(moment => dry(moment.hour, moment.hour));
      const dryList = listPhrases(before.map(moment => moment.label.toLowerCase()));
      const wetLabel = moments[firstWet].label.toLowerCase();
      facts.push(fact('wetVsSchool', 95, peakHour, [
        ['1', allDry && `Dry for the ${dryList}, ${word} by ${wetLabel}.`],
        ['2', allDry && `Dry ${start}. ${what} ${span}.`],
        ['3', `${what} hold${verb} off until ${clockLabel(from)}.`],
        ['4', walkIn != null && allDry && `A dry *${walkIn}°* ${start}. ${what} arrive${verb} near *${clockLabel(from)}*, up to ${peak}%.`],
        ['5', allDry && `Dry ${start}, ${word} by ${wetLabel}.`],
      ], `Heaviest around ${clockLabel(peakHour)}, up to ${peak}%.`, true));
    } else if (firstWet === 0 && to <= moments[2].hour) {
      facts.push(fact('wetVsSchool', 95, from, [
        ['1', `${what} for the ${start}, dry by ${clockLabel(to)}.`],
        ['2', `${what} until ${clockLabel(to)}, then dry.`],
        ['3', `${what} ${onFirst}. Dry from *${clockLabel(to)}*.`],
      ], null, true));
    }
  }

  const gusty = hours.filter(hour => hour.hour >= input.nowHour && hour.gust != null);
  const peakGust = gusty.length ? gusty.reduce((best, hour) => (hour.gust! > best.gust! ? hour : best)) : null;
  if (peakGust && peakGust.gust! >= COVER_FACTS.gustMph) {
    const g = peakGust.gust!;
    const strong = hours.filter(hour => (hour.gust ?? 0) >= g * 0.85).map(hour => hour.hour);
    const calmStart = (at(first.hour)?.gust ?? Infinity) < COVER_FACTS.gustMph * 0.7;
    const part = peakGust.hour >= 15 ? (schoolDay ? 'after school' : 'in the late afternoon') : peakGust.hour >= 12 ? 'after lunch' : 'in the morning';
    const eased = hours.find(hour => hour.hour > peakGust.hour && (hour.gust ?? 0) < COVER_FACTS.gustMph * 0.8);
    facts.push(fact('gusts', g >= 30 ? 90 : 60, peakGust.hour, [
      ['1', `Gusts to ${g} mph ${part}.`],
      ['2', strong.length > 1 && `Windiest ${lowerFirst(windowLabel(strong[0], strong.at(-1)! + 1))}.`],
      ['3', calmStart && schoolDay && (at(15)?.gust ?? 0) >= COVER_FACTS.gustMph && 'Calm walk in, gusty dismissal.'],
      ['4', calmStart && `Calm ${start}. Gusts reach *${g} mph* around *${clockLabel(peakGust.hour)}*.`],
      ['5', high != null && `${high}° and gusty, up to ${g} mph.`],
    ], eased ? `Gusts ease after ${clockLabel(eased.hour)}.` : null, true));
  }

  if (walkIn != null && walkIn <= COVER_FACTS.snowF) {
    const thaw = hours.find(hour => hour.hour > first.hour && (hour.temp ?? -Infinity) > COVER_FACTS.snowF);
    if (thaw) {
      const refreeze = hours.find(hour => hour.hour > thaw.hour && hour.temp != null && hour.temp <= COVER_FACTS.snowF);
      facts.push(fact('belowFreezingUntil', 85, first.hour, [
        ['1', `Below freezing until ${clockLabel(thaw.hour)}.`],
        ['2', `${walkIn}° ${start}, above 32° by ${clockLabel(thaw.hour)}.`],
        ['3', input.cloud < 0.5 && high != null && `Frost at sunrise, ${high}° at best.`],
        ['4', `A *${walkIn}°* ${start}, below freezing until *${clockLabel(thaw.hour)}*.`],
        ['5', `Winter coat for the ${walkIn}° ${start}.`],
      ], refreeze ? `Back below freezing by ${clockLabel(refreeze.hour)}.` : null, true));
    }
  }

  if (high != null && high >= HOT_HIGH_F) {
    const warmRun = hours.filter(hour => (hour.temp ?? -Infinity) >= COVER_FACTS.warmRunF).map(hour => hour.hour);
    const lateTemp = tempAt(21);
    facts.push(fact('heat', 80, highHour, [
      ['1', `${high}° by ${clockLabel(highHour)}.`],
      ['2', input.skyWord === 'Sunny' && `Sunny and ${high}° by ${clockLabel(highHour)}.`],
      ['3', walkIn != null && walkIn >= 65 && `Warm ${start}, hot afternoon.`],
      ['4', later != null && `A hot one. *${high}°* by ${clockLabel(highHour)}, still *${later}°* at ${schoolDay ? 'practice' : '5 PM'}.`],
      ['5', warmRun.length > 1 && `Above ${COVER_FACTS.warmRunF}° ${lowerFirst(windowLabel(warmRun[0], warmRun.at(-1)! + 1))}.`],
    ], lateTemp != null ? `Still ${lateTemp}° at 9 PM.` : null));
  }

  const fogHours = hours.filter(hour => hour.fog && hour.hour <= 12);
  if (fogHours.length) {
    const lifts = fogHours.at(-1)!.hour + 1;
    const onStart = at(first.hour)?.fog ?? false;
    facts.push(fact('fog', 80, fogHours[0].hour, [
      ['1', onStart && `Fog for the ${start}, clear by ${clockLabel(lifts)}.`],
      ['2', `Fog until ${clockLabel(lifts)}.`],
      ['3', high != null && `Foggy start, ${high}° by ${clockLabel(highHour)}.`],
      ['4', onStart && high != null && `Fog ${onFirst}. It lifts by *${clockLabel(lifts)}*, *${high}°* by ${clockLabel(highHour)}.`],
    ]));
  }

  const cold = recordSpan(history, dateKey, DAILY_HISTORY.coldSeason);
  const logged = (entries: DailyHistoryEntry[], field: 'walkIn' | 'high') => entries.map(entry => entry[field]).filter(isFiniteNumber);
  if (cold && walkIn != null && logged(cold.posts, 'walkIn').length && walkIn < Math.min(...logged(cold.posts, 'walkIn'))) {
    facts.push(fact('coldestSoFar', 75, first.hour, [
      ['1', `Coldest ${start} ${cold.of}${cold.of.startsWith('of') ? ' so far' : ''}.`],
      ['2', `${walkIn}° ${start}, the coldest ${cold.of}.`],
      ['3', `The coldest ${start} ${cold.yet}, *${walkIn}°*.`],
    ]));
  }
  const warm = recordSpan(history, dateKey, DAILY_HISTORY.warmSeason);
  if (warm && high != null && logged(warm.posts, 'high').length && high > Math.max(...logged(warm.posts, 'high'))) {
    facts.push(fact('warmestSoFar', 75, highHour, [
      ['1', `Warmest day ${warm.of}${warm.of.startsWith('of') ? ' so far' : ''}.`],
      ['2', `${high}°, the warmest ${warm.of}.`],
      ['3', `*${high}°*, the warmest day ${warm.yet}.`],
    ]));
  }

  if (walkIn != null && high != null && high - walkIn >= COVER_FACTS.swingF) {
    const rise = high - walkIn;
    const evening = tempAt(20);
    facts.push(fact('swing', 50 + rise, highHour, [
      ['1', `${walkIn}° ${start}, ${high}° by ${clockLabel(highHour)}.`],
      ['2', walkIn <= 40 && highHour >= 12 && `Cold start, ${high}° by the afternoon.`],
      ['3', walkIn <= 45 && lunch != null && lunch - walkIn >= 10 && schoolDay && `Coat for the *${walkIn}°* ${start}. Not for a *${lunch}°* lunch.`],
      ['4', rise <= 10 ? `${NUMBER_WORDS[rise]} degrees warmer by ${clockLabel(highHour)}.` : `${rise} degrees warmer by ${clockLabel(highHour)}.`],
      ['5', `From ${walkIn}° to ${high}° by ${clockLabel(highHour)}.`],
      ['6', `*${walkIn}°* ${onFirst}, *${high}°* by ${clockLabel(highHour)}.`],
    ], evening != null ? `Back to ${evening}° by 8 PM.` : null));
  }

  if (yesterday?.high != null && high != null && Math.abs(high - yesterday.high) >= COVER_FACTS.yesterdayF) {
    const delta = Math.abs(high - yesterday.high);
    const dir = high > yesterday.high ? 'warmer' : 'cooler';
    const name = WEEKDAY_NAMES[weekdayOf(yesterday.dateKey)];
    facts.push(fact('vsYesterday', 55 + delta, highHour, [
      ['1', `${delta <= 10 ? NUMBER_WORDS[delta] : delta} degrees ${dir} than ${name}.`],
      ['2', `${high}°, ${delta}° ${dir} than yesterday.`],
      ['3', `*${delta}°* ${dir} than yesterday, a high of *${high}°*.`],
      ['4', dir === 'cooler' ? `${upperFirst(dir)} than yesterday, ${high}° at best.` : `${upperFirst(dir)} than yesterday, up to ${high}°.`],
    ]));
  }

  const next = input.tomorrow;
  if (next?.high != null && high != null && Math.abs(next.high - high) >= COVER_FACTS.tomorrowF) {
    const delta = Math.abs(next.high - high);
    const dir = next.high > high ? 'warmer' : 'colder';
    facts.push(fact('vsTomorrow', 50 + delta, highHour, [
      ['1', `${next.name} turns ${delta}° ${dir}.`],
      ['2', `High of ${high}°, then ${next.high}° ${next.name}.`],
      ['3', `A high of *${high}°*, then *${next.high}°* on ${next.name}.`],
    ]));
  }

  if (schoolDay && sun && sun.set >= 16 && sun.set < 19) {
    facts.push(fact('sunsetVsPractice', 40, Math.min(21, Math.floor(sun.set)), [
      ['1', `Sunset ${sun.setLabel}, before practice ends.`],
      ['2', `Sun down at ${sun.setLabel}, during practice.`],
      ['3', sun.set <= 18.4 && `Sunset at *${sun.setLabel}*. Practice ends in the dark.`],
    ]));
  }

  const gameTemp = tempAt(FRIDAY_NIGHT.from);
  if (weekday === 5 && gameTemp != null) {
    const evening = hours.filter(hour => hour.hour >= FRIDAY_NIGHT.from);
    const chance = Math.max(0, ...evening.map(hour => hour.chance ?? 0));
    const wet = chance >= RAIN_BAR.likely;
    const clear = input.cloud < 0.3 && chance < RAIN_BAR.faint;
    facts.push(fact('gameNight', 70, FRIDAY_NIGHT.from, [
      ['1', clear && `Clear for the game, ${gameTemp}° at 7 PM.`],
      ['2', !wet && !clear && `Dry for the game, ${gameTemp}° at 7 PM.`],
      ['3', high != null && !wet && `${high}° high, ${gameTemp}° by the game.`],
      ['4', clear ? `Clear sky for tonight’s game. *${gameTemp}°* at 7 PM.` : wet ? `Rain likely for tonight’s game, up to *${chance}%*.` : null],
      ['5', wet && `Rain for the game, up to ${chance}%.`],
      ['6', dry(STRIP_HOURS.first, STRIP_HOURS.last) && 'Dry from morning to the final whistle.'],
    ], sun && sun.set < FRIDAY_NIGHT.from ? `Sunset ${sun.setLabel}, the game is under lights.` : null));
  }

  if (!run && input.cloud >= COVER_FACTS.greyCloud && high != null) {
    facts.push(fact('greyDay', 45, 12, [
      ['1', `Grey all day, ${high}° at best.`],
      ['2', dry(STRIP_HOURS.first, STRIP_HOURS.last) && `Cloudy and dry, ${high}° by ${clockLabel(highHour)}.`],
      ['3', dry(STRIP_HOURS.first, STRIP_HOURS.last) && 'Grey and dry all day.'],
      ['4', walkIn != null && lunch != null && dry(STRIP_HOURS.first, STRIP_HOURS.last) && `A grey, dry day. *${walkIn}°* ${start}, *${lunch}°* by lunch.`],
    ]));
  }

  if ((weekday === 1 || weekday === 5) && high != null) {
    const name = WEEKDAY_NAMES[weekday];
    facts.push(fact('weekday', 20, 14, [
      ['1', `A ${input.skyWord.toLowerCase()} ${name}, ${high}° by ${clockLabel(highHour)}.`],
      ['2', walkIn != null && `${name} starts at *${walkIn}°* and reaches *${high}°* by ${clockLabel(highHour)}.`],
    ]));
  }

  const sky = input.skyWord;
  facts.push(fact('quietSky', 10, 14, [
    ['1', high != null && `${sky}, ${high}° by ${clockLabel(highHour)}.`],
    ['2', high != null && `${sky} and ${high}°.`],
    ['3', dry(first.hour, 20) && `Dry from the ${start} to the evening.`],
    ['4', high != null && input.low != null && `High ${high}°, low ${input.low}°.`],
    ['5', walkIn != null && high != null && `${sky} skies. *${walkIn}°* ${onFirst}, *${high}°* by ${clockLabel(highHour)}.`],
    ['6', lunch != null && later != null && dry(first.hour, 20) && `A dry day. *${lunch}°* at lunch, *${later}°* ${schoolDay ? 'after school' : 'at 5 PM'}.`],
    ['7', lunch != null && later != null && `${lunch}° at lunch, ${later}° ${schoolDay ? 'after school' : 'at 5 PM'}.`],
    ['8', high != null && `High of ${high}° around ${clockLabel(highHour)}.`],
  ]));

  // A hazard brief keeps the lead on a hazard fact; with none, the brief's own title leads.
  let pool = facts;
  if (input.hazardBrief) {
    const hazards = facts.filter(item => item.hazard);
    pool = hazards.length ? hazards : [fact('brief', 200, 14, [['1', input.hazardBrief]])];
  }
  const led = history.at(-1)?.fact;
  return pool
    .map(item => ({ ...item, score: item.score - (item.id === led ? COVER_FACTS.repeatPenalty : 0) }))
    .filter(item => item.templates.length)
    .sort((a, b) => b.score - a.score);
}

/** Ids the last `DAILY_HISTORY.templateLookback` posts used. */
export function recentIds(history: DailyHistoryEntry[], pick: (entry: DailyHistoryEntry) => string[]): Set<string> {
  return new Set(history.slice(-DAILY_HISTORY.templateLookback).flatMap(pick));
}

/**
 * The fact's template for `layout`: one that fits the layout's length and was not used lately, by a
 * seed of the date. With none fresh, a used one; with none short enough, the shortest.
 */
export function pickTemplate(item: Fact, layout: CoverLayout, seed: string, recent: Set<string>): Template {
  const fits = item.templates.filter(template => plainCopy(template.text).length <= COPY_LIMITS[layout]);
  if (!fits.length) return [...item.templates].sort((a, b) => a.text.length - b.text.length)[0];
  const fresh = fits.filter(template => !recent.has(template.id));
  const pool = fresh.length ? fresh : fits;
  return pool[hashSeed(`${seed}:${item.id}:${layout}`) % pool.length];
}

/** The timetable's note: the fact's own detail, else the next fact's shortest line. */
export function factNote(facts: Fact[], lead: Fact): string | null {
  if (lead.detail && lead.detail.length <= NOTE_LIMIT) return lead.detail;
  for (const other of facts) {
    if (other.id === lead.id || other.id === 'quietSky' || other.id === 'brief') continue;
    const line = other.templates.map(template => plainCopy(template.text)).filter(text => text.length <= NOTE_LIMIT).sort((a, b) => a.length - b.length)[0];
    if (line) return line;
  }
  return null;
}

/**
 * Two or three ways to say each wear item (the tiles' short labels). `school` phrasings name the walk
 * in, so they are used on school days only. Fillers have none: the advice never says what is not needed.
 */
const ADVICE_BANK: Record<string, { kind: 'wear' | 'bring' | 'note'; say: (string | { text: string; school: true })[] } | null> = {
  'Layers you can take off': { kind: 'wear', say: ['Wear layers you can take off.', 'Dress in layers you can take off.'] },
  'Coat, gloves, hat': { kind: 'wear', say: ['Wear a coat, gloves and a hat.', 'Coat, gloves and a hat.', { text: 'Gloves and a hat for the walk in.', school: true }] },
  'Winter coat': { kind: 'wear', say: ['Wear a winter coat.', { text: 'Winter coat for the walk in.', school: true }] },
  'Warm jacket': { kind: 'wear', say: ['Wear a warm jacket.', { text: 'Jacket for the walk in.', school: true }, 'A warm jacket helps.'] },
  'Light jacket': { kind: 'wear', say: ['Wear a light jacket.', 'A light jacket is enough.'] },
  'Light layer': { kind: 'wear', say: ['Wear a light layer.', 'A light layer is enough.'] },
  'Light, breathable clothes': { kind: 'wear', say: ['Wear light, breathable clothes.', 'Dress light.'] },
  'Windbreaker': { kind: 'wear', say: ['Wear a windbreaker.', 'A windbreaker helps.'] },
  'Rain jacket': { kind: 'wear', say: ['Wear a rain jacket.', 'Rain jacket on.'] },
  'Boots with grip': { kind: 'wear', say: ['Wear boots with grip.', 'Boots with grip.'] },
  'T-shirt weather': { kind: 'wear', say: ['It is T-shirt weather.', 'T-shirt weather.'] },
  'Umbrella': { kind: 'bring', say: ['Bring an umbrella.', 'Pack an umbrella.'] },
  'Bring an umbrella': { kind: 'bring', say: ['Bring an umbrella.', 'Pack an umbrella.'] },
  'Maybe an umbrella': { kind: 'bring', say: ['An umbrella could help.', 'Maybe pack an umbrella.'] },
  'Umbrella for the morning': { kind: 'bring', say: ['Bring an umbrella for the morning.', 'Umbrella for the morning.'] },
  'Jacket for later': { kind: 'bring', say: ['Bring a jacket for later.', 'Pack a jacket for later.'] },
  'Sunscreen': { kind: 'bring', say: ['Bring sunscreen.', 'Pack sunscreen.'] },
  'Water bottle': { kind: 'bring', say: ['Bring a water bottle.', 'Pack a water bottle.'] },
  'Leave early, icy': { kind: 'note', say: ['Leave early, roads may be icy.'] },
  'Check before practice': { kind: 'note', say: ['Check the sky before practice.', 'Watch the sky before practice.'] },
  'Nothing extra': null,
  'No umbrella needed': null,
};

/**
 * The cover's advice: the first thing to wear, the first to bring, and any note, each said one of its
 * ways, picked by `seed` and skipping the phrasings `recent` posts used. Returns the ids it used.
 */
export function coverAdvice(labels: string[], schoolDay: boolean, seed: string, recent: Set<string>): { text: string; ids: string[] } {
  const picked: { order: number; text: string; id: string }[] = [];
  const taken = new Set<string>();
  const ORDER = { wear: 0, bring: 1, note: 2 };
  for (const label of labels) {
    const entry = label in ADVICE_BANK ? ADVICE_BANK[label] : { kind: 'note' as const, say: [`${label}.`] };
    if (!entry || (entry.kind !== 'note' && taken.has(entry.kind))) continue;
    taken.add(entry.kind);
    const options = entry.say
      .map((say, index) => ({ id: `${label}#${index}`, text: typeof say === 'string' ? say : say.text, school: typeof say !== 'string' }))
      .filter(option => schoolDay || !option.school);
    const fresh = options.filter(option => !recent.has(option.id));
    const pool = fresh.length ? fresh : options;
    const chosen = pool[hashSeed(`${seed}:${label}`) % pool.length];
    picked.push({ order: ORDER[entry.kind], text: chosen.text, id: chosen.id });
  }
  // What to wear first, then what to bring, then the notes, as the story's advice line reads.
  picked.sort((a, b) => a.order - b.order);
  return { text: picked.map(item => item.text).join(' '), ids: picked.map(item => item.id) };
}
