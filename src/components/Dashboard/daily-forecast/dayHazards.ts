import type { DailyRow } from '@/components/Forecast/types';
import { contiguousWindows, extrema, PRECIPITATION_CHANCE_THRESHOLD, precipitationName, precipitationWindows } from '@/components/Forecast/daily-details/derive';
import { ADVICE_THRESHOLDS } from '@/components/Forecast/daily-details/recommendations';
import type { DayDetails, DailyForecastPoint, ForecastField, ForecastInterval } from '@/components/Forecast/daily-details/types';
import { formatValue, type DisplayUnits } from '@/components/Forecast/daily-details/units';
import { THRESHOLDS } from '../heat-cold/heatCold';
import type { OutlookHit, OutlookKind } from '../types';
import { parseWindLabel } from '../utils/wind-arrow';
import { hourLabel } from '../utils/timeLabels';

export type HazardKind = 'storm' | 'winter' | 'heat' | 'cold' | 'wind' | 'rain';
interface HazardWindow { start: number; end: number }
export interface DerivedHazard { kind: HazardKind; chip: string; headline: string; detail: string; window?: HazardWindow }
export interface OfficialHazard { kind: OutlookKind; day: number; chip: string; headline: string; detail: string; source: string; priority: number }
export interface DayHazards { official: OfficialHazard | null; derived: DerivedHazard[]; top: 'official' | HazardKind | null }

/** Storm > winter > heat > cold > wind > rain. */
const HAZARD_ORDER: HazardKind[] = ['storm', 'winter', 'heat', 'cold', 'wind', 'rain'];

const MPH_PER_MPS = 1 / 0.44704;
const WINTER_ICE = /freezing|sleet|ice pellets/i;
const WINTER_SNOW = /snow/i;
const STORM = /thunder/i;
const OUTLOOK_KIND_ORDER: OutlookKind[] = ['spc', 'wpc-ero', 'wpc-winter'];

const celsiusToFahrenheit = (value: number) => value * 9 / 5 + 32;
const asIntervals = (points: DailyForecastPoint[]): ForecastInterval[] => points.map(point => ({ start: Date.parse(point.timestamp), end: Date.parse(point.intervalEnd), value: 1, source: 'NWS hourly' }));
const spanOf = (windows: HazardWindow[]): HazardWindow | undefined => windows.length ? { start: windows[0].start, end: windows.at(-1)!.end } : undefined;

/** "4–9 PM", "until 3 PM", "from 4 PM" or "all day". */
function windowPhrase(window: HazardWindow, day: DayDetails): string {
  const fromStart = window.start <= day.remainingStart;
  const toEnd = window.end >= day.end;
  if (fromStart && toEnd) return 'all day';
  if (fromStart) return `until ${hourLabel(window.end, day.timeZone)}`;
  if (toEnd) return `from ${hourLabel(window.start, day.timeZone)}`;
  const first = hourLabel(window.start, day.timeZone);
  const last = hourLabel(window.end, day.timeZone);
  return first.slice(-2) === last.slice(-2) ? `${first.slice(0, -3)}–${last}` : `${first}–${last}`;
}

const withWindow = (headline: string, window: HazardWindow | undefined, day: DayDetails) => window ? `${headline}, ${windowPhrase(window, day)}` : headline;
const feelsLikeText = (value: number, units: DisplayUnits) => `Feels like ${formatValue(value, 'apparentTemperature', units).replace(' °', '°')}`;

function windowsWhere(day: DayDetails, field: ForecastField, test: (value: number) => boolean): HazardWindow[] {
  return contiguousWindows(day.series[field].filter(interval => test(interval.value)), day.remainingStart, day.end);
}

