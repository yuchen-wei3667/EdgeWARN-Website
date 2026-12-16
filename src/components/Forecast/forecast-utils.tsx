import {
  Cloud,
  CloudLightning,
  CloudMoon,
  CloudSun,
  CloudRain,
  CloudRainWind,
  CloudSnow,
  Moon,
  Sun,
} from 'lucide-react';

import type {
  Coordinates,
  CurrentConditions,
  DailyRow,
  ForecastBundle,
  HourlyCard,
  NWSForecastPeriod,
  NWSForecastResponse,
  NWSGridResponse,
  NWSObservationResponse,
  NWSPointResponse,
  NWSStationsResponse,
  WeatherCategory,
} from './types';
import { nwsClient } from '@/utils/api/clients';
import { applyRadarOverride, fetchRadarOverride } from './radar-override';
import { applyRtmaOverride, fetchRtmaCloudOverride } from './rtma-override';
import { Drizzle, FreezingRain, LightRain, Sleet } from './weather-icons';
import { canonicalValue, normalizeForecastDetails } from './daily-details/normalize';
import { localDateKey } from './daily-details/time';
import { steadmanApparentTemperature } from '@edgewarn/web-utils/met';

function cToF(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round((value * 9) / 5 + 32);
}

function paToInHg(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Number((value * 0.0002953).toFixed(2));
}

function metersToMiles(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Number((value / 1609.344).toFixed(1));
}

function kmhToMph(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value * 0.621371);
}

function getGridCurrentValue(grid: NWSGridResponse | null, key: string): number | null {
  const value = grid?.properties?.[key]?.values?.[0]?.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function getPop(period: NWSForecastPeriod | undefined): number | null {
  const value = period?.probabilityOfPrecipitation?.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function getDewPoint(period: NWSForecastPeriod | undefined): number | null {
  const value = period?.dewpoint?.value;
  return cToF(value);
}

function getCategory(shortForecast: string, isDaytime = true): WeatherCategory {
  const forecast = shortForecast.toLowerCase();
  if (forecast.includes('freezing rain') || forecast.includes('freezing drizzle') || forecast.includes('ice storm')) return 'freezing-rain';
  if (forecast.includes('sleet') || forecast.includes('ice pellets') || forecast.includes('wintry mix')) return 'sleet';
  if (forecast.includes('thunder') || forecast.includes('storm')) return 'thunder';
  if (forecast.includes('rain') && forecast.includes('snow')) return 'sleet';
  if (forecast.includes('snow')) return 'snow';
  if (forecast.includes('heavy rain') || forecast.includes('downpour') || forecast.includes('torrential')) return 'heavy-rain';
  if (forecast.includes('drizzle')) return 'drizzle';
  if (forecast.includes('light rain')) return 'light-rain';
  if (forecast.includes('rain') || forecast.includes('shower')) return 'rain';
  if (forecast.includes('fog') || forecast.includes('haze') || forecast.includes('mist')) return 'fog';
  if (forecast.includes('partly cloudy') || forecast.includes('partly sunny')) {
    return isDaytime ? 'partly-cloudy-day' : 'partly-cloudy-night';
  }
  if (forecast.includes('cloud') || forecast.includes('overcast')) return isDaytime ? 'cloud' : 'cloud-night';
  return isDaytime ? 'clear-day' : 'clear-night';
}

export function WeatherIcon({ category, size = 24 }: { category: WeatherCategory; size?: number | string }) {
  const className = `ew-forecast-weather-icon ew-forecast-weather-icon--${category}`;
  switch (category) {
    case 'thunder':
      return <CloudLightning size={size} className={className} />;
    case 'drizzle':
      return <Drizzle size={size} className={className} />;
    case 'light-rain':
      return <LightRain size={size} className={className} />;
    case 'sleet':
      return <Sleet size={size} className={className} />;
    case 'freezing-rain':
      return <FreezingRain size={size} className={className} />;
    case 'rain':
      return <CloudRain size={size} className={className} />;
    case 'heavy-rain':
      return <CloudRainWind size={size} className={className} />;
    case 'snow':
      return <CloudSnow size={size} className={className} />;
    case 'partly-cloudy-day':
      return <CloudSun size={size} className={className} />;
    case 'partly-cloudy-night':
      return <CloudMoon size={size} className={className} />;
    case 'cloud':
    case 'cloud-night':
    case 'fog':
      return <Cloud size={size} className={className} />;
    case 'clear-night':
      return <Moon size={size} className={className} />;
    case 'clear-day':
    default:
      return <Sun size={size} className={className} />;
  }
}

function formatTime(value: string, timeZone?: string): string {
  const date = new Date(value);
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
}

function formatDate(value: string, timeZone?: string): string {
  const date = new Date(value);
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    timeZone,
  });
}

function getCompassDirection(degrees: number | null | undefined): string {
  if (degrees == null || !Number.isFinite(degrees)) return '';
  const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return directions[Math.round(degrees / 45) % 8];
}

