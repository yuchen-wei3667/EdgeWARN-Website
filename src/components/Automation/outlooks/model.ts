import { SPC_D48_COLORS, SPC_OUTLOOK_COLORS, SPC_PROB_COLORS, WPC_ERO_COLORS } from '@/components/Map/constants';
import type { Chip, LadderStep } from '../shared/cardChrome';
import { POSTER_COLORS } from './cardLayout';

/**
 * What the `/automation/outlooks` card says about one SPC convective or WPC excessive rainfall outlook.
 * Pure: the loader hands in `OutlookData` (areas by level, times, hazard probabilities, where the home
 * point falls, the states the top level covers) and this picks the mode, the words, the ladder and the chips.
 * Colours are the map's (`Map/constants.ts`), so the card and the map agree.
 */

export type OutlookType = 'spc' | 'wpc';
export type OutlookDay = 1 | 2 | 3 | 4 | 5;
export type OutlookScaleId = 'spc-cat' | 'spc-d48' | 'wpc-ero';
export type Hazard = 'tornado' | 'wind' | 'hail';

interface ScaleLevel {
  /** The code in the feed: `MRGL`, `15`, `Moderate`. */
  code: string;
  /** "Marginal", "15%". */
  name: string;
  /** The title when this level is the one the card names. */
  title: string;
  color: string;
  /** Rung on the ladder, from 1; 0 for general thunderstorms, which are below it. */
  rung: number;
}

const SPC_CATEGORIES: [string, string][] = [['TSTM', 'General thunderstorms'], ['MRGL', 'Marginal'], ['SLGT', 'Slight'], ['ENH', 'Enhanced'], ['MDT', 'Moderate'], ['HIGH', 'High']];
const ERO_CATEGORIES = ['Marginal', 'Slight', 'Moderate', 'High'];

export const OUTLOOK_SCALES: Record<OutlookScaleId, ScaleLevel[]> = {
  'spc-cat': SPC_CATEGORIES.map(([code, name], rung) => ({ code, name, title: rung ? `${name} risk` : name, color: SPC_OUTLOOK_COLORS[code], rung })),
  'spc-d48': ['15', '30'].map((code, index) => ({ code, name: `${code}%`, title: `${code}% severe area`, color: SPC_D48_COLORS[code], rung: index + 1 })),
  'wpc-ero': ERO_CATEGORIES.map((name, index) => ({ code: name, name, title: `${name} risk`, color: WPC_ERO_COLORS[name], rung: index + 1 })),
};

export function scaleFor(type: OutlookType, day: OutlookDay): OutlookScaleId {
  if (type === 'wpc') return 'wpc-ero';
  return day >= 4 ? 'spc-d48' : 'spc-cat';
}

/** One level's areas. `level` indexes `OUTLOOK_SCALES[scale]`. */
export interface OutlookArea { level: number; geometry: GeoJSON.MultiPolygon }

export interface HazardData {
  hazard: Hazard;
  /** Highest probability anywhere, percent, or null when the hazard has no area. */
  max: number | null;
  /** Highest probability at the home point, percent, or null outside every area. */
  atHome: number | null;
  /** A conditional intensity group (or significant-severe) area anywhere, and at the home point. */
  intense: boolean;
  intenseAtHome: boolean;
}

export interface OutlookData {
  /** The home point's short name ("Edgemont"), as the card's sentences say it. */
  homeName: string;
  type: OutlookType;
  day: OutlookDay;
  scale: OutlookScaleId;
  /** ISO times; null where the feed gives none (an empty ERO). */
  issued: string | null;
  validStart: string;
  validEnd: string | null;
  /** Low level first. */
  areas: OutlookArea[];
  /** Highest level anywhere, and at the home point (indexes into the scale), or null for none. */
  top: number | null;
  home: number | null;
  /** SPC days 1 and 2. */
  hazards: HazardData[] | null;
  /** SPC days 1-3: the outlook's `...SUMMARY...`; days 4-5: the first sentence of the discussion. */
  summary: string | null;
  /** SPC days 4-5 with "Predictability Too Low". */
  predictabilityTooLow: boolean;
  /** The states the top level covers, west to east, and the region most of it is in. */
  topStates: string[];
  topRegion: string | null;
}

/** Which areas count as the home point being "in a risk area": any level on the scale, TSTM included. */
const isHomeRisk = (data: Pick<OutlookData, 'home'>) => data.home !== null;