function detailedHazards(day: DayDetails, units: DisplayUnits): DerivedHazard[] {
  const found: DerivedHazard[] = [];

  const stormPoints = day.points.filter(point => STORM.test(point.condition ?? ''));
  if (stormPoints.length) {
    const window = spanOf(contiguousWindows(asIntervals(stormPoints), day.remainingStart, day.end));
    const gust = extrema(day, 'windGust')?.max;
    found.push({
      kind: 'storm', chip: 'Storms', window,
      headline: withWindow('Storms in the forecast', window, day),
      detail: gust != null && gust >= ADVICE_THRESHOLDS.gust ? `Gusts to ${formatValue(gust, 'windGust', units)} and heavy rain are possible.` : 'Lightning and heavy rain are possible. Plan to be indoors during this window.',
    });
  }

  const icePoints = day.points.filter(point => WINTER_ICE.test(point.condition ?? ''));
  const snowPoints = day.points.filter(point => WINTER_SNOW.test(point.condition ?? '') && (point.precipitationProbability ?? 0) >= PRECIPITATION_CHANCE_THRESHOLD);
  if (icePoints.length || snowPoints.length) {
    const ice = icePoints.length > 0;
    const window = spanOf(contiguousWindows(asIntervals(ice ? icePoints : snowPoints), day.remainingStart, day.end));
    found.push({
      kind: 'winter', chip: ice ? 'Ice' : 'Snow', window,
      headline: withWindow(ice ? 'Freezing rain or sleet in the forecast' : 'Snow in the forecast', window, day),
      detail: ice ? 'Roads and walkways may be slick. Allow extra travel time.' : 'Snow can slow travel and reduce visibility.',
    });
  }

  const feels = extrema(day, 'apparentTemperature') ?? extrema(day, 'temperature');
  const feelsField: ForecastField = day.series.apparentTemperature.length ? 'apparentTemperature' : 'temperature';
  if (feels && celsiusToFahrenheit(feels.max) >= THRESHOLDS.heat.Moderate) {
    const window = spanOf(windowsWhere(day, feelsField, value => celsiusToFahrenheit(value) >= THRESHOLDS.heat.Moderate));
    found.push({ kind: 'heat', chip: 'Heat', window, headline: withWindow(feelsLikeText(feels.max, units), window, day), detail: 'Take water and shade breaks during the hottest hours.' });
  }
  if (feels && celsiusToFahrenheit(feels.min) <= THRESHOLDS.cold.Moderate) {
    const window = spanOf(windowsWhere(day, feelsField, value => celsiusToFahrenheit(value) <= THRESHOLDS.cold.Moderate));
    found.push({ kind: 'cold', chip: 'Cold', window, headline: withWindow(feelsLikeText(feels.min, units), window, day), detail: 'Dress in warm layers, especially during the coldest hours.' });
  }

  const gust = extrema(day, 'windGust')?.max ?? -1;
  const sustained = extrema(day, 'windSpeed')?.max ?? -1;
  if (gust >= ADVICE_THRESHOLDS.gust || sustained >= ADVICE_THRESHOLDS.sustained) {
    const gustReached = gust >= ADVICE_THRESHOLDS.gust;
    const window = spanOf(gustReached ? windowsWhere(day, 'windGust', value => value >= ADVICE_THRESHOLDS.gust) : windowsWhere(day, 'windSpeed', value => value >= ADVICE_THRESHOLDS.sustained));
    found.push({
      kind: 'wind', chip: 'Gusty', window,
      headline: withWindow(gustReached ? `Gusts to ${formatValue(gust, 'windGust', units)}` : `Winds to ${formatValue(sustained, 'windSpeed', units)}`, window, day),
      detail: 'Secure loose outdoor items and take care in exposed areas.',
    });
  }

  const wet = precipitationWindows(day);
  if (wet.length) {
    const kind = precipitationName(day);
    const noun = kind === 'showers' ? 'Showers' : kind === 'rain' ? 'Rain' : 'Precipitation';
    const chance = extrema(day, 'precipitationProbability')?.max;
    const window = spanOf(wet);
    found.push({
      kind: 'rain', chip: kind === 'showers' ? 'Showers' : 'Rain', window,
      headline: withWindow(`${noun} in the forecast`, window, day),
      detail: chance != null ? `The chance peaks at ${Math.round(chance)}%.` : 'Bring rain protection for outdoor plans.',
    });
  }
  return found;
}

