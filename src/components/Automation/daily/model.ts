import type { DailyRow, ForecastBundle, WeatherCategory } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import type { DashboardBrief } from '@/components/Dashboard/utils/dashboardBrief';
import { generatePracticalActions, selectPracticalActions } from '@/components/Dashboard/utils/everydayBriefing';
import { pickHomeWarning } from '@/components/Dashboard/utils/homeWarning';
import { parseWindLabel } from '@/components/Dashboard/utils/wind-arrow';
import { selectDay } from '@/components/Forecast/daily-details/derive';
import { localDateKey, zonedDayBounds } from '@/components/Forecast/daily-details/time';
import { solarPosition, type SolarPosition } from '@edgewarn/web-utils/geo';
import { buildScene } from '@/components/Dashboard/horizon/scene';
import { CATEGORY_ICONS } from './icons';
import { addDays, clockLabel, fallOf, hourLabel, listPhrases, weekdayOf, windowLabel, WEEKDAY_NAMES, type CoverHour, type DailyHistoryEntry, type Fall } from './copy';
import { buildCoverDesign, historyEntry, type CoverDesign } from './coverDesign';
import {
  ACTIVITIES,
  COVER_DAY_MOMENTS,
  COVER_MOMENTS,
  COVER_TEMPERATURE,
  FRIDAY_NIGHT,
  HOT_HIGH_F,
  HOURLY_HEADS_UP,
  HOURLY_MOMENTS,
  WEEK_DAYS,
  WEEK_HEADLINE,
  RAIN_BAR,
  SCHOOL_DAY_BANDS,
  STRIP_HOURS,
  WALK_IN_MINUTE,
  MPH_PER_MS,
  WIND,
  type DayBand,
} from '@/config/automation';
import { lowerFirst, upperFirst } from '@/utils/helpers/format';
import { isFiniteNumber } from '@/utils/helpers/math';

export type CardIcon =
  | 'layers' | 'shirt' | 'umbrella' | 'snowflake' | 'wind' | 'sun' | 'bolt' | 'droplet' | 'check' | 'chevrons-right'
  | 'sunrise' | 'sunset' | 'moon' | 'cloud' | 'cloud-sun' | 'cloud-moon' | 'cloud-rain' | 'cloud-drizzle' | 'cloud-lightning' | 'cloud-snow' | 'cloud-hail' | 'cloud-fog';
type BarTone = 'missing' | 'faint' | 'dim' | 'rain' | 'storm';

export interface StripHour {
  /** Local hour, 6 to 21. */
  hour: number;
  /** Percent, or null when the forecast has no value for the hour (never drawn as 0%). */
  chance: number | null;
  /** °F, or null like `chance`. */
  temp: number | null;
  /** Sustained wind and gust in mph, and the degrees it blows from; null like `chance`. */
  wind: number | null;
  gust: number | null;
  windFrom: number | null;
  tone: BarTone;
  /** The hour's forecast names snow, sleet or flurries. */
  snow: boolean;
  /** What would fall in the hour: the forecast's own type, else by the air temperature. */
  fall: Fall;
  /** The hour's forecast names fog. */
  fog: boolean;
  /** Sky cover, percent, or null. */
  cloud: number | null;
}

/**
 * The feed cover's ground colour. Text and ground keep at least 7:1 on every theme; yellow is the
 * warning theme only, so it still means a warning is in force.
 */
export type CoverTheme = 'clearCold' | 'clearWarm' | 'overcast' | 'rain' | 'snow' | 'warning';
/** What the cover draws in its sky. */
type CoverSky = 'sun' | 'warmSun' | 'cloud' | 'rain' | 'snow' | 'wind' | 'none';
/** The day's topic, which decides the biggest thing on the cover. */
type CoverTopic = 'warning' | 'rain' | 'snow' | 'wind' | 'temperature' | 'quiet';

/**
 * The "Horizon" feed post: the sky at the walk in
 * over solid ground, with the day's main element standing on the horizon.
 */
export interface DailyCover {
  theme: CoverTheme;
  sky: CoverSky;
  topic: CoverTopic;
  /** A short line over the main element ("Rain", "Gusts to"), or null. */
  kicker: string | null;
  /** The biggest thing on the card. On a quiet day it is the headline itself. */
  main: string;
  /** The headline under the horizon; null on a quiet day, where the headline is `main`. */
  head: string | null;
  /** At most one thing to wear and one to bring. */
  advice: string;
  /**
   * Three values at the moments of the day; empty on a warning day, which has `action` instead. A
   * temperature carries `temp` and a likely rain, snow or storm `wet`, for the value's colour.
   */
  moments: { label: string; value: string; temp: number | null; wet: boolean }[];
  action: string | null;
  /**
   * The cover's layout, words and adaptive sky. Null on a warning
   * day, which keeps the horizon cover above.
   */
  design: CoverDesign | null;
}

/** What a strip's bars measure, with its heading. */
export interface StripPart {
  kind: 'rain' | 'temperature' | 'wind';
  title: string;
  note: string;
}

/** What only the story draws, in the room the feed card does not have. */
export interface StoryExtras {
  /** The wind panel's heading. */
  wind: StripPart;
  /** Today's sun as epoch ms and clock labels, or null in polar day or night. */
  sun: { sunrise: number; sunset: number; riseLabel: string; setLabel: string; daylight: string } | null;
  /** The card's time (epoch ms), where the sun stands on its arc. */
  now: number;
  tomorrow: { high: number | null; low: number | null; category: WeatherCategory; text: string; precipitation: number | null } | null;
}

/** One row of the hour-by-hour slide. */
export interface HourlyMoment {
  label: string;
  hour: number;
  /** "8 AM", "Noon". */
  clock: string;
  temp: number | null;
  /** The wind chill, only when it is `HOURLY_HEADS_UP.feelsGapF` or more under `temp`. */
  feelsLike: number | null;
  icon: CardIcon;
  /** Inside the rain window, where the icon takes the accent. */
  wet: boolean;
}

/** Slide 2 (`?slide=hourly`): when in the day the weather changes, at five moments. */
export interface HourlySlide {
  /** One sentence in the sky: "Dry for school, rain 4 to 8 PM." */
  headline: string;
  moments: HourlyMoment[];
  /** The first run of likely hours, drawn once as a band behind the moments it covers. */
  rain: { from: number; to: number; text: string } | null;
  /** Sunset during practice, or gusts after school; empty when neither. */
  headsUp: string;
}

/** A filled weather mark on the week slide. */
export type WeekMark = 'sun' | 'moon' | 'cloud' | 'cloud-sun' | 'rain' | 'snow';

/** One row of the week slide. */
export interface WeekDay {
  /** `YYYY-MM-DD`, or today's key for Friday's tonight. */
  key: string;
  /** "Mon", or "Tonight". */
  name: string;
  /** "Monday", for a flagged row. */
  long: string;
  mark: WeekMark;
  /** The high, or the 7 PM temperature for tonight. */
  high: number | null;
  weekend: boolean;
  /** Friday's Monday, back to school after the weekend; drawn quieter. */
  next: boolean;
  night: boolean;
  /**
   * Set on the days the headline names: the reason as a figure, and what to do. `tone` colours the
   * figure: rain or snow, wind, or the temperature (°F) it names.
   */
  flag: { figure: string; sub: string; note: string; tone: 'rain' | 'wind' | number } | null;
}