function compassToDegrees(direction: string): number | null {
  const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const index = directions.indexOf(direction.trim().toUpperCase());
  return index === -1 ? null : index * 22.5;
}

function windSpeedToMph(windSpeed: string): number | null {
  const values = windSpeed.match(/\d+(?:\.\d+)?/g)?.map(Number).filter(Number.isFinite) ?? [];
  return values.length ? Math.max(...values) : null;
}

function buildCurrentConditions(
  hourly: NWSForecastPeriod[],
  grid: NWSGridResponse | null,
  observation: NWSObservationResponse | null,
): CurrentConditions {
  const firstHour = hourly[0];
  const obs = observation?.properties;
  const obsTemp = cToF(obs?.temperature?.value);
  const obsWindMph = kmhToMph(obs?.windSpeed?.value);
  const obsWindDirection = getCompassDirection(obs?.windDirection?.value);
  const obsDewPoint = cToF(obs?.dewpoint?.value);
  const gridDewPoint = cToF(getGridCurrentValue(grid, 'dewpoint'));
  const gridHumidity = getGridCurrentValue(grid, 'relativeHumidity');
  const gridWind = canonicalValue(getGridCurrentValue(grid, 'windSpeed'), grid?.properties.windSpeed?.uom, 'windSpeed');
  const shortForecast = obs?.textDescription || firstHour?.shortForecast || 'Forecast unavailable';
  const temperature = obsTemp ?? firstHour?.temperature ?? null;
  const temperatureForFeels = typeof obs?.temperature?.value === 'number' && Number.isFinite(obs.temperature.value) ? obs.temperature.value * 9 / 5 + 32 : temperature;
  const humidity = typeof obs?.relativeHumidity?.value === 'number' ? obs.relativeHumidity.value : gridHumidity ?? firstHour?.relativeHumidity?.value ?? null;
  const observedWind = typeof obs?.windSpeed?.value === 'number' && Number.isFinite(obs.windSpeed.value) ? obs.windSpeed.value * 0.621371 : null;
  const windForFeels = observedWind ?? (gridWind == null ? null : gridWind / 0.44704) ?? windSpeedToMph(firstHour?.windSpeed ?? '');
  const apparent = steadmanApparentTemperature(temperatureForFeels, humidity, windForFeels);

  return {
    temperature,
    feelsLike: apparent == null ? null : Math.round(apparent),
    shortForecast,
    wind: obsWindMph != null ? `${obsWindDirection} ${obsWindMph} mph`.trim() : firstHour?.windSpeed ?? '--',
    humidity: humidity == null ? null : Math.round(humidity),
    dewPoint: obsDewPoint ?? gridDewPoint ?? getDewPoint(firstHour),
    pressure: paToInHg(obs?.barometricPressure?.value),
    visibility: metersToMiles(obs?.visibility?.value),
    category: getCategory(shortForecast, firstHour?.isDaytime ?? true),
  };
}

function buildHourly(periods: NWSForecastPeriod[], timeZone: string, current: CurrentConditions): HourlyCard[] {
  return periods.slice(0, 48).map((period, index) => {
    const isNow = index === 0;
    const wind = isNow ? current.wind : `${period.windDirection} ${period.windSpeed}`.trim();

    return {
      time: period.startTime,
      label: isNow ? 'Now' : formatTime(period.startTime, timeZone).replace(':00', ''),
      temperature: isNow && current.temperature != null ? current.temperature : period.temperature,
      wind,
      windDirectionDegrees: isNow ? compassToDegrees(wind.split(/\s+/)[0]) : compassToDegrees(period.windDirection),
      windSpeedMph: windSpeedToMph(wind),
      shortForecast: isNow ? current.shortForecast : period.shortForecast,
      humidity: isNow ? current.humidity : typeof period.relativeHumidity?.value === 'number' ? period.relativeHumidity.value : null,
      precipitation: getPop(period),
      category: isNow ? current.category : getCategory(period.shortForecast, period.isDaytime),
      isNow,
    };
  });
}

function buildDaily(periods: NWSForecastPeriod[], timeZone: string): DailyRow[] {
  const rows = new Map<string, { daytime?: NWSForecastPeriod; nighttime?: NWSForecastPeriod }>();

  for (const period of periods) {
    const key = localDateKey(period.startTime, timeZone);
    const existing = rows.get(key) ?? {};
    if (period.isDaytime && !existing.daytime) existing.daytime = period;
    if (!period.isDaytime && !existing.nighttime) existing.nighttime = period;
    rows.set(key, existing);
  }

  return Array.from(rows.entries()).slice(0, 10).map(([key, row], index) => {
    const primary = row.daytime ?? row.nighttime;
    const date = primary?.startTime ?? `${key}T12:00:00`;
    const label = index === 0
      ? 'Today'
      : new Date(date).toLocaleDateString([], { weekday: 'short', timeZone });
    const popValues = [getPop(row.daytime), getPop(row.nighttime)].filter((value): value is number => value != null);

    return {
      key,
      day: label,
      date: formatDate(date, timeZone),
      high: row.daytime?.temperature ?? primary?.temperature ?? null,
      low: row.nighttime?.temperature ?? null,
      wind: `${primary?.windDirection ?? ''} ${primary?.windSpeed ?? ''}`.trim() || '--',
      precipitation: popValues.length ? Math.max(...popValues) : null,
      category: getCategory(primary?.shortForecast ?? '', primary?.isDaytime ?? true),
      shortForecast: primary?.shortForecast || 'Forecast unavailable',
      detailedForecast: row.daytime?.detailedForecast ?? row.nighttime?.detailedForecast ?? null,
    };
  });
}

