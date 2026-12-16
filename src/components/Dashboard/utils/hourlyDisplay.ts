import type { HourlyCard } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import { alertsForPeriod } from '@edgewarn/web-utils/alerts';

/**
 * Shared display labels for hourly forecast data.
 *
 * Both the /dashboard home 12-hour strip (HazardTimeline) and the
 * /dashboard/hourly cards (HourlyForecast) must render the same hour
 * identically. Keep all formatting here so the two surfaces cannot drift.
 */

/** Time label: precomputed `hour.label` ("Now" for index 0, timezone-aware). */
/** At or below freezing, precipitation is labelled snow; above it, rain. */
const FREEZING_F = 32;

/** "Chance of rain" or "Chance of snow", following the temperature (°F). */
export function precipChanceLabel(temperatureF: number | null | undefined): string {
  return temperatureF != null && temperatureF <= FREEZING_F ? 'Chance of snow' : 'Chance of rain';
}

/** NWS writes still air as "N 0 mph"; the dashboard says "Calm" everywhere. */
export function windLabel(label: string | null | undefined): string | null {
  if (!label?.trim()) return null;
  return /\bcalm\b/i.test(label) || /^\s*[A-Z]{0,3}\s*0\s*mph\s*$/i.test(label) ? 'Calm' : label.trim();
}

export function hourlyTimeLabel(hour: HourlyCard): string {
  return hour.label;
}

/** Temperature label, rounded to whole degrees. */
export function hourlyTempLabel(temperature: number): string {
  return `${Math.round(temperature)}°`;
}

/**
 * Precipitation label. NWS `null` means unknown, not dry, so render `--`
 * rather than inventing `0%`.
 */
export function hourlyPopLabel(precipitation: number | null): string {
  return precipitation == null ? '--' : `${Math.round(precipitation)}%`;
}

export function hourlyPopAriaLabel(precipitation: number | null): string {
  return precipitation == null
    ? 'Precipitation chance unavailable'
    : `Precipitation chance ${Math.round(precipitation)} percent`;
}

const HOUR_MS = 3_600_000;

/** The Now card represents current conditions, even when its NWS period began earlier. */
export function alertsForHourlyCard(alerts: NWSAlertFeature[] | undefined, hour: HourlyCard, now: number): NWSAlertFeature[] {
  const start = hour.isNow ? now : Date.parse(hour.time);
  return alertsForPeriod(alerts, start, hour.isNow ? now + 1 : start + HOUR_MS, now);
}

/**
 * Drop the hour immediately after the lead "Now" card when wall-clock time
 * is already inside that hour's forecast window.
 *
 * The "Now" card shows current conditions, so once the clock has moved into
 * the next card's hour that card duplicates "Now" and is removed. The
 * comparison uses absolute instants, so no timezone conversion is needed.
 * Returns the original array when nothing is removed.
 */
export function withoutDuplicateNextHour(hours: HourlyCard[], now = Date.now()): HourlyCard[] {
  if (hours.length < 2 || !hours[0].isNow) return hours;
  const nextStart = Date.parse(hours[1].time);
  if (!Number.isFinite(nextStart)) return hours;
  if (nextStart <= now && now - nextStart < HOUR_MS) {
    return [hours[0], ...hours.slice(2)];
  }
  return hours;
}
