/** Clock labels shared by the dashboard cards. Whitespace (including the narrow no-break space ICU puts before AM/PM) becomes one plain space. */

type TimeInput = string | number | Date;

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/** "3 PM" in `zone`. */
export const hourLabel = (time: TimeInput, zone: string): string =>
  clean(new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: zone }));

/** "3:45 PM" in `zone`. */
export const clockTime = (time: TimeInput, zone: string): string =>
  clean(new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }));

/** "Sun 1 AM" in `zone`: forecast times, which are not good to the minute. */
export const dayHour = (time: TimeInput, zone: string): string =>
  clean(new Date(time).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', timeZone: zone }).replace(',', ''));

/** "Sun 1:00 AM" in `zone`: alert start and end times. */
export const dayClock = (time: TimeInput, zone: string | undefined): string =>
  clean(new Date(time).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }).replace(',', ''));

/** "10 h 46 min", "46 min", "under 1 min": one duration format for the dashboard. */
export function durationLabel(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'under 1 min';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Interactive-map link that opens and focuses one alert. */
export const alertMapHref = (id: string): string => `/interactive-map?alertId=${encodeURIComponent(id)}`;