/** Slide 3 (`?slide=week`): the one or two days worth planning around. */
export interface WeekSlide {
  /** "This school week", "Next five days", "This weekend". */
  title: string;
  headline: string;
  days: WeekDay[];
  /** "Nothing to plan around." when no day is flagged. */
  calm: string | null;
}

export interface WearTile {
  text: string;
  icon: CardIcon;
  tone: 'normal' | 'muted' | 'storm';
}

export interface DailyCardModel {
  dateLabel: string;
  /** `YYYY-MM-DD` in the card's time zone, for the file name and the cache. */
  dateKey: string;
  place: string;
  high: number | null;
  low: number | null;
  alert: string | null;
  verdict: string;
  sub: string;
  /** The strip the feed card draws: rain chance, or temperature on a day with no rain worth showing. */
  strip: StripPart & {
    hours: StripHour[];
    /** The local hour of `now`: bars before it are drawn faded, and the note speaks only of what is ahead. */
    nowHour: number;
    bands: readonly DayBand[];
  };
  story: StoryExtras;
  /** What to wear and bring, as items; the card prints them as `advice`. */
  tiles: WearTile[];
  /** The items as sentences, drawn under the description. */
  advice: string;
  footer: { brand: string; updated: string };
  /** What the feed post draws; the story draws the fields above. */
  cover: DailyCover;
  /** What the carousel's second and third slides draw. */
  slides: { hourly: HourlySlide; week: WeekSlide };
  /** The entry this post leaves in the post log, written when the cover is first drawn. */
  post: DailyHistoryEntry;
  /**
   * Games and events slides follow the week: the story swaps its footer for a "Swipe for games/events"
   * panel as wide as the strip, and the feed's week slide carries that cue.
   */
  scroll?: boolean;
  sky: {
    category: WeatherCategory;
    cloudCoverPercent: number | null;
    windMph: number | null;
    windFromDeg: number | null;
    sun: SolarPosition;
    seed: string;
  };
}

interface DailyCardInput {
  brief: DashboardBrief;
  forecast: ForecastBundle;
  alerts?: NWSAlertFeature[];
  now: number;
  schoolDay: boolean;
  place: string;
  /** Earlier posts, oldest first (`server/automation/dailyHistory.ts`); empty drops only the facts that need them. */
  history?: DailyHistoryEntry[];
}

/** Clothing bands 0–2 are coats and warm jackets; the lighter ones are a shirt. */
const WARM_CLOTHING = new Set(['Coat, gloves, hat', 'Winter coat', 'Warm jacket']);
const ACTION_ICONS: Record<string, CardIcon> = {
  removable_layers: 'layers',
  later_jacket: 'shirt',
  umbrella: 'umbrella',
  possible_umbrella: 'umbrella',
  showers_ending: 'umbrella',
  heavy_rain: 'umbrella',
  snow_footwear: 'snowflake',
  freezing_precipitation: 'snowflake',
  wind_resistant: 'wind',
  cool_breeze: 'wind',
  sun_protection: 'sun',
};

function localParts(instant: number, timeZone: string): { minutes: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(instant);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(part('weekday'));
  return { minutes: Number(part('hour')) * 60 + Number(part('minute')), weekday };
}

/** The instant at a local clock time on a local date, correct across a daylight-saving change. */
function zonedInstant(dateKey: string, minutes: number, timeZone: string): number {
  const guess = zonedDayBounds(dateKey, timeZone).start + minutes * 60_000;
  return guess + (minutes - localParts(guess, timeZone).minutes) * 60_000;
}

/** Monday to Friday in the card's time zone. */
export function isSchoolWeekday(now: number, timeZone: string): boolean {
  const { weekday } = localParts(now, timeZone);
  return weekday >= 1 && weekday <= 5;
}

function toneFor(chance: number | null, thunder: boolean): BarTone {
  if (chance == null) return 'missing';
  if (thunder) return 'storm';
  if (chance < RAIN_BAR.faint) return 'faint';
  if (chance < RAIN_BAR.likely) return 'dim';
  return 'rain';
}


const SNOW_CONDITION = /snow|sleet|flurr/i;

/**
 * The whole calendar day, not just what is left of it: `selectDay` drops points that ended before
 * `now`, so it is asked for the day from midnight. The hourly points (NWS hourly periods) start at the
 * current hour, so an earlier hour reads the grid series, which covers the day. An hour neither holds stays null.
 */
function stripHours(
  forecast: ForecastBundle, dateKey: string, timeZone: string, range: { first: number; last: number } = STRIP_HOURS,
): StripHour[] {
  const day = selectDay(forecast.details, dateKey, timeZone, zonedDayBounds(dateKey, timeZone).start);
  const gridAt = (field: 'precipitationProbability' | 'temperature' | 'windSpeed' | 'windGust' | 'windDirection' | 'cloudCover', at: number) =>
    day.series[field].find(interval => interval.start <= at && interval.end > at)?.value;
  const hours: StripHour[] = [];
  for (let hour = range.first; hour <= range.last; hour += 1) {
    const start = zonedInstant(dateKey, hour * 60, timeZone);
    const point = day.points.find(item => Date.parse(item.timestamp) <= start && Date.parse(item.intervalEnd) > start);
    const value = point ? point.precipitationProbability : gridAt('precipitationProbability', start);
    const chance = isFiniteNumber(value) ? Math.round(value) : null;
    const celsius = point ? point.temperature : gridAt('temperature', start);
    const temp = isFiniteNumber(celsius) ? Math.round(celsius * 9 / 5 + 32) : null;
    const mph = (field: 'windSpeed' | 'windGust') => {
      const metersPerSecond = point ? point[field] : gridAt(field, start);
      return isFiniteNumber(metersPerSecond) ? Math.round(metersPerSecond * MPH_PER_MS) : null;
    };
    const from = point ? point.windDirection : gridAt('windDirection', start);
    const condition = point?.condition ?? '';
    const thunder = /thunder/i.test(condition);
    const cloud = point ? point.cloudCover : gridAt('cloudCover', start);
    const card = forecast.hourly.find(item => Date.parse(item.time) === start);
    hours.push({
      hour, chance, temp, wind: mph('windSpeed'), gust: mph('windGust'), windFrom: isFiniteNumber(from) ? from : null,
      tone: toneFor(chance, thunder), snow: SNOW_CONDITION.test(condition),
      fall: fallOf(condition, temp, thunder),
      fog: /fog/i.test(condition) || card?.category === 'fog',
      cloud: isFiniteNumber(cloud) ? cloud : null,
    });
  }
  return hours;
}

/**
 * Rain bars while any hour reaches `RAIN_BAR.faint`; below that the rain is negligible and the
 * strip shows temperature instead, so a dry day still says something. Rain stays when no hour has a temperature.
 */
