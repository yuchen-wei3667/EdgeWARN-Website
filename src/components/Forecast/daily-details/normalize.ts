import type { NWSForecastPeriod, NWSGridResponse } from '../types';
import { steadmanApparentTemperature } from '@edgewarn/web-utils/met';
import { FORECAST_FIELDS, type DailyForecastPoint, type ForecastDetails, type ForecastField, type ForecastInterval } from './types';
import { parseValidity } from './time';
import { wrap360 } from '@/utils/helpers/geo';

const GRID_FIELDS: Record<ForecastField, string> = { temperature: 'temperature', apparentTemperature: 'apparentTemperature', precipitationProbability: 'probabilityOfPrecipitation', precipitationAmount: 'quantitativePrecipitation', snowfallAmount: 'snowfallAmount', windSpeed: 'windSpeed', windGust: 'windGust', windDirection: 'windDirection', relativeHumidity: 'relativeHumidity', uvIndex: 'uvIndex', dewPoint: 'dewpoint', cloudCover: 'skyCover' };
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function canonicalValue(value: unknown, unit: string | undefined, field: ForecastField): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const u = unit?.replace(/^.*[:/]/, '');
  let result: number;
  if (['temperature', 'apparentTemperature', 'dewPoint'].includes(field)) {
    if (u === 'degC' || u === 'C') result = value;
    else if (u === 'degF' || u === 'F') result = (value - 32) * 5 / 9;
    else if (u === 'K') result = value - 273.15;
    else return null;
  } else if (field === 'windSpeed' || field === 'windGust') {
    if (u === 'km_h-1') result = value / 3.6;
    else if (u === 'm_s-1') result = value;
    else if (u === 'mi_h-1') result = value * 0.44704;
    else if (u === 'kn') result = value * 0.5144444444;
    else return null;
    if (result < 0) return null;
  } else if (field === 'precipitationAmount' || field === 'snowfallAmount') {
    if (u === 'mm') result = value;
    else if (u === 'cm') result = value * 10;
    else if (u === 'in') result = value * 25.4;
    else return null;
    if (result < 0) return null;
  } else if (field === 'windDirection') {
    if (u !== 'degree_(angle)' && u !== 'degree') return null;
    result = wrap360(value);
  } else if (field === 'uvIndex') {
    if (u !== 'dimensionless' || value < 0) return null;
    result = value;
  } else {
    if (u !== 'percent' || value < 0 || value > 100) return null;
    result = value;
  }
  return result;
}

function cleanIntervals(intervals: ForecastInterval[], diagnostics: Set<string>, field: ForecastField): ForecastInterval[] {
  const result: ForecastInterval[] = [];
  for (const interval of intervals.sort((a, b) => a.start - b.start || a.end - b.end)) {
    const previous = result.at(-1);
    if (previous && previous.start === interval.start && previous.end === interval.end) continue;
    if (previous && previous.end > interval.start) { diagnostics.add(`Overlapping ${field} intervals were omitted.`); continue; }
    result.push(interval);
  }
  return result;
}

function derivedApparentTemperature(series: ForecastDetails['series']): ForecastInterval[] {
  const temperature = series.temperature;
  const humidity = series.relativeHumidity;
  const wind = series.windSpeed;
  const boundaries = [...new Set([temperature, humidity, wind].flatMap(intervals => intervals.flatMap(interval => [interval.start, interval.end])))].sort((a, b) => a - b);
  const result: ForecastInterval[] = [];
  for (let index = 0; index < boundaries.length - 1; index++) {
    const start = boundaries[index], end = boundaries[index + 1];
    const air = temperature.find(interval => interval.start <= start && interval.end >= end);
    const moisture = humidity.find(interval => interval.start <= start && interval.end >= end);
    const breeze = wind.find(interval => interval.start <= start && interval.end >= end);
    if (!air || !moisture || !breeze) continue;
    const apparentF = steadmanApparentTemperature(air.value * 9 / 5 + 32, moisture.value, breeze.value / 0.44704);
    if (apparentF == null || !Number.isFinite(apparentF)) continue;
    result.push({ start, end, value: (apparentF - 32) * 5 / 9, source: 'Steadman calculation' });
  }
  return result;
}

