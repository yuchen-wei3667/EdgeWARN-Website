import type { CurrentConditions, DailyRow } from '../types';
import { FORECAST_FIELDS, VARIABLES, VARIABLE_FIELDS, type DayDetails, type ForecastDetails, type ForecastField, type ForecastInterval, type ForecastVariable } from './types';
import { localDateKey, localTime, zonedDayBounds } from './time';
import { convertNarrative, formatValue, type DisplayUnits } from './units';
import { median } from '../../../utils/helpers/math';

export function selectDay(details: ForecastDetails | undefined, date: string, timeZone: string, now: number, supplementalUv: ForecastInterval[] = [], supplementalCloudCover: ForecastInterval[] = []): DayDetails {
  const { start, end } = zonedDayBounds(date, timeZone);
  const isToday = localDateKey(now, timeZone) === date;
  const remainingStart = isToday ? Math.min(end, Math.max(start, now)) : start;
  const series = Object.fromEntries(FORECAST_FIELDS.map(field => [field, (details?.series[field] ?? []).filter(i => i.end > remainingStart && i.start < end)])) as DayDetails['series'];
  for (const [field, intervals] of [['uvIndex', supplementalUv], ['cloudCover', supplementalCloudCover]] as const) {
    const supplemental = intervals.filter(interval => interval.end > remainingStart && interval.start < end).flatMap(interval => {
      let uncovered = [interval];
      for (const preferred of series[field]) uncovered = uncovered.flatMap(part => preferred.end <= part.start || preferred.start >= part.end ? [part] : [part.start < preferred.start ? { ...part, end: preferred.start } : null, part.end > preferred.end ? { ...part, start: preferred.end } : null].filter((value): value is ForecastInterval => value !== null));
      return uncovered;
    });
    series[field] = [...series[field], ...supplemental].sort((a, b) => a.start - b.start);
  }
  return { date, timeZone, start, end, remainingStart, isToday, series, points: (details?.points ?? []).filter(p => Date.parse(p.intervalEnd) > remainingStart && Date.parse(p.timestamp) < end), solar: details?.solar?.[date] ?? null };
}