function stripHeading(hours: StripHour[], nowHour: number): StripPart {
  const known = hours.filter(hour => hour.chance != null);
  const span = `${STRIP_HOURS.first} AM to ${STRIP_HOURS.last - 12} PM`;
  const ahead = known.filter(hour => hour.hour >= nowHour);
  const peaks = ahead.length ? ahead : known;
  const peak = peaks.length ? peaks.reduce((best, hour) => (hour.chance! > best.chance! ? hour : best)) : null;
  if (peak && peak.chance! >= RAIN_BAR.faint) return { kind: 'rain', title: 'Chance of rain by hour', note: `peaks ${peak.chance}% at ${hourLabel(peak.hour)}` };
  const warm = hours.filter(hour => hour.temp != null);
  if (warm.length) {
    const warmest = warm.reduce((best, hour) => (hour.temp! > best.temp! ? hour : best));
    return { kind: 'temperature', title: 'Temperature by hour', note: `warmest ${warmest.temp}° at ${hourLabel(warmest.hour)}` };
  }
  return { kind: 'rain', title: known.length ? 'No rain expected' : 'Rain chance not available', note: span };
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The wind panel's heading: the strongest gust still ahead (else the strongest wind), and where it blows from. */
function windHeading(hours: StripHour[], nowHour: number): StripPart {
  const known = hours.filter(hour => hour.wind != null);
  const ahead = known.filter(hour => hour.hour >= nowHour);
  const pool = ahead.length ? ahead : known;
  const title = 'Wind by hour';
  if (!pool.length) return { kind: 'wind', title: 'Wind not available', note: `${STRIP_HOURS.first} AM to ${STRIP_HOURS.last - 12} PM` };
  const strength = (hour: StripHour) => Math.max(hour.gust ?? 0, hour.wind!);
  const peak = pool.reduce((best, hour) => (strength(hour) > strength(best) ? hour : best));
  if (strength(peak) < WIND.calmMph) return { kind: 'wind', title, note: `calm, under ${WIND.calmMph} mph` };
  const from = peak.windFrom == null ? '' : ` from ${COMPASS[Math.round(peak.windFrom / 22.5) % 16]}`;
  const gusty = peak.gust != null && peak.gust >= peak.wind! + WIND.gustMarkMph;
  return { kind: 'wind', title, note: `${gusty ? 'gusts to' : 'up to'} ${strength(peak)} mph${from}` };
}

/**
 * Sunrise and sunset today as instants. The forecast's own times when it has them; otherwise from the
 * solar position at `at`, shifted by the hours between `at` and each event.
 */
function sunTimes(forecast: ForecastBundle, dateKey: string, at: number, position: SolarPosition): StoryExtras['sun'] {
  const own = forecast.details?.solar?.[dateKey];
  let sunrise = own?.sunrise ? Date.parse(own.sunrise) : NaN;
  let sunset = own?.sunset ? Date.parse(own.sunset) : NaN;
  if (!Number.isFinite(sunrise) || !Number.isFinite(sunset)) {
    if (position.sunriseHour == null || position.sunsetHour == null) return null;
    const shift = (solarHour: number) => at + (solarHour - position.solarHour) * 3_600_000;
    sunrise = shift(position.sunriseHour);
    sunset = shift(position.sunsetHour);
  }
  const { timeZone } = forecast.location;
  const clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  const minutes = Math.round((sunset - sunrise) / 60_000);
  return {
    sunrise,
    sunset,
    riseLabel: clock.format(sunrise),
    setLabel: clock.format(sunset),
    daylight: `${Math.floor(minutes / 60)} h ${minutes % 60} m of daylight`,
  };
}

/** Tomorrow's row of the daily forecast, with a short phrase from its forecast text. */
function tomorrowPreview(forecast: ForecastBundle): StoryExtras['tomorrow'] {
  const next = forecast.daily[1];
  if (!next) return null;
  return { high: next.high, low: next.low, category: next.category, text: next.shortForecast, precipitation: next.precipitation };
}

/**
 * The dashboard marks every non-everyday lead `hazard`, an hourly "Rain possible" lead included, so the
 * warning tile also needs the warning chip: it never tells students to follow a warning that is not there.
 */
function wearTiles(input: DailyCardInput, hours: StripHour[], warned: boolean): WearTile[] {
  const { brief, forecast, now } = input;
  const actions = selectPracticalActions(generatePracticalActions(forecast, now), 3);
  const tiles: WearTile[] = [];
  const likelyHour = hours.some(hour => hour.chance != null && hour.chance >= RAIN_BAR.likely);
  if (brief.kind === 'hazard' && warned) tiles.push({ text: 'Follow NWS warnings', icon: 'bolt', tone: 'storm' });
  for (const action of actions) {
    const icon = action.id === 'clothing' ? (WARM_CLOTHING.has(action.short) ? 'layers' : 'shirt') : ACTION_ICONS[action.id] ?? 'check';
    // The strip shows the likely hours, so the tile must not hedge under them.
    const text = action.id === 'possible_umbrella' && likelyHour ? 'Bring an umbrella' : action.short;
    tiles.push({ text, icon, tone: 'normal' });
  }
  const hasPrecipitationAction = actions.some(action => action.category === 'precipitation');
  const wetHour = hours.some(hour => hour.chance != null && hour.chance >= RAIN_BAR.faint);
  const practiceThunder = input.schoolDay && hours.some(hour => hour.tone === 'storm' && hour.hour >= ACTIVITIES.from && hour.hour <= ACTIVITIES.to);
  const hot = (forecast.daily[0]?.high ?? -Infinity) >= HOT_HIGH_F;
  const water: WearTile = { text: 'Water bottle', icon: 'droplet', tone: 'normal' };
  const nothing: WearTile = { text: 'Nothing extra', icon: 'check', tone: 'normal' };
  const fillers: WearTile[] = [
    ...(!hasPrecipitationAction && !wetHour ? [{ text: 'No umbrella needed', icon: 'umbrella', tone: 'muted' } as const] : []),
    ...(!hasPrecipitationAction && wetHour ? [{ text: likelyHour ? 'Bring an umbrella' : 'Maybe an umbrella', icon: 'umbrella', tone: 'normal' } as const] : []),
    ...(practiceThunder ? [{ text: 'Check before practice', icon: 'bolt', tone: 'normal' } as const] : []),
    ...(hot ? [water, nothing] : [nothing, water]),
  ];
  for (const filler of fillers) {
    if (tiles.length >= 3) break;
    if (!tiles.some(tile => tile.text === filler.text)) tiles.push(filler);
  }
  return tiles.slice(0, 3);
}

/** The first run of likely hours from `fromHour`: what falls, its first hour and the hour it ends. */
interface WetRun { what: 'Rain' | 'Storms' | 'Snow'; from: number; to: number }

function wetRun(hours: StripHour[], fromHour: number): WetRun | null {
  const start = hours.findIndex(hour => hour.hour >= fromHour && hour.chance != null && hour.chance >= RAIN_BAR.likely);
  if (start < 0) return null;
  let end = start;
  while (end + 1 < hours.length && (hours[end + 1].chance ?? 0) >= RAIN_BAR.likely) end += 1;
  const run = hours.slice(start, end + 1);
  const what = run.some(hour => hour.tone === 'storm') ? 'Storms' : run.filter(hour => hour.snow).length * 2 > run.length ? 'Snow' : 'Rain';
  return { what, from: run[0].hour, to: run.at(-1)!.hour + 1 };
}

/**
 * When the wet part of the day falls, from the strip itself: the first run of likely hours, placed
 * against the school day. Null when no hour is likely, and the brief's own detail stays.
 */
function timingLine(hours: StripHour[], bands: readonly DayBand[], schoolDay: boolean, fromHour: number): string | null {
  const run = wetRun(hours, fromHour);
  if (!run) return null;
  const { what, from, to } = run;
  const span = to - from === 1 ? `around ${clockLabel(from)}` : `${clockLabel(from)} to ${clockLabel(to)}`;
  const school = schoolDay ? bands.find(band => band.emphasis) : undefined;
  let when = '';
  if (school) {
    if (from * 60 >= school.to) when = ', after school';
    else if (to * 60 <= school.from) when = ', before school';
    else if (from * 60 < school.from) when = ', from the walk in';
    else if (to * 60 > school.to) when = ', as school lets out';
    else when = ', during school';
  }
  return `${what} most likely ${span}${when}.`;
}

/** A title that already names its hours keeps the brief's own detail under it. */
const CLOCK_TIME = /\b\d{1,2}(:\d{2})?\s?(AM|PM)\b|\bnoon\b/i;

/**
 * How each item reads inside a sentence: worn, brought, or a note of its own. An item missing
 * here (a new short label) becomes its own sentence as written, so nothing is dropped.
 */
const ADVICE_PHRASES: Record<string, { verb: 'wear' | 'bring'; phrase: string } | { note: string } | null> = {
  'Layers you can take off': { verb: 'wear', phrase: 'layers you can take off' },
  'Coat, gloves, hat': { verb: 'wear', phrase: 'a coat, gloves and a hat' },
  'Winter coat': { verb: 'wear', phrase: 'a winter coat' },
  'Warm jacket': { verb: 'wear', phrase: 'a warm jacket' },
  'Light jacket': { verb: 'wear', phrase: 'a light jacket' },
  'Light layer': { verb: 'wear', phrase: 'a light layer' },
  'Light, breathable clothes': { verb: 'wear', phrase: 'light, breathable clothes' },
  'Windbreaker': { verb: 'wear', phrase: 'a windbreaker' },
  'Rain jacket': { verb: 'wear', phrase: 'a rain jacket' },
  'Boots with grip': { verb: 'wear', phrase: 'boots with grip' },
  'T-shirt weather': { note: 'It is T-shirt weather.' },
  'Umbrella': { verb: 'bring', phrase: 'an umbrella' },
  'Bring an umbrella': { verb: 'bring', phrase: 'an umbrella' },
  'Maybe an umbrella': { note: 'An umbrella could help.' },
  'Umbrella for the morning': { verb: 'bring', phrase: 'an umbrella for the morning' },
  'Jacket for later': { verb: 'bring', phrase: 'a jacket for later' },
  'Sunscreen': { verb: 'bring', phrase: 'sunscreen' },
  'Water bottle': { verb: 'bring', phrase: 'a water bottle' },
  'Leave early, icy': { note: 'Leave early, roads may be icy.' },
  'Check before practice': { note: 'Check the sky before practice.' },
  'Follow NWS warnings': { note: 'Follow NWS warnings.' },
  // Only there to fill a third tile; a sentence needs no filler, and never says what is not needed.
  'Nothing extra': null,
  'No umbrella needed': null,
};

/**
 * The wear items as one or two plain sentences: "Wear a winter coat and a windbreaker. Bring an umbrella."
 * With `oneEach`, only the first thing to wear and the first to bring are kept.
 */
function adviceLine(tiles: WearTile[], oneEach = false): string {
  const wear: string[] = [];
  const bring: string[] = [];
  const notes: string[] = [];
  for (const tile of tiles) {
    const entry = tile.text in ADVICE_PHRASES ? ADVICE_PHRASES[tile.text] : { note: `${tile.text}.` };
    if (!entry) continue;
    if ('note' in entry) notes.push(entry.note);
    else {
      const list = entry.verb === 'wear' ? wear : bring;
      if (!oneEach || !list.length) list.push(entry.phrase);
    }
  }
  // A warning comes first, as its tile did.
  const warning: string[] = notes.filter(note => note === 'Follow NWS warnings.');
  return [
    ...warning,
    wear.length ? `Wear ${listPhrases(wear)}.` : '',
    bring.length ? `Bring ${listPhrases(bring)}.` : '',
    ...notes.filter(note => !warning.includes(note)),
  ].filter(Boolean).join(' ');
}

/** The footer's sources: the forecast, plus the outlook when the lead came from one. */
function sourceLabel(forecast: ForecastBundle, brief: DashboardBrief): string {
  const source = forecast.details?.source === 'Open-Meteo' ? 'Open-Meteo forecast' : 'NWS forecast';
  const outlook = /\b(SPC|WPC)\b/.exec(brief.sources)?.[1];
  return outlook ? `${source} and ${outlook} outlook` : source;
}

function walkInCategory(forecast: ForecastBundle, walkIn: number): WeatherCategory {
  const card = forecast.hourly.find(hour => {
    const start = Date.parse(hour.time);
    return start <= walkIn && start + 3_600_000 > walkIn;
  });
  return card?.category ?? forecast.current.category;
}

const NIGHT_TO_DAY: Partial<Record<WeatherCategory, WeatherCategory>> = {
  'clear-night': 'clear-day',
  'partly-cloudy-night': 'partly-cloudy-day',
  'cloud-night': 'cloud',
};
const DAY_TO_NIGHT: Partial<Record<WeatherCategory, WeatherCategory>> = {
  'clear-day': 'clear-night',
  'partly-cloudy-day': 'partly-cloudy-night',
  cloud: 'cloud-night',
};

/**
 * The sky that holds for most of the strip's hours, so one cloudy or showery hour does not turn the
 * whole backdrop. Day and night variants vote together and the result takes the walk-in's variant.
 * A tie goes to the walk-in's sky, then to the earlier hour.
 */
function dominantCategory(forecast: ForecastBundle, dateKey: string, timeZone: string, walkIn: number): WeatherCategory {
  const fallback = walkInCategory(forecast, walkIn);
  const from = zonedInstant(dateKey, STRIP_HOURS.first * 60, timeZone);
  const to = zonedInstant(dateKey, (STRIP_HOURS.last + 1) * 60, timeZone);
  const votes = new Map<WeatherCategory, number>();
  for (const hour of forecast.hourly) {
    const start = Date.parse(hour.time);
    if (!(start >= from && start < to)) continue;
    const base = NIGHT_TO_DAY[hour.category] ?? hour.category;
    votes.set(base, (votes.get(base) ?? 0) + 1);
  }
  const home = NIGHT_TO_DAY[fallback] ?? fallback;
  let best: WeatherCategory | null = null;
  for (const [base, count] of votes) {
    const lead = best == null ? -1 : votes.get(best)!;
    if (count > lead || (count === lead && base === home)) best = base;
  }
  if (best == null) return fallback;
  return NIGHT_TO_DAY[fallback] ? DAY_TO_NIGHT[best] ?? best : best;
}

const PRECIPITATION_THEME: Partial<Record<WeatherCategory, CoverTheme>> = {
  thunder: 'rain', drizzle: 'rain', 'light-rain': 'rain', rain: 'rain', 'heavy-rain': 'rain', 'freezing-rain': 'rain',
  sleet: 'snow', snow: 'snow',
};
const SKY_FOR_THEME: Record<CoverTheme, CoverSky> = {
  clearCold: 'sun', clearWarm: 'warmSun', overcast: 'cloud', rain: 'rain', snow: 'snow', warning: 'none',
};

interface CoverInput {
  hours: StripHour[];
  nowHour: number;
  schoolDay: boolean;
  warning: { event: string; until: string } | null;
  high: number | null;
  category: WeatherCategory;
  verdict: string;
  /** The card's sub line: the wet hours' timing, else the brief's detail. */
  sub: string;
  tiles: WearTile[];
}

/**
 * A wet day's headline, placed against the moments: "Dry for the walk in, rain by lunch." The main element
 * already gives the hours, so the headline says what they mean. Null when no moment is wet.
 */
function wetHeadline(what: string, moments: { label: string; value: string }[], wetValues: string[]): string | null {
  const first = moments.findIndex(moment => wetValues.includes(moment.value));
  if (first < 0) return null;
  const label = (index: number) => moments[index].label.toLowerCase();
  if (first === 0) return `${what} from the ${label(0)}.`;
  const by = label(first) === 'after school' ? 'after school' : `by ${label(first)}`;
  // A moment with a small chance is not called dry.
  if (moments.slice(0, first).some(moment => moment.value !== 'Dry')) return `${what} ${by}.`;
  const dry = listPhrases(moments.slice(0, first).map((_, index) => label(index)));
  return `Dry for the ${dry}, ${what.toLowerCase()} ${by}.`;
}

/**
 * The feed cover: the day's topic picks the main element, in order warning, rain or snow ahead, strong
 * gusts ahead, a temperature worth leading with, else a quiet day led by its headline. The weather picks the ground.
 */
function buildCover(input: CoverInput): DailyCover {
  const { hours, nowHour, schoolDay, warning, category, verdict, sub, tiles } = input;
  const ahead = hours.filter(hour => hour.hour >= nowHour);
  const temps = hours.map(hour => hour.temp).filter(isFiniteNumber);
  const high = input.high ?? (temps.length ? Math.max(...temps) : null);
  const at = (hour: number) => hours.find(item => item.hour === hour);
  const run = wetRun(hours, nowHour);
  const gust = Math.max(0, ...ahead.map(hour => Math.max(hour.gust ?? 0, hour.wind ?? 0)));
  const walkIn = at(COVER_MOMENTS.school[0].hour)?.temp;
  const swing = temps.length ? Math.max(...temps) - Math.min(...temps) : 0;
  const tempTopic = high != null && (swing >= COVER_TEMPERATURE.swingF || high >= HOT_HIGH_F || (walkIn != null && walkIn <= COVER_TEMPERATURE.freezingF));

  let topic: CoverTopic;
  let kicker: string | null = null;
  let main: string;
  if (warning) {
    topic = 'warning';
    main = warning.event;
  } else if (run) {
    topic = run.what === 'Snow' ? 'snow' : 'rain';
    kicker = run.what;
    main = windowLabel(run.from, run.to);
  } else if (gust >= WIND.topicGustMph) {
    topic = 'wind';
    kicker = 'Gusts to';
    main = `${gust} mph`;
  } else if (tempTopic) {
    topic = 'temperature';
    main = `${Math.round(high!)}°`;
  } else {
    topic = 'quiet';
    main = verdict;
  }

  const day = NIGHT_TO_DAY[category] ?? category;
  const theme: CoverTheme = topic === 'warning' ? 'warning'
    : topic === 'snow' ? 'snow'
      : topic === 'rain' ? 'rain'
        : PRECIPITATION_THEME[day] ?? (day === 'cloud' || day === 'fog' ? 'overcast'
          : (high ?? -Infinity) >= COVER_TEMPERATURE.warmHighF ? 'clearWarm' : 'clearCold');
  const sky = topic === 'wind' && theme !== 'rain' && theme !== 'snow' ? 'wind' : SKY_FOR_THEME[theme];

  const wet = topic === 'rain' || topic === 'snow';
  const moments = warning ? [] : (schoolDay ? COVER_MOMENTS.school : COVER_MOMENTS.off).map(({ label, hour }) => {
    const item = at(hour);
    if (wet) {
      const chance = item?.chance;
      const value = chance == null ? '–'
        : chance >= RAIN_BAR.likely ? (item!.tone === 'storm' ? 'Storms' : item!.snow ? 'Snow' : 'Rain')
          : chance >= RAIN_BAR.faint ? `${chance}%` : 'Dry';
      return { label, value, temp: null, wet: (chance ?? 0) >= RAIN_BAR.likely };
    }
    return { label, value: item?.temp == null ? '–' : `${item.temp}°`, temp: item?.temp ?? null, wet: false };
  });

  return {
    theme,
    sky,
    topic,
    kicker,
    main,
    // The warning's name is the main element, so its headline is when the weather comes.
    head: topic === 'quiet' ? null
      : topic === 'warning' ? sub || verdict
        : wet ? wetHeadline(run!.what, moments, ['Rain', 'Storms', 'Snow']) ?? verdict
          : verdict,
    // The warning has its own line, so the advice leaves it out.
    advice: adviceLine(tiles.filter(tile => tile.tone !== 'storm'), true),
    moments,
    action: warning ? `${warning.until === 'in effect' ? 'In effect' : `In force ${warning.until}`}. Follow NWS warnings.` : null,
    design: null,
  };
}


/** NWS wind chill (°F), defined at or under 50° with wind over 3 mph; otherwise the air temperature. */
function windChill(tempF: number, mph: number): number {
  if (tempF > 50 || mph <= 3) return tempF;
  const k = mph ** 0.16;
  return Math.round(35.74 + 0.6215 * tempF - 35.75 * k + 0.4275 * tempF * k);
}

/** The hourly card's category at `at`, else the day's. */
function categoryAt(forecast: ForecastBundle, at: number, fallback: WeatherCategory): WeatherCategory {
  return forecast.hourly.find(hour => {
    const start = Date.parse(hour.time);
    return start <= at && start + 3_600_000 > at;
  })?.category ?? fallback;
}

/**
 * A moment's icon: the hour's own rain chance first (likely rain, storms or snow; a 20% hour is a
 * cloud), then its forecast sky, as the moon after sunset. A dry hour never shows rain.
 */
function momentIcon(hour: StripHour | undefined, category: WeatherCategory, night: boolean): CardIcon {
  const chance = hour?.chance ?? null;
  if (chance != null && chance >= RAIN_BAR.likely) return hour!.tone === 'storm' ? 'cloud-lightning' : hour!.snow ? 'cloud-snow' : 'cloud-rain';
  if (chance != null && chance >= RAIN_BAR.faint) return 'cloud';
  const icon = CATEGORY_ICONS[category];
  if (icon === 'sun') return night ? 'moon' : 'sun';
  if (icon === 'cloud-sun') return night ? 'cloud-moon' : 'cloud-sun';
  return icon === 'cloud-fog' ? icon : 'cloud';
}

interface HourlyInput {
  forecast: ForecastBundle;
  hours: StripHour[];
  nowHour: number;
  schoolDay: boolean;
  dateKey: string;
  timeZone: string;
  category: WeatherCategory;
  sun: StoryExtras['sun'];
}

/**
 * The hour-by-hour slide's sentence. A wet day places its rain against the school day ("Dry for
 * school, rain 4 to 8 PM."); a dry one gives the walk in and the warmest hour ("Cold walk in, 57° by 1 PM.").
 */
function hourlyHeadline(input: HourlyInput, run: WetRun | null): string {
  const { hours, schoolDay } = input;
  if (run) {
    const span = lowerFirst(windowLabel(run.from, run.to));
    const what = run.what.toLowerCase();
    const school = schoolDay ? SCHOOL_DAY_BANDS.find(band => band.emphasis) : undefined;
    if (school && run.from * 60 >= school.to) return `Dry for school, ${what} ${span}.`;
    if (school && run.to * 60 <= school.from) return `${run.what} ${span}, dry for school.`;
    return `${run.what} ${span}.`;
  }
  const known = hours.filter(hour => hour.temp != null);
  if (!known.length) return 'Hourly forecast not available.';
  const warmest = known.reduce((best, hour) => (hour.temp! > best.temp! ? hour : best));
  const first = (schoolDay ? HOURLY_MOMENTS.school : HOURLY_MOMENTS.off)[0];
  const opening = hours.find(hour => hour.hour === first.hour)?.temp;
  if (opening == null) return `Warmest ${warmest.temp}° at ${clockLabel(warmest.hour)}.`;
  const feel = opening <= 40 ? 'Cold' : opening <= 55 ? 'Cool' : opening < 75 ? 'Mild' : 'Warm';
  return `${feel} ${first.label.toLowerCase()}, ${warmest.temp}° by ${clockLabel(warmest.hour)}.`;
}

/** Slide 2: five moments of the day, the rain window drawn once, and a heads-up for practice. */
function buildHourlySlide(input: HourlyInput): HourlySlide {
  const { forecast, hours, nowHour, schoolDay, dateKey, timeZone, category, sun } = input;
  const run = wetRun(hours, nowHour);
  const inRun = (hour: number) => run != null && hour >= run.from && hour < run.to;
  const moments = (schoolDay ? HOURLY_MOMENTS.school : HOURLY_MOMENTS.off).map(({ label, hour }): HourlyMoment => {
    const item = hours.find(entry => entry.hour === hour);
    const at = zonedInstant(dateKey, hour * 60, timeZone);
    const night = sun != null && (at < sun.sunrise || at >= sun.sunset);
    const chill = item?.temp != null && item.wind != null ? windChill(item.temp, item.wind) : null;
    return {
      label,
      hour,
      clock: upperFirst(clockLabel(hour)),
      temp: item?.temp ?? null,
      feelsLike: chill != null && item!.temp! - chill >= HOURLY_HEADS_UP.feelsGapF ? chill : null,
      icon: momentIcon(item, categoryAt(forecast, at, category), night),
      wet: inRun(hour),
    };
  });

  const heads: string[] = [];
  const sunsetHour = sun ? Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(sun.sunset)) : null;
  if (schoolDay && sun && sunsetHour != null && sunsetHour >= ACTIVITIES.from && sunsetHour < ACTIVITIES.to) heads.push(`Sunset ${sun.setLabel}, during practice.`);
  const dismissal = HOURLY_MOMENTS.school[2].hour;
  const later = hours.filter(hour => hour.hour >= Math.max(dismissal, nowHour));
  const gust = Math.max(0, ...later.map(hour => Math.max(hour.gust ?? 0, hour.wind ?? 0)));
  if (gust >= HOURLY_HEADS_UP.gustMph) heads.push(`Gusts to ${gust} mph ${schoolDay ? 'after school' : 'this afternoon'}.`);

  let rain: HourlySlide['rain'] = null;
  if (run) {
    const peak = Math.max(...hours.filter(hour => inRun(hour.hour)).map(hour => hour.chance ?? 0));
    rain = { from: run.from, to: run.to, text: `${run.what} ${lowerFirst(windowLabel(run.from, run.to))}, up to ${peak}%` };
  }
  return { headline: hourlyHeadline(input, run), moments, rain, headsUp: heads.join(' ') };
}