export interface OutlookCardModel {
  mode: 'national' | 'home';
  /** "Severe storm outlook", "Excessive rainfall outlook". */
  product: string;
  /** "SPC · DAY 1 · WEDNESDAY, NOV 18"; the card sets it in capitals. */
  kicker: string;
  accent: string;
  title: string;
  lead: string;
  /** "Level 3 of 5", "Below level 1", "Predictability too low". */
  levelText: string;
  ladder: LadderStep[];
  /** SPC days 1-2 only. */
  chips: Chip[] | null;
  footLeft: string;
  footRight: string;
  /** "Around Edgemont" in the home mode. */
  windowChip: string | null;
  /** The areas to fill, low level first, in their level's colour. */
  fills: { geometry: GeoJSON.MultiPolygon; color: string }[];
  focus: 'conus' | 'home';
}

const PRODUCTS: Record<OutlookType, string> = { spc: 'Severe storm outlook', wpc: 'Excessive rainfall outlook' };
const HAZARD_NAMES: Record<Hazard, string> = { tornado: 'Tornado', wind: 'Wind', hail: 'Hail' };
/** The lowest contour each hazard is drawn at; under it the card says "under 2%". */
const HAZARD_FLOOR: Record<Hazard, number> = { tornado: 2, wind: 5, hail: 5 };
const ERO_WORDS: Record<string, string> = {
  Marginal: 'Isolated flash flooding possible', Slight: 'Flash flooding possible', Moderate: 'Flash flooding likely', High: 'Widespread flash flooding',
};
const LADDER_LEVELS: Record<OutlookScaleId, number> = { 'spc-cat': 5, 'spc-d48': 0, 'wpc-ero': 4 };

const EASTERN = 'America/New_York';

function easternParts(iso: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: EASTERN, ...options }).format(new Date(iso));
}

/** "Wednesday, Nov 18" for the day the outlook is valid (its start, Eastern time). */
const validDate = (iso: string) => easternParts(iso, { weekday: 'long', month: 'short', day: 'numeric' });

/** "9:51 AM", or "7 AM" on the hour, Eastern time. */
export function easternTime(iso: string): string {
  const text = easternParts(iso, { hour: 'numeric', minute: '2-digit', hour12: true });
  return text.replace(':00 ', ' ').replace(/ /g, ' ');
}

/** "today", "tomorrow", "on Friday". */
function dayWord(data: Pick<OutlookData, 'day' | 'validStart'>): string {
  if (data.day === 1) return 'today';
  if (data.day === 2) return 'tomorrow';
  return `on ${easternParts(data.validStart, { weekday: 'long' })}`;
}