export function availableVariables(day: DayDetails): ForecastVariable[] {
  return VARIABLES.filter(variable => VARIABLE_FIELDS[variable].some(field => day.series[field].length > 0));
}
export function resolveVariable(day: DayDetails, preferred: ForecastVariable): ForecastVariable | null {
  const available = availableVariables(day);
  return available.includes(preferred) ? preferred : available[0] ?? null;
}
export function covers(intervals: Array<{ start: number; end: number }>, start: number, end: number): boolean {
  let cursor = start;
  for (const interval of intervals) {
    if (interval.end <= cursor) continue;
    if (interval.start > cursor) return false;
    cursor = Math.max(cursor, interval.end);
    if (cursor >= end) return true;
  }
  return false;
}
export function extrema(day: DayDetails, field: ForecastField): { min: number; max: number } | null {
  const values = day.series[field].map(i => i.value);
  return values.length ? { min: Math.min(...values), max: Math.max(...values) } : null;
}
export function accumulation(day: DayDetails, field: 'precipitationAmount' | 'snowfallAmount') {
  const native = day.series[field];
  const contained = native.filter(i => i.start >= day.remainingStart && i.end <= day.end);
  return { total: contained.length ? contained.reduce((total, i) => total + i.value, 0) : null, complete: native.length > 0 && native.every(i => i.start >= day.remainingStart && i.end <= day.end) && covers(native, day.remainingStart, day.end) };
}
export function contiguousWindows(intervals: ForecastInterval[], start: number, end: number): Array<{ start: number; end: number }> {
  const result: Array<{ start: number; end: number }> = [];
  for (const interval of [...intervals].sort((a, b) => a.start - b.start)) {
    const clipped = { start: Math.max(start, interval.start), end: Math.min(end, interval.end) };
    if (clipped.end <= clipped.start) continue;
    const last = result.at(-1);
    if (last && last.end >= clipped.start) last.end = Math.max(last.end, clipped.end);
    else result.push(clipped);
  }
  return result;
}
export const PRECIPITATION_CHANCE_THRESHOLD = 30;
export function precipitationWindows(day: DayDetails) {
  return contiguousWindows([...day.series.precipitationProbability.filter(i => i.value >= PRECIPITATION_CHANCE_THRESHOLD), ...day.series.precipitationAmount.filter(i => i.value > 0)], day.remainingStart, day.end);
}
function windowLabel(window: { start: number; end: number }, timeZone: string): string {
  return `${localTime(window.start, timeZone)}–${localTime(window.end, timeZone)}`;
}
export function precipitationName(day: DayDetails): 'rain' | 'showers' | 'precipitation' {
  const wet = day.points.filter(p => p.precipitationType || /precipitation|shower/i.test(p.condition ?? ''));
  if (!wet.length || wet.some(p => /snow|sleet|freezing|ice|mix/i.test(p.condition ?? ''))) return 'precipitation';
  if (!wet.every(p => /rain|drizzle|shower/i.test(p.condition ?? ''))) return 'precipitation';
  return wet.some(p => /shower/i.test(p.condition ?? '')) ? 'showers' : 'rain';
}
export function daypartLabel(windows: Array<{ start: number; end: number }>, timeZone: string): string {
  const names = ['overnight', 'morning', 'afternoon', 'evening'];
  const found = new Set<string>();
  for (const window of windows) for (let time = window.start; time < window.end; time += 3_600_000) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(time)));
    found.add(hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'afternoon' : hour >= 18 ? 'evening' : 'overnight');
  }
  const parts = names.filter(name => found.has(name));
  return parts.length < 3 ? parts.join(' and ') : parts.slice(0, -1).join(', ') + ', and ' + parts.at(-1);
}
export function precipitationTiming(day: DayDetails, windows = precipitationWindows(day)): string {
  // A positive multi-hour accumulation does not establish that rain is possible in every hour.
  const chanceWindows = contiguousWindows(day.series.precipitationProbability.filter(interval => interval.source === 'NWS hourly' && interval.value >= PRECIPITATION_CHANCE_THRESHOLD), day.remainingStart, day.end);
  if (covers(chanceWindows, day.start, day.end)) return 'all day';
  if (day.isToday && covers(chanceWindows, day.remainingStart, day.end)) return 'for the rest of the day';
  const parts = daypartLabel(windows, day.timeZone);
  if (parts.includes('morning') && parts.includes('afternoon') && parts.includes('evening') && parts.includes('overnight')) return chanceWindows.length ? 'at times throughout the day' : 'at some point during the day';
  return `during the ${parts}`;
}
export function uvCategory(value: number): string {
  return value < 3 ? 'Low' : value < 6 ? 'Moderate' : value < 8 ? 'High' : value < 11 ? 'Very high' : 'Extreme';
}
export function coverageLabel(day: DayDetails, fields: ForecastField[]): string {
  const intervals = fields.flatMap(field => day.series[field]);
  if (!intervals.length) return 'Detailed forecast data is currently unavailable.';
  const full = fields.filter(field => day.series[field].length).every(field => covers(day.series[field], day.remainingStart, day.end));
  const range = windowLabel({ start: Math.max(day.remainingStart, Math.min(...intervals.map(i => i.start))), end: Math.min(day.end, Math.max(...intervals.map(i => i.end))) }, day.timeZone);
  return `${day.isToday ? 'Remaining forecast' : 'Forecast coverage'} · ${range}${full ? '' : ' · Partial coverage; gaps are unavailable'}`;
}
export function chartSummary(day: DayDetails, variable: ForecastVariable, units: DisplayUnits): string {
  const range = (field: ForecastField) => {
    const stats = extrema(day, field);
    return stats ? `${formatValue(stats.min, field, units)}–${formatValue(stats.max, field, units)}` : null;
  };
  if (variable === 'temperature') {
    const temperature = range('temperature');
    return temperature ? `${!day.isToday && covers(day.series.temperature, day.start, day.end) ? 'Low to high' : 'Forecast temperature range'}: ${temperature}.` : `Feels-like range: ${range('apparentTemperature')}.`;
  }
  if (variable === 'wind') return [extrema(day, 'windSpeed') && `Maximum sustained: ${formatValue(extrema(day, 'windSpeed')!.max, 'windSpeed', units)}`, extrema(day, 'windGust') && `Maximum gust: ${formatValue(extrema(day, 'windGust')!.max, 'windGust', units)}`].filter(Boolean).join(' · ');
  if (variable === 'cloudCover') return `Cloud cover range: ${range('cloudCover')}.`;
  if (variable === 'humidity') return `Humidity range: ${range('relativeHumidity')}.`;
  if (variable === 'uv') { const max = extrema(day, 'uvIndex')!.max; return `Maximum UV: ${Math.round(max)} (${uvCategory(max)}).`; }
  const pop = extrema(day, 'precipitationProbability');
  const amount = accumulation(day, 'precipitationAmount');
  const rain = precipitationName(day) !== 'precipitation';
  return [pop && `Maximum ${rain ? 'rain' : 'precipitation'} chance: ${Math.round(pop.max)}%`, amount.total != null ? `${amount.complete ? 'Expected total' : 'Expected in available periods'}: ${formatValue(amount.total, 'precipitationAmount', units)}${rain ? '' : ' liquid equivalent'}` : day.series.precipitationAmount.length ? 'Daily total unavailable; some forecast periods cross the day boundary' : null].filter(Boolean).join(' · ');
}
function rainAmountBin(millimeters: number, units: DisplayUnits): string {
  const boundaries = [0.1, 0.25, 0.5, 1, 2, 3, 5, 8, 12];
  const words: Record<number, string> = { 0.1: 'one tenth', 0.25: 'one quarter', 0.5: 'one half', 1: 'one', 2: 'two', 3: 'three', 5: 'five', 8: 'eight', 12: 'twelve' };
  const label = (inches: number) => units.tempUnit === 'F' ? words[inches] : String(Number((inches * 25.4).toFixed(2)));
  const unit = (upper: number) => units.tempUnit !== 'F' ? 'mm' : upper < 1 ? 'of an inch' : upper === 1 ? 'inch' : 'inches';
  // Compare in the source unit to avoid roundoff at exact inch boundaries.
  if (millimeters < boundaries[0] * 25.4) return `less than ${label(boundaries[0])} ${unit(boundaries[0])}`;
  for (let i = 1; i < boundaries.length; i++) {
    if (millimeters < boundaries[i] * 25.4 || (i === boundaries.length - 1 && millimeters === boundaries[i] * 25.4)) {
      return `${label(boundaries[i - 1])} to ${label(boundaries[i])} ${unit(boundaries[i])}`;
    }
  }
  return `over ${label(12)} ${unit(12)}`;
}