/**
 * Which days the week slide shows, from the weekday it is posted (0 Sunday to 6 Saturday). Monday
 * shows its own school week; Friday shows tonight, the weekend and Monday; every other day the next
 * `WEEK_DAYS` days from tomorrow, which on Sunday is the school week.
 */
export function weekWindow(weekday: number, todayKey: string): { title: string; keys: string[]; tonight: boolean } {
  if (weekday === 1) return { title: 'This school week', keys: Array.from({ length: WEEK_DAYS }, (_, i) => addDays(todayKey, i)), tonight: false };
  if (weekday === 5) return { title: 'This weekend', keys: [1, 2, 3].map(i => addDays(todayKey, i)), tonight: true };
  return { title: 'Next five days', keys: Array.from({ length: WEEK_DAYS }, (_, i) => addDays(todayKey, i + 1)), tonight: false };
}

const WEEK_MARKS: Record<WeatherCategory, WeekMark> = {
  thunder: 'rain', drizzle: 'rain', 'light-rain': 'rain', rain: 'rain', 'heavy-rain': 'rain', 'freezing-rain': 'rain',
  sleet: 'snow', snow: 'snow',
  cloud: 'cloud', 'cloud-night': 'cloud', fog: 'cloud',
  'partly-cloudy-day': 'cloud-sun', 'partly-cloudy-night': 'cloud-sun',
  'clear-day': 'sun', 'clear-night': 'sun',
};

