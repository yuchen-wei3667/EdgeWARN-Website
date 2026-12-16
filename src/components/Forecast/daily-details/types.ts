export type ForecastVariable = 'temperature' | 'precipitation' | 'wind' | 'humidity' | 'cloudCover' | 'uv';
export type ForecastField = 'temperature' | 'apparentTemperature' | 'precipitationProbability' | 'precipitationAmount' | 'snowfallAmount' | 'windSpeed' | 'windGust' | 'windDirection' | 'relativeHumidity' | 'uvIndex' | 'dewPoint' | 'cloudCover';

export interface ForecastInterval {
  start: number;
  end: number;
  value: number;
  source: 'NWS hourly' | 'NWS grid' | 'Open-Meteo' | 'Steadman calculation';
}

export interface DailyForecastPoint extends Record<ForecastField, number | null> {
  timestamp: string;
  intervalEnd: string;
  precipitationType: string | null;
  condition: string | null;
  isDaytime: boolean | null;
}

export interface ForecastDetails {
  location: { lat: number; lon: number };
  timeZone: string;
  updatedAt: string | null;
  source: 'NWS' | 'Open-Meteo';
  revision: string;
  points: DailyForecastPoint[];
  /** Native field intervals retain independent validity and provenance. Amounts are never resampled. */
  series: Record<ForecastField, ForecastInterval[]>;
  solar?: Record<string, { sunrise: string | null; sunset: string | null }>;
  diagnostics: string[];
}

export interface DayDetails {
  date: string;
  timeZone: string;
  start: number;
  end: number;
  remainingStart: number;
  isToday: boolean;
  points: DailyForecastPoint[];
  series: ForecastDetails['series'];
  solar: { sunrise: string | null; sunset: string | null } | null;
}

export const FORECAST_FIELDS: ForecastField[] = ['temperature', 'apparentTemperature', 'precipitationProbability', 'precipitationAmount', 'snowfallAmount', 'windSpeed', 'windGust', 'windDirection', 'relativeHumidity', 'uvIndex', 'dewPoint', 'cloudCover'];
export const VARIABLE_FIELDS: Record<ForecastVariable, ForecastField[]> = {
  temperature: ['temperature', 'apparentTemperature'],
  precipitation: ['precipitationProbability', 'precipitationAmount'],
  wind: ['windSpeed', 'windGust'],
  humidity: ['relativeHumidity'],
  cloudCover: ['cloudCover'],
  uv: ['uvIndex'],
};
export const VARIABLES: ForecastVariable[] = ['temperature', 'precipitation', 'wind', 'humidity', 'cloudCover', 'uv'];
