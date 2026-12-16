import type { ForecastBundle } from '@/components/Forecast/types';
import type { ForecastField } from '@/components/Forecast/daily-details/types';
import { HOURLY_WIDGET_IDS, type HourlyWidgetData, type HourlyWidgetId, type HourlyWidgetRow } from './types';

const HOUR = 3_600_000;
const optionalFields: Partial<Record<HourlyWidgetId, ForecastField>> = {
  feelsLike: 'apparentTemperature', windGust: 'windGust', dewPoint: 'dewPoint', cloudCover: 'cloudCover', uvIndex: 'uvIndex', precipAmount: 'precipitationAmount', snowAmount: 'snowfallAmount',
};
export function validValue(id: HourlyWidgetId, value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (['precipProbability', 'humidity', 'cloudCover'].includes(id)) return value >= 0 && value <= 100;
  return ['wind', 'windGust', 'uvIndex', 'precipAmount', 'snowAmount'].includes(id) ? value >= 0 : true;
}
export function widgetAvailable(id: HourlyWidgetId, row: HourlyWidgetRow): boolean {
  return id === 'wind' ? row.wind != null : row.values[id] != null;
}
export function usableWind(label: string, speed: number | null): string | null {
  if (speed != null && !validValue('wind', speed)) return null;
  if (/\bcalm\b/i.test(label) || speed === 0) return 'Calm';
  if (/(?:^|\s)-\d/.test(label)) return null;
  return /\d+(?:\.\d+)?\s*mph\b|\bvariable\b/i.test(label) ? label.trim() : null;
}

/** Prepare the complete horizon once, before date filtering or duplicate-Now removal. */
export function prepareHourlyWidgets(bundle: ForecastBundle): HourlyWidgetData {
  const rows = new Map<number, HourlyWidgetRow>();
  for (const hour of bundle.hourly) {
    const start = Date.parse(hour.time);
    if (!Number.isFinite(start)) continue;
    const row: HourlyWidgetRow = { hour, wind: usableWind(hour.wind, hour.windSpeedMph), values: {} };
    for (const [id, value] of [['temperature', hour.temperature], ['humidity', hour.humidity], ['precipProbability', hour.precipitation]] as const) {
      if (validValue(id, value)) row.values[id] = { start, end: start + HOUR, value: id === 'temperature' ? (value - 32) * 5 / 9 : value, source: 'Hourly card' };
    }
    if (hour.isNow) {
      for (const id of ['feelsLike', 'dewPoint'] as const) {
        const value = bundle.current[id];
        if (validValue(id, value)) row.values[id] = { start, end: start + HOUR, value: (value - 32) * 5 / 9, source: 'Current conditions', estimated: id === 'feelsLike' };
      }
    }
    rows.set(start, row);
  }
  const details = bundle.details;
  if (details && details.location.lat === bundle.location.lat && details.location.lon === bundle.location.lon) {
    // Native intervals are traversed here, never in a renderer or configuration action.
    for (const [id, field] of Object.entries(optionalFields) as [HourlyWidgetId, ForecastField][]) {
      const amount = id === 'precipAmount' || id === 'snowAmount';
      for (const interval of details.series[field] ?? []) {
        if (!validValue(id, interval.value) || !Number.isFinite(interval.start) || !Number.isFinite(interval.end)) continue;
        for (const [start, row] of rows) {
          if (row.values[id] || (row.hour.isNow && (id === 'feelsLike' || id === 'dewPoint'))) continue;
          const matches = amount ? interval.start === start && interval.end === start + HOUR : interval.start <= start && interval.end >= start + HOUR;
          if (matches) row.values[id] = { ...interval, estimated: interval.source === 'Steadman calculation' };
        }
      }
    }
  }
  const available = new Set(HOURLY_WIDGET_IDS.filter(id => [...rows.values()].some(row => widgetAvailable(id, row))));
  return { rows, available };
}