/** One day the headline may name: its phrase in the sentence, and its flag. */
interface WeekPick { key: string; phrase: string; flag: NonNullable<WeekDay['flag']> }

interface WeekCandidate {
  key: string;
  row: DailyRow;
  hours: StripHour[];
}

/** Rules 2 to 5 of the week headline, each giving its first matching day. */
function weekRules(days: WeekCandidate[], previousHigh: number | null): WeekPick[] {
  const picks: WeekPick[] = [];
  const name = (key: string) => WEEKDAY_NAMES[weekdayOf(key)];

  const wet = days.find(day => (day.row.precipitation ?? 0) >= WEEK_HEADLINE.wetChance);
  if (wet) {
    const run = wetRun(wet.hours, STRIP_HOURS.first);
    const category = wet.row.category;
    const what = run?.what ?? (category === 'snow' || category === 'sleet' ? 'Snow' : category === 'thunder' ? 'Storms' : 'Rain');
    const advice = what === 'Snow' ? 'Wear boots with grip.' : 'Bring an umbrella.';
    const when = run ? `${what} from ${clockLabel(run.from)}.` : `${wet.row.shortForecast}.`;
    picks.push({ key: wet.key, phrase: `${what} ${name(wet.key)}`, flag: { figure: `${wet.row.precipitation}%`, sub: what.toLowerCase(), note: `${when} ${advice}`, tone: 'rain' } });
  }

  const strongest = (day: WeekCandidate) => day.hours.reduce<StripHour | null>((best, hour) => {
    const value = Math.max(hour.gust ?? 0, hour.wind ?? 0);
    return value > (best ? Math.max(best.gust ?? 0, best.wind ?? 0) : 0) ? hour : best;
  }, null);
  for (const day of days) {
    const peak = strongest(day);
    const gust = peak ? Math.max(peak.gust ?? 0, peak.wind ?? 0) : 0;
    if (gust >= WIND.topicGustMph) {
      picks.push({ key: day.key, phrase: `Windy ${name(day.key)}`, flag: { figure: `${gust} mph`, sub: 'gusts to', note: `Gusts to ${gust} mph around ${clockLabel(peak!.hour)}.`, tone: 'wind' } });
      break;
    }
  }

  const walkHour = COVER_MOMENTS.school[0].hour;
  const walks = days
    .filter(day => weekdayOf(day.key) >= 1 && weekdayOf(day.key) <= 5)
    .map(day => ({ day, temp: day.hours.find(hour => hour.hour === walkHour)?.temp ?? null }))
    .filter((walk): walk is { day: WeekCandidate; temp: number } => walk.temp != null);
  const coldest = walks.reduce<(typeof walks)[number] | null>((best, walk) => (!best || walk.temp < best.temp ? walk : best), null);
  if (coldest && coldest.temp <= WEEK_HEADLINE.coldWalkF) {
    picks.push({ key: coldest.day.key, phrase: `Coldest ${name(coldest.day.key)}`, flag: { figure: `${coldest.temp}°`, sub: 'walk in', note: `${coldest.temp}° on the walk in. Wear a winter coat.`, tone: coldest.temp } });
  }

  let before = previousHigh;
  let beforeName = 'today';
  for (const day of days) {
    const high = day.row.high;
    if (high != null && before != null && Math.abs(high - before) >= WEEK_HEADLINE.swingF) {
      const warmer = high > before;
      picks.push({
        key: day.key,
        phrase: `${warmer ? 'Warmer' : 'Colder'} ${name(day.key)}`,
        flag: { figure: `${high}°`, sub: 'high', note: `${Math.abs(high - before)}° ${warmer ? 'warmer' : 'colder'} than ${beforeName}.`, tone: high },
      });
      break;
    }
    before = high;
    beforeName = name(day.key);
  }
  return picks;
}

