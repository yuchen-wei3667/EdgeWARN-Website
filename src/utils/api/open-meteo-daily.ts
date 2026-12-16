import type { DailyRow, WeatherCategory } from '@/components/Forecast/types';
import { FORECAST_FIELDS, type DailyForecastPoint, type ForecastDetails, type ForecastField, type ForecastInterval } from '@/components/Forecast/daily-details/types';
import { steadmanApparentTemperature } from '@edgewarn/web-utils/met';
import { localDateKey, zonedDayBounds } from '@/components/Forecast/daily-details/time';
import { covers } from '@/components/Forecast/daily-details/derive';
import { wrap360 } from '@/utils/helpers/geo';

export interface OpenMeteoDailyForecast {
  days: DailyRow[];
  uvIntervals: ForecastInterval[];
  details?: ForecastDetails;
}

function categoryFor(code: number | null): WeatherCategory {
  if (code === 0 || code === 1) return 'clear-day';
  if (code === 2) return 'partly-cloudy-day';
  if (code === 45 || code === 48) return 'fog';
  if (code != null && [56, 57, 66, 67].includes(code)) return 'freezing-rain';
  if (code != null && [51, 53, 55].includes(code)) return 'drizzle';
  if (code != null && [68, 69].includes(code)) return 'sleet';
  if (code != null && [65, 82].includes(code)) return 'heavy-rain';
  if (code != null && [61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain';
  if (code != null && [71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if (code != null && [95, 96, 99].includes(code)) return 'thunder';
  return 'cloud';
}

function labelFor(code: number | null): string {
  switch (code) {
    case 0: return 'Clear Sky';
    case 1: return 'Mainly Clear';
    case 2: return 'Partly Cloudy';
    case 3: return 'Overcast';
    case 45: case 48: return 'Fog';
    case 51: case 53: case 55: return 'Drizzle';
    case 56: case 57: return 'Freezing Drizzle';
    case 61: return 'Light Rain';
    case 63: return 'Rain';
    case 65: return 'Heavy Rain';
    case 66: case 67: return 'Freezing Rain';
    case 68: case 69: return 'Sleet';
    case 71: case 73: case 75: case 77: return 'Snow';
    case 80: case 81: return 'Rain Showers';
    case 82: return 'Heavy Showers';
    case 85: case 86: return 'Snow Showers';
    case 95: return 'Thunderstorm';
    case 96: case 99: return 'Thunderstorm with Hail';
    default: return 'Forecast unavailable';
  }
}

/** Daily dates are returned in the requested location timezone. */
export async function fetchOpenMeteoDailyForecast(
  latitude: number,
  longitude: number,
  timeZone: string,
  signal?: AbortSignal,
): Promise<DailyRow[]> {
  return (await fetchOpenMeteoDailyForecastWithUv(latitude, longitude, timeZone, signal)).days;
}

/** Daily extension and matching hourly details share one request and provider. */
export async function fetchOpenMeteoDailyForecastWithUv(
  latitude: number,
  longitude: number,
  timeZone: string,
  signal?: AbortSignal,
): Promise<OpenMeteoDailyForecast> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant',
    hourly: 'temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code,is_day,uv_index,cloud_cover',
    forecast_days: '10',
    temperature_unit: 'fahrenheit',
    precipitation_unit: 'mm',
    wind_speed_unit: 'mph',
    timezone: timeZone,
    timeformat: 'unixtime',
  }).toString();
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Open-Meteo request failed (${response.status}).`);
  const payload = await response.json();
  const daily = payload?.daily;
  if (!daily || !Array.isArray(daily.time) || !daily.time.length) {
    throw new Error('Open-Meteo returned incomplete daily forecast data.');
  }
  const numberAt = (field: string, index: number): number | null => {
    const value = daily[field]?.[index];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const round = (value: number | null) => value == null ? null : Math.round(value);
  const days = daily.time.flatMap((rawKey: unknown, index: number): DailyRow[] => {
    const key = typeof rawKey === 'number' && Number.isFinite(rawKey) ? localDateKey(rawKey * 1000, timeZone) : rawKey;
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return [];
    // Format the calendar date directly, avoiding browser timezone shifts.
    const date = new Date(`${key}T12:00:00Z`);
    if (!Number.isFinite(date.getTime())) return [];
    const speed = numberAt('wind_speed_10m_max', index);
    const direction = numberAt('wind_direction_10m_dominant', index);
    const compass = direction == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(wrap360(direction) / 45) % 8];
    const code = numberAt('weather_code', index);
    return [{
      source: 'Open-Meteo',
      key,
      day: date.toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' }),
      date: date.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      high: round(numberAt('temperature_2m_max', index)),
      low: round(numberAt('temperature_2m_min', index)),
      category: categoryFor(code),
      shortForecast: labelFor(code),
      precipitation: round(numberAt('precipitation_probability_max', index)),
      wind: speed == null ? '--' : speed < 1 ? 'Calm' : `${compass} ${Math.round(speed)} mph`.trim(),
    }];
  });
  const hourly = payload?.hourly;
  const series = Object.fromEntries(FORECAST_FIELDS.map(field => [field, []])) as unknown as ForecastDetails['series'];
  const points: DailyForecastPoint[] = [];
  const fields: Partial<Record<ForecastField, string>> = {
    temperature: 'temperature_2m', relativeHumidity: 'relative_humidity_2m', dewPoint: 'dew_point_2m',
    precipitationProbability: 'precipitation_probability', precipitationAmount: 'precipitation', windSpeed: 'wind_speed_10m',
    windGust: 'wind_gusts_10m', windDirection: 'wind_direction_10m', uvIndex: 'uv_index', cloudCover: 'cloud_cover',
  };
  const hourlyNumber = (field: string, index: number): number | null => {
    const value = hourly?.[field]?.[index];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const seen = new Set<number>();
  if (Array.isArray(hourly?.time)) {
    for (let index = 0; index < hourly.time.length; index++) {
      const timestamp = hourlyNumber('time', index);
      if (timestamp == null) continue;
      const start = timestamp * 1000, end = start + 3_600_000;
      if (!Number.isFinite(new Date(end).getTime()) || seen.has(start)) continue;
      seen.add(start);
      const values = Object.fromEntries(FORECAST_FIELDS.map(field => [field, null])) as Record<ForecastField, number | null>;
      for (const field of FORECAST_FIELDS) {
        const name = fields[field];
        const raw = name ? hourlyNumber(name, index) : null;
        if (raw == null) continue;
        if (field === 'temperature' || field === 'dewPoint') values[field] = (raw - 32) * 5 / 9;
        else if (field === 'windSpeed' || field === 'windGust') values[field] = raw >= 0 ? raw * 0.44704 : null;
        else if (field === 'relativeHumidity' || field === 'precipitationProbability' || field === 'cloudCover') values[field] = raw >= 0 && raw <= 100 ? raw : null;
        else if (field === 'precipitationAmount') values[field] = raw >= 0 ? raw : null;
        else if (field === 'uvIndex') values[field] = raw >= 0 ? raw : null;
        else values[field] = wrap360(raw);
      }
      if (values.temperature != null && values.relativeHumidity != null && values.windSpeed != null) {
        const apparent = steadmanApparentTemperature(values.temperature * 9 / 5 + 32, values.relativeHumidity, values.windSpeed / 0.44704);
        if (apparent != null && Number.isFinite(apparent)) values.apparentTemperature = (apparent - 32) * 5 / 9;
      }
      for (const field of FORECAST_FIELDS) {
        const value = values[field];
        if (value != null) {
          // Open-Meteo's precipitation fields describe the preceding hour.
          const precedingHour = field === 'precipitationProbability' || field === 'precipitationAmount';
          series[field].push({ start: precedingHour ? start - 3_600_000 : start, end: precedingHour ? start : end,
            value, source: field === 'apparentTemperature' ? 'Steadman calculation' : 'Open-Meteo' });
        }
      }
      const code = hourlyNumber('weather_code', index), isDay = hourlyNumber('is_day', index);
      const condition = code == null ? null : labelFor(code);
      points.push({ ...values, timestamp: new Date(start).toISOString(), intervalEnd: new Date(end).toISOString(),
        condition, isDaytime: isDay === 1 ? true : isDay === 0 ? false : null,
        precipitationType: /freezing|snow|sleet|rain|drizzle/i.exec(condition ?? '')?.[0]?.toLowerCase() ?? null });
    }
  }
  for (const field of FORECAST_FIELDS) series[field].sort((a, b) => a.start - b.start);
  points.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const details: ForecastDetails = {
    location: { lat: latitude, lon: longitude }, timeZone, source: 'Open-Meteo', updatedAt: null,
    revision: `${latitude},${longitude}:${hourly?.time?.[0] ?? ''}`, series, points, diagnostics: [],
  };
  return { days, uvIntervals: series.uvIndex, details };
}

export function extendDailyForecast(nws: DailyRow[], supplemental: DailyRow[]): DailyRow[] {
  const lastDate = nws.at(-1)?.key;
  return [...nws, ...supplemental.filter(day => !lastDate || day.key > lastDate)].slice(0, 10);
}

/** A future NWS card with incomplete temperature detail uses the complete Open-Meteo day instead. */
export function forecastDaysWithHourlyFallback(nws: DailyRow[], supplemental: OpenMeteoDailyForecast | undefined, nwsDetails: ForecastDetails | undefined, timeZone: string, now = Date.now()): DailyRow[] {
  const today = localDateKey(now, timeZone);
  const supplementalByDate = new Map(supplemental?.days.map(day => [day.key, day]));
  return extendDailyForecast(nws, supplemental?.days ?? []).map(day => {
    if (day.source === 'Open-Meteo' || day.key <= today) return day;
    const alternative = supplementalByDate.get(day.key);
    if (!alternative || !supplemental?.details) return day;
    const { start, end } = zonedDayBounds(day.key, timeZone);
    if (covers(nwsDetails?.series.temperature ?? [], start, end)) return day;
    return covers(supplemental.details.series.temperature, start, end) ? alternative : day;
  });
}

/** Never mix an extended card with overlapping NWS grid details. */
export function detailsForDailyForecast(day: DailyRow, nws: ForecastDetails | undefined, supplemental: OpenMeteoDailyForecast | undefined): ForecastDetails | undefined {
  return day.source === 'Open-Meteo' ? supplemental?.details : nws;
}
