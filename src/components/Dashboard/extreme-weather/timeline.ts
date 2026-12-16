import type { DailyRow } from '@/components/Forecast/types';
import type { HazardDay, HazardLevel, LocationHazard } from './types';
import { maxLevel } from './level';

function dayLabel(date: Date, dayIndex: number, timeZone?: string): string {
  if (dayIndex === 0) return 'Today';
  if (dayIndex === 1) return 'Tomorrow';
  try {
    return date.toLocaleDateString([], { weekday: 'short', timeZone });
  } catch {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
}

function dateKeyFor(date: Date, timeZone?: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Merge SPC/ERO/WSSI/NWS hazards plus the NWS daily forecast into a 7-day timeline.
 * Day 0 aligns with the first entry of `forecast.daily` (typically today).
 */
export function buildHazardTimeline(
  hazards: LocationHazard[],
  daily: DailyRow[],
  timeZone?: string,
  now: Date = new Date(),
): HazardDay[] {
  const days: HazardDay[] = [];
  for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
    const date = new Date(now.getTime() + dayIndex * 24 * 60 * 60 * 1000);
    const dailyRow = daily[dayIndex];
    const dateKey = dailyRow?.key ?? dateKeyFor(date, timeZone);
    const label = dailyRow?.day ?? dayLabel(date, dayIndex, timeZone);
    const dayHazards = hazards.filter(hazard => hazard.dayIndex === dayIndex && hazard.affectsPoint);
    const level: HazardLevel = dayHazards.length
      ? maxLevel(...dayHazards.map(hazard => hazard.level))
      : 'Minimal';
    days.push({ dayIndex, dateKey, label, level, hazards: dayHazards });
  }
  return days;
}
