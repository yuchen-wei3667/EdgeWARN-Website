import type { HourlyCard, WeatherCategory } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import { isTornadoWarning, isFlashFloodEmergency } from '@edgewarn/web-utils/alerts';
import type { NearbyStorm, OutlookHit, SourceState } from '../types';
import { solarPosition } from '@edgewarn/web-utils/geo';
import { alertStatus } from '../utils/alertStatus';

/**
 * Wording and precedence for the home page ("Today"). Pure, so tests pin every sentence the page can show.
 */

/* ── Sky ──────────────────────────────────────────────────────────────── */

type Sky ='clear-day' | 'partly-cloudy' | 'overcast' | 'rain' | 'thunderstorm' | 'snow' | 'fog' | 'clear-night';

/** The page background follows the current condition. A storm cell within range outranks the condition text. */
export function skyFor(category: WeatherCategory | null | undefined, thunderNearby: boolean): Sky {
  if (thunderNearby || category === 'thunder') return 'thunderstorm';
  switch (category) {
    case 'snow':
    case 'sleet':
      return 'snow';
    case 'drizzle':
    case 'light-rain':
    case 'rain':
    case 'heavy-rain':
    case 'freezing-rain':
      return 'rain';
    case 'fog':
      return 'fog';
    case 'cloud':
    case 'cloud-night':
      return 'overcast';
    case 'clear-day':
      return 'clear-day';
    case 'clear-night':
      return 'clear-night';
    default:
      return 'partly-cloudy';
  }
}

/* ── Status line ──────────────────────────────────────────────────────── */

export interface StatusLine {
  /** `ok` (green dot) only after a complete alert check; `unknown` draws the quiet hollow dot. */
  tone: 'ok' | 'notice' | 'pending' | 'unknown';
  text: string;
}

/** Outlook hits at or above this priority count as a severe outlook (SPC Marginal, WPC Marginal, WSSI Minor). */
const OUTLOOK_NOTICE_PRIORITY = 2;

const sentenceStem = (text: string) => text.trim().replace(/[.!?]+$/, '');

/**
 * The pill at the top of a calm page. Alerts outrank outlooks; an unchecked or partly checked source is never
 * reported as clear. Freshness lives in the footer, not here.
 */
export function statusLine(alerts: SourceState<NWSAlertFeature[]>, outlook: SourceState<OutlookHit[]>): StatusLine {
  if (alerts.data.length) {
    const first = alerts.data[0].properties.event;
    const more = alerts.data.length - 1;
    const text = more ? `${first} and ${more} more alert${more === 1 ? '' : 's'} in effect` : `${first} in effect`;
    return { tone: 'notice', text };
  }
  const status = alertStatus({ alerts });
  if (status === 'checking') return { tone: 'pending', text: 'Checking for warnings and watches' };
  if (status === 'unknown') return { tone: 'unknown', text: 'Can’t check alerts right now' };
  const notable = outlook.data.filter(hit => hit.priority >= OUTLOOK_NOTICE_PRIORITY).sort((a, b) => b.priority - a.priority)[0];
  if (notable) return { tone: 'notice', text: sentenceStem(notable.summary) };
  if (!outlook.updatedAt || outlook.error) return { tone: 'ok', text: 'No warnings or watches' };
  return { tone: 'ok', text: 'No warnings, watches or severe outlooks' };
}

/* ── Next 12 hours ────────────────────────────────────────────────────── */

export interface StripHour {
  time: string;
  label: string;
  temp: number;
  category: WeatherCategory;
  /** Chance of precipitation, shown when it reaches POP_SHOWN. */
  pop: number | null;
  night: boolean;
  /** 0 at the warmest hour, 1 at the coolest. */
  y: number;
}

export interface Strip {
  hours: StripHour[];
  low: number;
  high: number;
  /** The first run of night hours, as fractions of the strip width. */
  night: { from: number; to: number; label: 'Sunset' | 'Sunrise' | 'Night' } | null;
  showPop: boolean;
  /** "No rain expected", "Rain until about 8 PM". Null when no hour has a precipitation chance. */
  summary: string | null;
  /** SVG path in a 1200 x 72 box (see the strip tokens in home.module.css). */
  path: string;
  ariaLabel: string;
}