/** Days without hourly detail rely on the daily row alone and carry no timing window. */
function rowHazards(row: DailyRow): DerivedHazard[] {
  const found: DerivedHazard[] = [];
  const mph = parseWindLabel(row.wind).speedMph;
  if (row.category === 'thunder') found.push({ kind: 'storm', chip: 'Storms', headline: 'Storms in the forecast', detail: 'Lightning and heavy rain are possible. Check back for timing.' });
  if (row.category === 'sleet' || row.category === 'freezing-rain') found.push({ kind: 'winter', chip: 'Ice', headline: 'Freezing rain or sleet in the forecast', detail: 'Roads and walkways may be slick. Check back for timing.' });
  else if (row.category === 'snow') found.push({ kind: 'winter', chip: 'Snow', headline: 'Snow in the forecast', detail: 'Snow can slow travel. Check back for timing.' });
  if (mph != null && mph >= ADVICE_THRESHOLDS.sustained * MPH_PER_MPS) found.push({ kind: 'wind', chip: 'Gusty', headline: 'Windy conditions in the forecast', detail: 'Secure loose outdoor items and take care in exposed areas.' });
  if (row.precipitation != null && row.precipitation >= PRECIPITATION_CHANCE_THRESHOLD && !found.some(hazard => hazard.kind === 'storm' || hazard.kind === 'winter')) {
    found.push({ kind: 'rain', chip: 'Rain', headline: 'Rain in the forecast', detail: `The chance is ${Math.round(row.precipitation)}%. Check back for timing.` });
  }
  return found;
}

export function deriveDayHazards(day: DayDetails | null, row: DailyRow, units: DisplayUnits): DerivedHazard[] {
  const found = day && day.points.length > 0 ? detailedHazards(day, units) : rowHazards(row);
  return found.sort((a, b) => HAZARD_ORDER.indexOf(a.kind) - HAZARD_ORDER.indexOf(b.kind));
}

const SPC_LEVEL: Record<string, { word: string; level: number | null }> = {
  TSTM: { word: 'general thunderstorms', level: null }, MRGL: { word: 'marginal', level: 1 }, SLGT: { word: 'slight', level: 2 },
  ENH: { word: 'enhanced', level: 3 }, MDT: { word: 'moderate', level: 4 }, HIGH: { word: 'high', level: 5 },
};
const ERO_LEVEL: Record<string, number> = { Marginal: 1, Slight: 2, Moderate: 3, High: 4 };
const WSSI_LEVEL: Record<string, number | null> = { 'WINTER WEATHER AREA': null, MINOR: 1, MODERATE: 2, MAJOR: 3, EXTREME: 4 };
const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Turn one interpreted outlook hit into the chip, panel text and source line a day needs. */
export function officialFromHit(hit: OutlookHit): OfficialHazard {
  const level = hit.level ?? '';
  const word = level.toLowerCase();
  const day = hit.day ?? 1;
  if (hit.kind === 'spc') {
    const entry = SPC_LEVEL[level];
    return {
      kind: hit.kind, day, priority: hit.priority, detail: hit.summary,
      chip: entry?.level == null ? 'SPC thunderstorms' : `SPC ${entry.word} risk`,
      headline: entry?.level == null ? 'General thunderstorms' : `${sentence(entry.word)} risk of severe storms`,
      source: `SPC Day ${day} Convective Outlook${entry?.level == null ? '' : `, level ${entry.level} of 5`}`,
    };
  }
  if (hit.kind === 'wpc-ero') {
    return {
      kind: hit.kind, day, priority: hit.priority, detail: hit.summary, chip: 'Excessive rain',
      headline: `${sentence(word)} risk of excessive rainfall`,
      source: `WPC Day ${day} Excessive Rainfall Outlook, level ${ERO_LEVEL[level] ?? 0} of 4`,
    };
  }
  const impact = WSSI_LEVEL[level];
  return {
    kind: hit.kind, day, priority: hit.priority, detail: hit.summary,
    chip: impact == null ? 'WSSI winter weather' : `WSSI ${word}`,
    headline: impact == null ? 'Winter weather area' : `${sentence(word)} winter-weather impacts`,
    source: `WPC Day ${day} Winter Storm Severity Index${impact == null ? '' : `, level ${impact} of 4`}`,
  };
}

/** The strongest outlook for a day. Ties go to SPC, then rainfall, then winter. */
function topOfficial(hits: OutlookHit[]): OfficialHazard | null {
  const ranked = [...hits].sort((a, b) => b.priority - a.priority || OUTLOOK_KIND_ORDER.indexOf(a.kind) - OUTLOOK_KIND_ORDER.indexOf(b.kind));
  return ranked[0] ? officialFromHit(ranked[0]) : null;
}

/** Official outlooks always rank above forecast-based hazards. */
export function dayHazards(row: DailyRow, details: DayDetails | null, official: OutlookHit[], units: DisplayUnits): DayHazards {
  const derived = deriveDayHazards(details, row, units);
  const top = topOfficial(official);
  return { official: top, derived, top: top ? 'official' : derived[0]?.kind ?? null };
}