/**
 * The week headline: at most two days, by rule order (Friday's game, rain or snow, wind, the coldest
 * walk in, a swing in the high), joined with a comma. With none, the week is called dry or quiet with
 * the decade of its median high.
 */
function weekHeadline(picks: WeekPick[], days: WeekCandidate[]): { headline: string; named: WeekPick[] } {
  const named: WeekPick[] = [];
  for (const pick of picks) {
    if (named.length >= 2) break;
    if (!named.some(item => item.key === pick.key)) named.push(pick);
  }
  if (named.length) return { headline: `${named.map((pick, index) => (index ? lowerFirst(pick.phrase) : pick.phrase)).join(', ')}.`, named };
  const highs = days.map(day => day.row.high).filter(isFiniteNumber).sort((a, b) => a - b);
  const dry = days.every(day => (day.row.precipitation ?? 0) < RAIN_BAR.faint) ? 'Dry' : 'Quiet';
  if (!highs.length) return { headline: `${dry} week ahead.`, named };
  const median = highs[Math.floor(highs.length / 2)];
  const decade = Math.floor(median / 10) * 10;
  return { headline: decade >= 10 ? `${dry} week, highs in the ${decade}s.` : `${dry} week, highs near ${median}°.`, named };
}

/**
 * Slide 3. Days are matched to the forecast by date key, never by position: in the evening the first
 * daily row can be tonight. A day the forecast does not reach is left out.
 */