const HOUR_MS = 3_600_000;
const SUNRISE_ALTITUDE_DEG = -0.833;
/** An hour is wet at this chance or more, or when its condition is precipitation. */
const WET_POP = 30;
const LIKELY_POP = 60;
const POP_SHOWN = 10;
const WET: ReadonlySet<WeatherCategory> = new Set(['thunder', 'drizzle', 'light-rain', 'rain', 'heavy-rain', 'sleet', 'freezing-rain', 'snow']);
const SNOWY: ReadonlySet<WeatherCategory> = new Set(['snow', 'sleet']);
/** Path geometry, in SVG user units: one column per hour, the box 72 tall; y runs from 8 (warmest) to 64 (coolest). */
export const STRIP_COLUMN = 100;
export const STRIP_HEIGHT = 72;
const PATH_COLUMN = STRIP_COLUMN;
const PATH_TOP = 8;
const PATH_SPAN = 56;

const isWet = (hour: StripHour) => (hour.pop ?? 0) >= WET_POP || WET.has(hour.category);

function linePath(hours: StripHour[]): string {
  return hours.map((hour, index) => {
    const x = index * PATH_COLUMN + PATH_COLUMN / 2;
    const y = PATH_TOP + hour.y * PATH_SPAN;
    if (index === 0) return `M${x} ${y}`;
    const prevX = x - PATH_COLUMN;
    const prevY = PATH_TOP + hours[index - 1].y * PATH_SPAN;
    return `C${prevX + PATH_COLUMN / 2} ${prevY} ${x - PATH_COLUMN / 2} ${y} ${x} ${y}`;
  }).join('');
}

function nightRun(hours: StripHour[]): Strip['night'] {
  const start = hours.findIndex(hour => hour.night);
  if (start < 0) return null;
  const after = hours.findIndex((hour, index) => index > start && !hour.night);
  const end = after < 0 ? hours.length : after;
  const label = start > 0 ? 'Sunset' : end < hours.length ? 'Sunrise' : 'Night';
  return { from: start / hours.length, to: end / hours.length, label };
}

function rainSummary(hours: StripHour[], low: number): string | null {
  if (hours.every(hour => hour.pop == null) && !hours.some(isWet)) return null;
  const firstWet = hours.findIndex(isWet);
  if (firstWet < 0) return low <= 35 ? 'No rain or snow expected' : 'No rain expected';
  const word = hours.some(hour => isWet(hour) && SNOWY.has(hour.category)) ? 'Snow' : 'Rain';
  if (firstWet === 0) {
    const dry = hours.findIndex(hour => !isWet(hour));
    return dry < 0 ? `${word} through the next 12 hours` : `${word} until about ${hours[dry].label}`;
  }
  const hour = hours[firstWet];
  return `${word} ${(hour.pop ?? 0) >= LIKELY_POP ? 'likely' : 'possible'} from about ${hour.label}`;
}

/** The home strip: up to `count` hours, with day and night from the sun's height at each hour's midpoint. */
export function buildStrip(hourly: HourlyCard[], lat: number, lon: number, now = Date.now(), count = 12): Strip | null {
  const cards = hourly.slice(0, count);
  if (!cards.length) return null;
  const temps = cards.map(card => Math.round(card.temperature));
  const low = Math.min(...temps);
  const high = Math.max(...temps);
  const hours = cards.map((card, index): StripHour => {
    const middle = card.isNow ? now : Date.parse(card.time) + HOUR_MS / 2;
    const night = solarPosition(lat, lon, new Date(Number.isFinite(middle) ? middle : now)).altitudeDeg < SUNRISE_ALTITUDE_DEG;
    return {
      time: card.time,
      label: card.label,
      temp: temps[index],
      category: card.category,
      pop: card.precipitation,
      night,
      y: high === low ? 0.5 : (high - temps[index]) / (high - low),
    };
  });
  return {
    hours,
    low,
    high,
    night: nightRun(hours),
    showPop: hours.some(hour => (hour.pop ?? 0) >= POP_SHOWN),
    summary: rainSummary(hours, low),
    path: linePath(hours),
    ariaLabel: `Temperatures: ${hours.map((hour, index) => `${index === 0 ? 'now' : hour.label} ${hour.temp}`).join(', ')}`,
  };
}

export const popShown = (pop: number | null) => pop != null && pop >= POP_SHOWN;