export function normalizeForecastDetails(periods: NWSForecastPeriod[], grid: NWSGridResponse | null, location: { lat: number; lon: number }, timeZone: string, updatedAt: string | null): ForecastDetails {
  const diagnostics = new Set<string>();
  const series = Object.fromEntries(FORECAST_FIELDS.map(field => [field, []])) as unknown as ForecastDetails['series'];
  for (const field of FORECAST_FIELDS) {
    if (field === 'apparentTemperature') continue;
    const raw = grid?.properties[GRID_FIELDS[field]];
    const values: ForecastInterval[] = [];
    for (const entry of raw?.values ?? []) {
      const interval = parseValidity(entry.validTime);
      const value = canonicalValue(entry.value, raw?.uom, field);
      if (interval && value != null) values.push({ ...interval, value, source: 'NWS grid' });
      else if (entry.value != null) diagnostics.add(`Unsupported or invalid ${field} grid data (${raw?.uom ?? 'missing unit'}).`);
    }
    series[field] = cleanIntervals(values, diagnostics, field);
  }
  const sorted = [...periods].filter(p => Number.isFinite(Date.parse(p.startTime)) && Date.parse(p.endTime) > Date.parse(p.startTime)).sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const seen = new Set<number>();
  const hourly = Object.fromEntries(FORECAST_FIELDS.map(field => [field, []])) as unknown as ForecastDetails['series'];
  const points: DailyForecastPoint[] = [];
  for (const period of sorted) {
    const start = Date.parse(period.startTime), end = Date.parse(period.endTime);
    if (seen.has(start)) continue;
    seen.add(start);
    const point = { timestamp: new Date(start).toISOString(), intervalEnd: new Date(end).toISOString(), condition: period.shortForecast || null, isDaytime: typeof period.isDaytime === 'boolean' ? period.isDaytime : null, precipitationType: /freezing|snow|sleet|rain|drizzle/i.exec(period.shortForecast)?.[0]?.toLowerCase() ?? null } as DailyForecastPoint;
    const speed = period.windSpeed.match(/^(\d+(?:\.\d+)?)\s*(mph|km\/h|knots)\s*$/i);
    const direction = COMPASS.indexOf(period.windDirection.toUpperCase());
    const values: Partial<Record<ForecastField, number | null>> = {
      temperature: canonicalValue(period.temperature, period.temperatureUnit, 'temperature'),
      precipitationProbability: canonicalValue(period.probabilityOfPrecipitation?.value, period.probabilityOfPrecipitation?.unitCode, 'precipitationProbability'),
      relativeHumidity: canonicalValue(period.relativeHumidity?.value, period.relativeHumidity?.unitCode, 'relativeHumidity'),
      dewPoint: canonicalValue(period.dewpoint?.value, period.dewpoint?.unitCode, 'dewPoint'),
      windSpeed: speed ? canonicalValue(Number(speed[1]), speed[2].toLowerCase() === 'mph' ? 'mi_h-1' : speed[2].toLowerCase() === 'knots' ? 'kn' : 'km_h-1', 'windSpeed') : /^calm$/i.test(period.windSpeed) ? 0 : null,
      windDirection: direction >= 0 ? direction * 22.5 : null,
    };
    for (const field of FORECAST_FIELDS) {
      const value = values[field] ?? null;
      if (value != null) hourly[field].push({ start, end, value, source: 'NWS hourly' });
      // Amount totals stay exclusively in native intervals; never repeat them per hour.
      point[field] = field === 'precipitationAmount' || field === 'snowfallAmount' ? null : value ?? series[field].find(i => i.start <= start && i.end >= end)?.value ?? null;
    }
    points.push(point);
  }
  for (const field of FORECAST_FIELDS) {
    const primary = cleanIntervals(hourly[field], diagnostics, field);
    if (!primary.length) continue;
    // Hourly values win where supplied. Split fallback validity, never its accumulation totals.
    const fallback = series[field].flatMap(interval => {
      let parts = [interval];
      for (const preferred of primary) parts = parts.flatMap(part => preferred.end <= part.start || preferred.start >= part.end ? [part] : [part.start < preferred.start ? { ...part, end: preferred.start } : null, part.end > preferred.end ? { ...part, start: preferred.end } : null].filter((p): p is ForecastInterval => p !== null));
      return parts;
    });
    series[field] = [...primary, ...fallback].sort((a, b) => a.start - b.start);
  }
  series.apparentTemperature = derivedApparentTemperature(series);
  for (const point of points) {
    const start = Date.parse(point.timestamp), end = Date.parse(point.intervalEnd);
    point.apparentTemperature = series.apparentTemperature.find(interval => interval.start <= start && interval.end >= end)?.value ?? null;
  }
  return { location, timeZone, updatedAt, source: 'NWS', revision: `${location.lat},${location.lon}:${updatedAt ?? ''}:${grid?.properties.updateTime ?? ''}`, points, series, diagnostics: [...diagnostics] };
}