function buildWeekSlide(forecast: ForecastBundle, now: number, dateKey: string, timeZone: string): WeekSlide {
  const window = weekWindow(localParts(now, timeZone).weekday, dateKey);
  const rowFor = (key: string) => forecast.daily.find(row => row.key === key);
  const days: WeekCandidate[] = window.keys
    .map(key => ({ key, row: rowFor(key), hours: stripHours(forecast, key, timeZone) }))
    .filter((day): day is WeekCandidate => day.row != null);

  const picks: WeekPick[] = [];
  let tonight: WeekDay | null = null;
  if (window.tonight) {
    const night = stripHours(forecast, dateKey, timeZone, { first: FRIDAY_NIGHT.from, last: FRIDAY_NIGHT.to });
    const start = night.find(hour => hour.hour === FRIDAY_NIGHT.from)?.temp ?? null;
    if (start != null) {
      const end = night.find(hour => hour.hour === FRIDAY_NIGHT.to)?.temp ?? null;
      const chance = Math.max(0, ...night.filter(hour => hour.hour < FRIDAY_NIGHT.to).map(hour => hour.chance ?? 0));
      const category = categoryAt(forecast, zonedInstant(dateKey, FRIDAY_NIGHT.from * 60, timeZone), rowFor(dateKey)?.category ?? 'cloud');
      const clear = category === 'clear-night' || category === 'clear-day';
      const wet = chance >= RAIN_BAR.likely;
      const cold = start < WEEK_HEADLINE.gameColdF;
      const phrase = wet ? 'Rain for the game' : cold ? 'Cold for the game' : clear ? 'Clear for the game' : 'Dry for the game';
      const dryNote = [end == null ? null : `Down to ${end}° by ${clockLabel(FRIDAY_NIGHT.to)}.`, cold ? 'Wear a coat.' : null].filter(Boolean).join(' ');
      const flag = wet
        ? { figure: `${chance}%`, sub: 'rain', note: `Rain ${windowLabel(FRIDAY_NIGHT.from, FRIDAY_NIGHT.to).toLowerCase()}. Bring a rain jacket.`, tone: 'rain' as const }
        : { figure: `${start}°`, sub: `at ${clockLabel(FRIDAY_NIGHT.from)}`, note: dryNote || 'Dry all evening.', tone: start };
      picks.push({ key: dateKey, phrase, flag });
      tonight = { key: dateKey, name: 'Tonight', long: 'Tonight', mark: wet ? 'rain' : clear ? 'moon' : 'cloud', high: start, weekend: false, next: false, night: true, flag: null };
    }
  }
  picks.push(...weekRules(days, rowFor(addDays(window.keys[0], -1))?.high ?? null));
  const { headline, named } = weekHeadline(picks, days);
  const flagOf = (key: string) => named.find(pick => pick.key === key)?.flag ?? null;

  const rows: WeekDay[] = days.map(({ key, row }) => {
    const weekday = weekdayOf(key);
    return {
      key,
      name: WEEKDAY_NAMES[weekday].slice(0, 3),
      long: WEEKDAY_NAMES[weekday],
      mark: WEEK_MARKS[row.category],
      high: row.high,
      weekend: weekday === 0 || weekday === 6,
      next: window.tonight && weekday === 1,
      night: false,
      flag: flagOf(key),
    };
  });
  if (tonight) rows.unshift({ ...tonight, flag: flagOf(dateKey) });
  return { title: window.title, headline, days: rows, calm: named.length ? null : 'Nothing to plan around.' };
}