/* ── Details ──────────────────────────────────────────────────────────── */

const SPC_LEVELS: Record<string, string> = {
  MRGL: 'Marginal risk (1 of 5)', SLGT: 'Slight risk (2 of 5)', ENH: 'Enhanced risk (3 of 5)', MDT: 'Moderate risk (4 of 5)', HIGH: 'High risk (5 of 5)',
};
const ERO_LEVELS: Record<string, string> = {
  Marginal: 'Marginal risk (1 of 4)', Slight: 'Slight risk (2 of 4)', Moderate: 'Moderate risk (3 of 4)', High: 'High risk (4 of 4)',
};

/** The Severe outlook row: the SPC Day 1 category at the point. General thunderstorms are not a severe risk. */
export function severeOutlookValue(outlook: SourceState<OutlookHit[]>): string {
  const spc = outlook.data.find(hit => hit.kind === 'spc');
  const level = spc?.level ? SPC_LEVELS[spc.level] : undefined;
  if (level) return level;
  if (!outlook.updatedAt) return outlook.error ? 'Unavailable' : 'Checking';
  if (outlook.error) return 'Unavailable';
  return 'None for your area';
}

/** Extra rows for the flooding and winter outlooks, only when one applies at the point. */
export function otherOutlookRows(outlook: OutlookHit[]): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const ero = outlook.find(hit => hit.kind === 'wpc-ero');
  if (ero?.level) rows.push(['Flooding outlook', ERO_LEVELS[ero.level] ?? ero.level]);
  const winter = outlook.find(hit => hit.kind === 'wpc-winter' && hit.priority >= OUTLOOK_NOTICE_PRIORITY);
  if (winter?.level) rows.push(['Winter outlook', `${winter.level.charAt(0)}${winter.level.slice(1).toLowerCase()} impacts`]);
  return rows;
}

/* ── Radar caption ────────────────────────────────────────────────────── */

/** One line under "Radar". Only says what the storm tracker or the point reading supports. */
export function radarSummary(storms: SourceState<NearbyStorm[]>, precipRateInHr: number | null | undefined): string | null {
  const nearest = storms.data[0];
  if (nearest) {
    const kind = nearest.label === 'Strong Thunderstorm' ? 'Strong storm' : 'Storm';
    return `${kind} ${nearest.distanceMiles} mi ${nearest.direction}${nearest.motion ? `, moving ${nearest.motion}` : ''}`;
  }
  if (precipRateInHr != null && precipRateInHr > 0) return 'Precipitation at your location';
  if (storms.updatedAt && !storms.error) return 'No storms nearby';
  return null;
}

/* ── Warning state ────────────────────────────────────────────────────── */

const COMPASS: Record<string, string> = {
  north: 'N', northeast: 'NE', east: 'E', southeast: 'SE', south: 'S', southwest: 'SW', west: 'W', northwest: 'NW',
};

/** "NE at 35 mph" from the warning text ("…moving northeast at 35 mph"). */
export function alertMotion(alert: NWSAlertFeature): string | null {
  const match = /\bmoving\s+(north(?:east|west)?|south(?:east|west)?|east|west)\s+at\s+(\d+)\s*mph/i.exec(alert.properties.description ?? '');
  return match ? `${COMPASS[match[1].toLowerCase()]} at ${match[2]} mph` : null;
}

/** The short instruction set large on a warning page. The full NWS command sits under it. */
export function warningHeadline(alert: NWSAlertFeature): string {
  const event = alert.properties.event.trim().toLowerCase();
  if (isTornadoWarning(alert)) return 'Take cover now.';
  if (isFlashFloodEmergency(alert)) return 'Get to higher ground now.';
  if (event === 'flash flood warning') return 'Move to higher ground.';
  if (/warning/.test(event)) return 'Move indoors now.';
  if (/watch/.test(event)) return 'Be ready to act.';
  if (event === 'special weather statement') return 'A strong storm is near.';
  return 'Stay weather aware.';
}

/** "is inside the warning area", or null when the alert has no area wording that fits. */
export function warningAreaPhrase(event: string): string | null {
  if (/\bwarning\b/i.test(event)) return 'is inside the warning area';
  if (/\bwatch\b/i.test(event)) return 'is inside the watch area';
  return null;
}
