import type { ForecastDetails } from './daily-details/types';

export type Coordinates = {
  lat: number;
  lon: number;
};

export type NWSPointResponse = {
  properties: {
    gridId: string;
    gridX: number;
    gridY: number;
    forecast: string;
    forecastHourly: string;
    forecastGridData: string;
    observationStations: string;
    timeZone: string;
    relativeLocation?: {
      properties?: {
        city?: string;
        state?: string;
      };
    };
  };
};

export type NWSForecastPeriod = {
  number: number;
  name: string;
  startTime: string;
  endTime: string;
  isDaytime: boolean;
  temperature: number;
  temperatureUnit: string;
  windSpeed: string;
  windDirection: string;
  icon?: string;
  shortForecast: string;
  detailedForecast: string;
  probabilityOfPrecipitation?: {
    value: number | null;
    unitCode: string;
  };
  relativeHumidity?: {
    value: number | null;
    unitCode: string;
  };
  dewpoint?: {
    value: number | null;
    unitCode: string;
  };
  apparentTemperature?: {
    value: number | null;
    unitCode: string;
  };
};

export type NWSForecastResponse = {
  properties: {
    updated?: string;
    generatedAt?: string;
    periods: NWSForecastPeriod[];
  };
};

export type NWSGridValue = {
  validTime: string;
  value: number | null;
};

export type NWSGridResponse = {
  properties: Partial<Record<string, { uom?: string; values?: NWSGridValue[] }>> & {
    updateTime?: string;
  };
};

export type NWSStationsResponse = {
  features: Array<{
    id?: string;
    properties?: {
      stationIdentifier?: string;
      name?: string;
    };
  }>;
};

export type NWSObservationResponse = {
  properties: {
    timestamp?: string;
    textDescription?: string;
    temperature?: { value: number | null };
    windSpeed?: { value: number | null };
    windDirection?: { value: number | null };
    barometricPressure?: { value: number | null };
    relativeHumidity?: { value: number | null };
    dewpoint?: { value: number | null };
    visibility?: { value: number | null };
  };
};

export type WeatherCategory = 'thunder' | 'drizzle' | 'light-rain' | 'rain' | 'heavy-rain' | 'sleet' | 'freezing-rain' | 'snow' | 'cloud' | 'cloud-night' | 'fog' | 'partly-cloudy-day' | 'partly-cloudy-night' | 'clear-day' | 'clear-night';

export type CurrentConditions = {
  temperature: number | null;
  feelsLike: number | null;
  shortForecast: string;
  wind: string;
  humidity: number | null;
  dewPoint: number | null;
  pressure: number | null;
  visibility: number | null;
  category: WeatherCategory;
  /** Latest sampled MRMS precip-rate in inches/hour at the point, when available. */
  precipRateInHr?: number | null;
  /** Latest sampled MRMS MESH in inches at the point, when available. */
  meshInches?: number | null;
  /** Latest RTMA-RU total cloud cover (0-100) within 15 km of the point, when available. */
  cloudCoverPercent?: number | null;
  /** Whether the condition text/icon came from NWS, the radar override, or the RTMA cloud analysis. */
  conditionSource?: 'nws' | 'radar' | 'analysis';
};

export type HourlyCard = {
  time: string;
  label: string;
  temperature: number;
  wind: string;
  windDirectionDegrees: number | null;
  windSpeedMph: number | null;
  shortForecast: string;
  humidity: number | null;
  precipitation: number | null;
  category: WeatherCategory;
  isNow: boolean;
};

export type DailyRow = {
  source?: 'NWS' | 'Open-Meteo';
  key: string;
  day: string;
  date: string;
  high: number | null;
  low: number | null;
  wind: string;
  precipitation: number | null;
  category: WeatherCategory;
  shortForecast: string;
  detailedForecast?: string | null;
};

export type ForecastBundle = {
  details?: ForecastDetails;
  location: {
    city: string;
    state: string;
    timeZone: string;
    lat: number;
    lon: number;
  };
  updatedAt: string | null;
  hourlyUpdatedAt: string | null;
  current: CurrentConditions;
  hourly: HourlyCard[];
  daily: DailyRow[];
};