/** The morning card's content: the dashboard brief laid out around the school day. Pure. */
export function buildDailyCard(input: DailyCardInput): DailyCardModel {
  const { brief, forecast, alerts = [], now, schoolDay, place } = input;
  const timeZone = forecast.location.timeZone;
  const dateKey = localDateKey(now, timeZone);
  const hours = stripHours(forecast, dateKey, timeZone);
  const nowHour = Math.floor(localParts(now, timeZone).minutes / 60);
  const warning = pickHomeWarning(alerts, timeZone);
  const today = forecast.daily[0];
  const walkIn = zonedInstant(dateKey, WALK_IN_MINUTE, timeZone);
  const wind = parseWindLabel(forecast.current.wind ?? '');
  const updatedAt = forecast.hourlyUpdatedAt ? Date.parse(forecast.hourlyUpdatedAt) : NaN;
  const source = sourceLabel(forecast, brief);
  const category = dominantCategory(forecast, dateKey, timeZone, walkIn);
  const sun = solarPosition(forecast.location.lat, forecast.location.lon, new Date(walkIn));
  const sunToday = sunTimes(forecast, dateKey, walkIn, sun);
  const bands = schoolDay ? SCHOOL_DAY_BANDS : [];
  const tiles = wearTiles(input, hours, warning != null);
  const high = today?.high ?? null;
  // Hours already over still show on the strip, but the timing only speaks of what is ahead.
  const sub = (CLOCK_TIME.test(brief.title) ? null : timingLine(hours, bands, schoolDay, nowHour))
    ?? (brief.detail || (brief.kind === 'everyday' ? brief.guidance[0] ?? '' : ''));
  const cover = buildCover({ hours, nowHour, schoolDay, warning, high, category, verdict: brief.title, sub, tiles });
  const skyInput = {
    category,
    cloudCoverPercent: category === forecast.current.category ? forecast.current.cloudCoverPercent ?? null : null,
    sun,
    seed: `daily-${dateKey}-${category}`,
  };
  if (!warning) {
    cover.design = coverDesign({ ...input, hours, nowHour, dateKey, timeZone, high, low: today?.low ?? null, tiles, sun: sunToday, skyInput });
  }
  const walkInTemp = hours.find(hour => hour.hour === (schoolDay ? COVER_DAY_MOMENTS.school : COVER_DAY_MOMENTS.off)[0].hour)?.temp ?? null;
  return {
    dateLabel: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'short', day: 'numeric' }).format(now),
    dateKey,
    place,
    high,
    low: today?.low ?? null,
    alert: warning ? `${warning.event} ${warning.until}` : null,
    verdict: brief.title,
    sub,
    strip: { ...stripHeading(hours, nowHour), hours, nowHour, bands },
    story: { wind: windHeading(hours, nowHour), sun: sunToday, now, tomorrow: tomorrowPreview(forecast) },
    tiles,
    advice: adviceLine(tiles),
    footer: {
      brand: 'EdgeWARN daily',
      updated: Number.isFinite(updatedAt)
        ? `${source}, updated ${new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(updatedAt)}`
        : source,
    },
    cover,
    slides: {
      hourly: buildHourlySlide({ forecast, hours, nowHour, schoolDay, dateKey, timeZone, category, sun: sunToday }),
      week: buildWeekSlide(forecast, now, dateKey, timeZone),
    },
    post: historyEntry(dateKey, cover.design, { high, low: today?.low ?? null, walkIn: walkInTemp }),
    sky: {
      // The RTMA reading is the sky right now, so it only refines a day whose sky is the one outside.
      ...skyInput,
      windMph: wind.speedMph,
      windFromDeg: wind.directionDegrees,
    },
  };
}

const SKY_WORDS: Partial<Record<WeatherCategory, string>> = {
  'clear-day': 'Sunny', 'clear-night': 'Clear', 'partly-cloudy-day': 'Partly sunny', 'partly-cloudy-night': 'Partly cloudy',
};

/** A local clock instant as hours after midnight: 6:43 AM is 6.72. */
function localHours(instant: number, timeZone: string): number {
  return localParts(instant, timeZone).minutes / 60;
}

/**
 * The cover's design: the day's hours as the layouts draw them, the sun, the cloud over the day (the
 * forecast's sky cover, else the dashboard scene's for the day's sky) and the sun's height at any hour.
 */
function coverDesign(input: DailyCardInput & {
  hours: StripHour[]; nowHour: number; dateKey: string; timeZone: string; high: number | null; low: number | null;
  tiles: WearTile[]; sun: StoryExtras['sun']; skyInput: Parameters<typeof buildScene>[0];
}): CoverDesign {
  const { forecast, hours, dateKey, timeZone, now, schoolDay, brief } = input;
  const { lat, lon } = forecast.location;
  const covers = hours.map(hour => hour.cloud).filter(isFiniteNumber);
  const cloud = covers.length
    ? covers.reduce((sum, value) => sum + value, 0) / covers.length / 100
    : buildScene(input.skyInput).cloudCover;
  const tomorrowKey = addDays(dateKey, 1);
  const next = forecast.daily.find(row => row.key === tomorrowKey);
  const sun = input.sun;
  const coverHours: CoverHour[] = hours.map(({ hour, temp, chance, gust, fall, fog }) => ({ hour, temp, chance, gust, fall, fog }));
  return buildCoverDesign({
    hours: coverHours,
    nowHour: input.nowHour,
    schoolDay,
    weekday: localParts(now, timeZone).weekday,
    dateKey,
    dateLine: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric' }).format(now),
    high: input.high,
    low: input.low,
    tomorrow: next ? { name: WEEKDAY_NAMES[weekdayOf(tomorrowKey)], high: next.high, low: next.low } : null,
    history: (input.history ?? []).filter(entry => entry.dateKey < dateKey),
    sun: sun ? { rise: localHours(sun.sunrise, timeZone), set: localHours(sun.sunset, timeZone), riseLabel: sun.riseLabel, setLabel: sun.setLabel } : null,
    skyWord: SKY_WORDS[input.skyInput.category] ?? 'Cloudy',
    cloud,
    hazardBrief: brief.kind === 'hazard' ? brief.title : null,
    advice: input.tiles.filter(tile => tile.tone !== 'storm').map(tile => tile.text),
    altitudeAt: hour => solarPosition(lat, lon, new Date(zonedInstant(dateKey, hour * 60, timeZone))).altitudeDeg,
  });
}