/** "Oklahoma", "Oklahoma and Missouri", "Oklahoma, Kansas and Missouri"; four or more give the region. */
export function placeList(states: string[], region: string | null): string | null {
  if (!states.length) return region;
  if (states.length > 3) return region ?? states.slice(0, 3).join(', ');
  return states.length === 1 ? states[0] : `${states.slice(0, -1).join(', ')} and ${states[states.length - 1]}`;
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

function nationalLead(data: OutlookData, scale: ScaleLevel[]): string {
  const where = placeList(data.topStates, data.topRegion);
  if (data.type === 'wpc') {
    if (data.top === null) return 'Flash flooding is not expected anywhere in the lower 48.';
    return sentence(`${ERO_WORDS[scale[data.top].code]} ${where ? `in ${where}` : dayWord(data)}`);
  }
  if (data.day >= 4 && data.top === null && data.predictabilityTooLow) return 'Too uncertain to outline a severe threat this far out.';
  if (data.summary) return sentence(data.summary);
  if (data.top === null) return `No severe storms are forecast ${dayWord(data)}.`;
  return sentence(`Severe storms are possible ${where ? `over ${where} ` : ''}${dayWord(data)}`);
}

function homeLead(data: OutlookData, scale: ScaleLevel[], home: number, top: number): string {
  const homeLevel = scale[home];
  if (home === top) {
    if (data.scale === 'spc-cat' && home === 0) return `Thunderstorms are possible around ${data.homeName} ${dayWord(data)}; no severe storms are forecast.`;
    return `${data.homeName} is in the highest risk area ${dayWord(data)}.`;
  }
  const area = data.scale === 'spc-d48' ? `${homeLevel.name} severe` : home === 0 && data.scale === 'spc-cat' ? 'general thunderstorm' : homeLevel.name;
  const where = data.topStates.length > 2 ? data.topRegion : placeList(data.topStates, data.topRegion);
  return `${data.homeName} is in the ${area} area. The highest risk, ${scale[top].name}, is over ${where ?? 'the lower 48'}.`;
}

/** The hazard chips; on a national card with no hazard area anywhere they would only say "under", so none. */
function hazardChips(data: OutlookData, home: boolean): Chip[] | null {
  if (!data.hazards) return null;
  if (!home && data.hazards.every(hazard => hazard.max === null && !hazard.intense)) return null;
  return data.hazards.map(hazard => {
    const value = home ? hazard.atHome : hazard.max;
    return {
      name: HAZARD_NAMES[hazard.hazard],
      value: value === null ? `under ${HAZARD_FLOOR[hazard.hazard]}%` : `${value}%`,
      color: value === null ? POSTER_COLORS.quietAccent : SPC_PROB_COLORS[String(value)] ?? POSTER_COLORS.quietAccent,
      hatched: home ? hazard.intenseAtHome : hazard.intense,
    };
  });
}

function levelText(data: OutlookData, scale: ScaleLevel[], named: number | null): string {
  const levels = LADDER_LEVELS[data.scale];
  if (named === null) {
    if (data.predictabilityTooLow) return 'Predictability too low';
    return data.type === 'wpc' ? 'No area outlined' : data.scale === 'spc-d48' ? 'No severe area' : 'No severe risk';
  }
  const rung = scale[named].rung;
  if (!levels) return 'Day 4-8 severe area';
  return rung ? `Level ${rung} of ${levels}` : 'Below level 1';
}

function ladderFor(data: OutlookData, scale: ScaleLevel[], named: number | null): LadderStep[] {
  const lit = named === null ? 0 : scale[named].rung;
  const numbered = LADDER_LEVELS[data.scale] > 0;
  return scale.filter(level => level.rung > 0).map(level => ({
    label: numbered ? `${level.rung} ${level.name}` : level.name,
    color: level.color,
    state: level.rung === lit ? 'on' : level.rung < lit ? 'past' : 'off',
  }));
}

/** No severe area on an SPC day 1-3 means the top is TSTM or nothing. */
const isQuiet = (data: OutlookData, top: number | null) => top === null || (data.scale === 'spc-cat' && top === 0);

export function buildOutlookCard(data: OutlookData): OutlookCardModel {
  const scale = OUTLOOK_SCALES[data.scale];
  const home = isHomeRisk(data) && data.top !== null;
  const top = data.top;
  const named = home ? data.home : (isQuiet(data, top) ? null : top);
  const accent = named === null ? POSTER_COLORS.quietAccent : scale[named].color;
  const quietTitle = data.type === 'wpc' ? 'No rainfall risk' : 'No severe area';
  const title = named === null ? quietTitle : scale[named].title;
  const topName = isQuiet(data, top) ? null : scale[top!].title;
  const footRegion = data.topRegion ?? data.topStates[0] ?? null;

  let footLeft: string;
  if (home) footLeft = topName ? `Highest: ${topName}${footRegion ? `, ${footRegion}` : ''}` : 'Highest: no severe area';
  else if (data.type === 'wpc') footLeft = `${data.homeName}: below marginal`;
  else if (data.scale === 'spc-d48') footLeft = top === null ? `${data.homeName}: nothing outlined` : `${data.homeName}: outside the area`;
  else footLeft = `${data.homeName}: no severe storms`;

  return {
    mode: home ? 'home' : 'national',
    product: PRODUCTS[data.type],
    kicker: `${data.type.toUpperCase()} · Day ${data.day} · ${validDate(data.validStart)}`,
    accent,
    title,
    lead: home ? homeLead(data, scale, data.home!, top!) : nationalLead(data, scale),
    levelText: levelText(data, scale, named),
    ladder: ladderFor(data, scale, named),
    chips: hazardChips(data, home),
    footLeft,
    footRight: data.issued ? `Issued ${easternTime(data.issued)} ET` : (data.type === 'wpc' ? 'wpc.ncep.noaa.gov' : 'spc.noaa.gov'),
    windowChip: home ? `Around ${data.homeName}` : null,
    fills: data.areas.map(area => ({ geometry: area.geometry, color: scale[area.level].color })),
    focus: home ? 'home' : 'conus',
  };
}