export async function fetchForecastBundle(
  coords: Coordinates,
  signal: AbortSignal,
): Promise<{ data: ForecastBundle; partialErrors: string[] }> {
  const partialErrors: string[] = [];
  const point = await nwsClient.getPoint<NWSPointResponse>(coords.lat, coords.lon, signal);
  const pointProps = point.properties;

  const [dailyResult, hourlyResult, gridResult, stationsResult] = await Promise.allSettled([
    nwsClient.getForecast<NWSForecastResponse>(pointProps.forecast, signal),
    nwsClient.getHourlyForecast<NWSForecastResponse>(pointProps.forecastHourly, signal),
    nwsClient.getGridData<NWSGridResponse>(pointProps.forecastGridData, signal),
    nwsClient.getStations<NWSStationsResponse>(pointProps.observationStations, signal),
  ]);

  if (dailyResult.status === 'rejected') throw dailyResult.reason;
  if (hourlyResult.status === 'rejected') throw hourlyResult.reason;
  if (gridResult.status === 'rejected') partialErrors.push('Supplemental grid data is unavailable.');
  if (stationsResult.status === 'rejected') partialErrors.push('Latest station observations are unavailable.');

  const grid = gridResult.status === 'fulfilled' ? gridResult.value : null;
  const stations = stationsResult.status === 'fulfilled' ? stationsResult.value : null;
  const firstStation = stations?.features?.find(station => station.properties?.stationIdentifier)?.properties?.stationIdentifier;
  let observation: NWSObservationResponse | null = null;

  if (firstStation) {
    try {
      observation = await nwsClient.getLatestObservation<NWSObservationResponse>(firstStation, signal);
    } catch {
      partialErrors.push('Latest station observation is unavailable.');
    }
  } else {
    partialErrors.push('No nearby observation station was returned by NWS.');
  }

  const city = pointProps.relativeLocation?.properties?.city ?? 'Selected Point';
  const state = pointProps.relativeLocation?.properties?.state ?? '';
  const timeZone = pointProps.timeZone;
  const updatedAt = observation?.properties.timestamp
    ?? dailyResult.value.properties.updated
    ?? dailyResult.value.properties.generatedAt
    ?? grid?.properties.updateTime
    ?? null;

  let current = buildCurrentConditions(hourlyResult.value.properties.periods, grid, observation);
  // Best-effort, in parallel: fresh MRMS precip-rate/MESH at the point
  // overrides the NWS-derived label when radar detects rain or hail; RTMA
  // cloud cover then relabels sky-only text (radar > RTMA > NWS). Any failure
  // (stale data, point outside the grid, network) keeps the NWS conditions.
  const isDaytime = hourlyResult.value.properties.periods[0]?.isDaytime ?? true;
  const [radar, rtma] = await Promise.all([
    fetchRadarOverride(coords, signal).catch(() => null),
    fetchRtmaCloudOverride(coords, signal).catch(() => null),
  ]);
  if (radar) current = applyRadarOverride(current, radar);
  if (rtma) current = applyRtmaOverride(current, rtma, isDaytime, getCategory);

  let details: ForecastBundle['details'];
  try {
    details = normalizeForecastDetails(hourlyResult.value.properties.periods, grid, coords, timeZone, hourlyResult.value.properties.updated ?? hourlyResult.value.properties.generatedAt ?? grid?.properties.updateTime ?? null);
    if (details.diagnostics.length) partialErrors.push('Some detailed forecast measurements are unavailable.');
  } catch {
    partialErrors.push('Detailed forecast data is currently unavailable.');
  }

  return {
    partialErrors,
    data: {
      details,
      location: {
        city,
        state,
        timeZone,
        lat: coords.lat,
        lon: coords.lon,
      },
      updatedAt,
      hourlyUpdatedAt: hourlyResult.value.properties.updated
        ?? hourlyResult.value.properties.generatedAt
        ?? null,
      current,
      hourly: buildHourly(hourlyResult.value.properties.periods, timeZone, current),
      daily: buildDaily(dailyResult.value.properties.periods, timeZone),
    },
  };
}