export function summary(day: DayDetails, daily: DailyRow, units: DisplayUnits, current?: CurrentConditions): string {
  const simplifyRain = (text: string) => text.replace(/\b(rain)\s+likely\b/gi, '$1');
  const kind = precipitationName(day);
  const amount = accumulation(day, 'precipitationAmount');
  const rainingNow = day.isToday && !!current && (current.precipRateInHr != null
    ? current.precipRateInHr > 0
    : /rain|drizzle|showers/i.test(current.shortForecast) && !/chance|possible|slight/i.test(current.shortForecast));
  const bin = amount.total != null ? rainAmountBin(amount.total, units) : null;
  const totalText = bin == null ? '' : rainingNow
    ? `Additional precipitation amounts ${bin.startsWith('less than ') || bin.startsWith('over ') ? bin : `between ${bin.replace(' to ', ' and ')}`}.`
    : `${bin.charAt(0).toUpperCase()}${bin.slice(1)} of rain expected.`;
  if (!day.points.length) return [`${simplifyRain(convertNarrative(daily.detailedForecast || daily.shortForecast, units))} Detailed timing is limited for this date.`, totalText].filter(Boolean).join(' ');
  const daytime = day.points.filter(point => point.isDaytime === true);
  const conditions = [...new Set((daytime.length ? daytime : day.points).map(p => p.condition?.trim()).filter((value): value is string => Boolean(value)).map(simplifyRain))];
  const temperature = extrema(day, 'temperature');
  const windows = precipitationWindows(day);
  const first = conditions[0];
  const last = conditions.at(-1);
  const conditionText = first ? first.toLowerCase() === last?.toLowerCase() || conditions.length < 2 ? `${first.charAt(0).toUpperCase()}${first.slice(1).toLowerCase()}.` : `${first.charAt(0).toUpperCase()}${first.slice(1).toLowerCase()} early, becoming ${last!.toLowerCase()} later.` : convertNarrative(daily.shortForecast, units);
  const tempText = temperature ? `Temperatures will reach ${formatValue(temperature.max, 'temperature', units).replace(' °', '°')}${temperature.max - temperature.min >= 10 * 5 / 9 ? `, after a low near ${formatValue(temperature.min, 'temperature', units).replace(' °', '°')}` : ''}.` : '';
  const wetText = windows.length ? `${kind === 'showers' ? 'Showers' : kind === 'rain' ? 'Rain' : 'Precipitation'} ${kind === 'showers' ? 'are' : 'is'} possible ${precipitationTiming(day, windows)}.` : '';
  return [simplifyRain(conditionText), tempText, wetText, totalText].filter(Boolean).join(' ');
}
export function additionalDetails(day: DayDetails, units: DisplayUnits): Array<{ label: string; value: string }> {
  const daylight = day.points.filter(p => p.isDaytime === true || (p.isDaytime == null && day.solar?.sunrise && day.solar.sunset && Date.parse(p.timestamp) >= Date.parse(day.solar.sunrise) && Date.parse(p.intervalEnd) <= Date.parse(day.solar.sunset)));
  const points = daylight.length ? daylight : day.points;
  const humidity = median(points.flatMap(p => p.relativeHumidity == null ? [] : [p.relativeHumidity]));
  const wind = median(points.flatMap(p => p.windSpeed == null ? [] : [p.windSpeed]));
  let x = 0, y = 0, weight = 0;
  for (const point of points) if (point.windSpeed != null && point.windSpeed > 0 && point.windDirection != null) {
    const duration = Math.max(0, Math.min(day.end, Date.parse(point.intervalEnd)) - Math.max(day.remainingStart, Date.parse(point.timestamp)));
    const w = point.windSpeed * duration;
    x += Math.sin(point.windDirection * Math.PI / 180) * w;
    y += Math.cos(point.windDirection * Math.PI / 180) * w;
    weight += w;
  }
  const bearing = weight && Math.hypot(x, y) / weight >= 0.2 ? ((Math.atan2(x, y) * 180 / Math.PI) + 360) % 360 : null;
  const compass = bearing == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(bearing / 45) % 8];
  const result = [];
  if (wind != null) result.push({ label: daylight.length ? 'Typical daytime wind' : 'Typical wind', value: `${wind >= 0.44704 ? compass : ''} ${formatValue(wind, 'windSpeed', units)}`.trim() });
  if (humidity != null) result.push({ label: daylight.length ? 'Daytime humidity' : 'Humidity', value: formatValue(humidity, 'relativeHumidity', units) });
  const uv = extrema(day, 'uvIndex');
  if (uv) result.push({ label: day.series.uvIndex.some(interval => interval.source === 'Open-Meteo') ? 'UV index · Open-Meteo' : 'UV index', value: `${Math.round(uv.max)} · ${uvCategory(uv.max)} peak` });
  if (day.solar?.sunrise && Number.isFinite(Date.parse(day.solar.sunrise))) result.push({ label: 'Sunrise', value: localTime(day.solar.sunrise, day.timeZone) });
  if (day.solar?.sunset && Number.isFinite(Date.parse(day.solar.sunset))) result.push({ label: 'Sunset', value: localTime(day.solar.sunset, day.timeZone) });
  return result;
}
