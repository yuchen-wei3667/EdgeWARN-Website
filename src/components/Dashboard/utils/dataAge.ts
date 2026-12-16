import type { DashboardWeatherState } from '../types';

function olderThan(value: string | null, threshold: number) {
  return value ? Date.now() - new Date(value).getTime() > threshold : false;
}

/** True when any source reports stale, or is older than its own refresh allowance. */
export function isDataStale(weather: DashboardWeatherState, radarUpdatedAt: string | null): boolean {
  return Object.values(weather).some(source => source.stale)
    || olderThan(weather.alerts.updatedAt, 10 * 60_000)
    || olderThan(weather.forecast.updatedAt, 3 * 60 * 60_000)
    || olderThan(weather.outlook.updatedAt, 6 * 60 * 60_000)
    || olderThan(weather.storms.updatedAt, 15 * 60_000)
    || olderThan(radarUpdatedAt, 15 * 60_000);
}

/** Compact age such as "just now", "2 min" or "3 h". */
export function dataAgeLabel(value: string | null, now = Date.now()): string {
  if (!value) return 'waiting';
  const minutes = Math.max(0, Math.floor((now - new Date(value).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h`;
}
