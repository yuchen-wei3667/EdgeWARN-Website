/**
 * Small text and number formatters shared across the app. Imports nothing, so any stack (MRMS, GOES,
 * NEXRAD, models), worker or server module can use it without crossing a boundary.
 */

/** `n` as a zero-padded string of at least `width` digits: `padNumber(7, 3)` is "007". */
const padNumber = (n: number, width: number): string => String(n).padStart(width, '0');

/** `n` as two digits: "07", "12". */
export const pad2 = (n: number): string => padNumber(n, 2);

/** Short weekday names, indexed by `Date#getUTCDay`. */
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** A UTC time by weekday and hour: "Tue 18Z". */
export function utcDayHour(ms: number): string {
    const d = new Date(ms);
    return `${WEEKDAYS_SHORT[d.getUTCDay()]} ${pad2(d.getUTCHours())}Z`;
}

/** The text with its first character upper-cased. */
export const upperFirst = (text: string): string => text[0].toUpperCase() + text.slice(1);

/** The text with its first character lower-cased. */
export const lowerFirst = (text: string): string => text[0].toLowerCase() + text.slice(1);

/** Lower-case words joined by single dashes, for file names: "Tornado Warning!" is "tornado-warning". */
export const slugify = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The value when it is a date string `Date.parse` understands, else null. */
export const validDateString = (value: string | null | undefined): string | null =>
    (value && !Number.isNaN(Date.parse(value)) ? value : null);
