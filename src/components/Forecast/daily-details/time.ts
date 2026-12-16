export function localDateKey(instant: number | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find(value => value.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function validDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function midnight(date: string, timeZone: string): number {
  // Find the first instant belonging to this date. This also handles midnight offset changes.
  const nominal = Date.parse(`${date}T00:00:00Z`);
  let low = nominal - 36 * 3_600_000;
  let high = nominal + 36 * 3_600_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDateKey(middle, timeZone) < date) low = middle;
    else high = middle;
  }
  if (localDateKey(high, timeZone) !== date) throw new Error('This calendar date does not exist in the selected time zone.');
  return high;
}

export function zonedDayBounds(date: string, timeZone: string): { start: number; end: number } {
  if (!validDateKey(date)) throw new Error('Invalid forecast date.');
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { start: midnight(date, timeZone), end: midnight(next.toISOString().slice(0, 10), timeZone) };
}

export function localTime(instant: number | string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(instant));
}

export function parseValidity(value: string): { start: number; end: number } | null {
  const [iso, duration] = value.split('/');
  const start = Date.parse(iso);
  const match = duration?.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  const end = match ? start + ((Number(match[1] ?? 0) * 24 + Number(match[2] ?? 0)) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0)) * 1000 : Date.parse(duration);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}
