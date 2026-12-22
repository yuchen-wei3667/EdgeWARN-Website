/**
 * The one formatter for the units and clock chosen in Settings › Units and time. Every popup, window and
 * readout that shows a temperature, wind, distance, height, hail size, pressure, rain or snow amount, or a
 * time goes through here, so a change in Settings reaches all of them. Pure: callers pass the settings.
 */
import { convertKnots, type WindSpeedUnit } from '@edgewarn/web-utils/met';

export interface DisplayUnits {
    tempUnit: 'F' | 'C';
    windSpeedUnit: WindSpeedUnit;
    distanceUnit: 'mi' | 'nm' | 'km';
    heightUnit: 'ft' | 'kft' | 'm';
    hailUnit: 'in' | 'mm';
    pressureUnit: 'inHg' | 'mb';
    precipUnit: 'in' | 'mm';
    timeZone: 'local' | 'utc';
    clockFormat: '12h' | '24h';
}

const METERS_PER_MILE = 1609.344;
const METERS_PER_NM = 1852;
const FEET_PER_METER = 3.280839895;
const MM_PER_INCH = 25.4;
const MB_PER_INHG = 33.8638866667;

const grouped = (value: number, decimals = 0): string =>
    value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/* ─── Temperature ─── */

export const tempLabel = (units: Pick<DisplayUnits, 'tempUnit'>): string => `°${units.tempUnit}`;

export function convertCelsius(celsius: number, units: Pick<DisplayUnits, 'tempUnit'>): number {
    return units.tempUnit === 'F' ? celsius * 9 / 5 + 32 : celsius;
}

export function formatTempC(celsius: number, units: Pick<DisplayUnits, 'tempUnit'>): string {
    return `${Math.round(convertCelsius(celsius, units))}${tempLabel(units)}`;
}

/* ─── Wind ─── */

/** The label for a wind unit: the setting stores `kts`, the screen says `kt`. */
export const windLabel = (unit: WindSpeedUnit): string => (unit === 'kts' ? 'kt' : unit);

/** A wind as a number and its unit apart, for readouts that set the unit smaller. */
export function windParts(knots: number, units: Pick<DisplayUnits, 'windSpeedUnit'>): { value: string; unit: string } {
    return { value: String(Math.round(convertKnots(knots, units.windSpeedUnit))), unit: windLabel(units.windSpeedUnit) };
}

export function formatWindKnots(knots: number, units: Pick<DisplayUnits, 'windSpeedUnit'>): string {
    const { value, unit } = windParts(knots, units);
    return `${value} ${unit}`;
}

/* ─── Distance ─── */

export function convertMeters(meters: number, units: Pick<DisplayUnits, 'distanceUnit'>): number {
    return units.distanceUnit === 'km' ? meters / 1000 : units.distanceUnit === 'nm' ? meters / METERS_PER_NM : meters / METERS_PER_MILE;
}

export function formatDistanceMeters(meters: number, units: Pick<DisplayUnits, 'distanceUnit'>, decimals = 1): string {
    const value = convertMeters(meters, units);
    return `${grouped(value, value >= 100 ? 0 : decimals)} ${units.distanceUnit}`;
}

/* ─── Height ─── */

function convertFeet(feet: number, units: Pick<DisplayUnits, 'heightUnit'>): number {
    return units.heightUnit === 'm' ? feet / FEET_PER_METER : units.heightUnit === 'kft' ? feet / 1000 : feet;
}

export function formatHeightFeet(feet: number, units: Pick<DisplayUnits, 'heightUnit'>): string {
    const value = convertFeet(feet, units);
    if (units.heightUnit === 'kft') return `${grouped(value, value < 10 ? 1 : 0)} kft`;
    // Heights to the nearest hundred feet or ten metres: radar heights are not finer than that.
    const step = units.heightUnit === 'm' ? 10 : 100;
    return `${grouped(Math.round(value / step) * step)} ${units.heightUnit}`;
}

/* ─── Hail ─── */

export function formatHailMm(mm: number, units: Pick<DisplayUnits, 'hailUnit'>): string {
    return units.hailUnit === 'mm' ? `${Math.round(mm)} mm` : `${(mm / MM_PER_INCH).toFixed(2)} in`;
}

/* ─── Pressure ─── */

export function formatPressureMb(mb: number, units: Pick<DisplayUnits, 'pressureUnit'>): string {
    return units.pressureUnit === 'mb' ? `${Math.round(mb)} mb` : `${(mb / MB_PER_INHG).toFixed(2)} inHg`;
}

/* ─── Rain and snow ─── */

export function formatPrecipInches(inches: number, units: Pick<DisplayUnits, 'precipUnit'>, inchDecimals = 2): string {
    return units.precipUnit === 'mm' ? `${grouped(inches * MM_PER_INCH, inches * MM_PER_INCH < 10 ? 1 : 0)} mm` : `${inches.toFixed(inchDecimals)} in`;
}

/* ─── Time ─── */

export type ClockUnits = Pick<DisplayUnits, 'timeZone' | 'clockFormat'>;

/** The clock the timeline used before Settings had a choice, and the default for its pure helpers. */
export const UTC_CLOCK: ClockUnits = { timeZone: 'utc', clockFormat: '24h' };

/** The compact zone mark on rail labels: `Z` for UTC, nothing for local time (the main clock names the zone). */
export const zoneMark = (units: ClockUnits): string => (units.timeZone === 'utc' ? 'Z' : '');
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(units: ClockUnits, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const key = `${units.timeZone}|${units.clockFormat}|${JSON.stringify(options)}`;
    let format = formatters.get(key);
    if (!format) {
        format = new Intl.DateTimeFormat('en-US', {
            ...options,
            hourCycle: units.clockFormat === '24h' ? 'h23' : 'h12',
            timeZone: units.timeZone === 'utc' ? 'UTC' : undefined,
        });
        formatters.set(key, format);
    }
    return format;
}

/** The zone a clock is in: `UTC`, or the local abbreviation (`EST`). */
export function zoneLabel(ms: number, units: ClockUnits): string {
    if (units.timeZone === 'utc') return 'UTC';
    return formatter(units, { timeZoneName: 'short', hour: 'numeric' }).formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value ?? '';
}

/** `7:41 PM`, `19:41`, `00:41`; with `seconds`, `7:41:05 PM`. No zone. */
export function formatClockTime(ms: number, units: ClockUnits, seconds = false): string {
    return formatter(units, { hour: units.clockFormat === '24h' ? '2-digit' : 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }).format(ms);
}

/** A time with its zone: `7:41 PM EST`, `19:41 EST`, `00:41 UTC`. */
export function formatClock(ms: number, units: ClockUnits, seconds = false): string {
    return `${formatClockTime(ms, units, seconds)} ${zoneLabel(ms, units)}`;
}

/** An hour mark for a tick: `7 PM`, `19`, or `00 UTC` style without the zone. */
export function formatHourMark(ms: number, units: ClockUnits): string {
    return formatter(units, { hour: units.clockFormat === '24h' ? '2-digit' : 'numeric' }).format(ms);
}

/** The weekday the time falls on in the chosen zone, `Tue`. */
export function formatWeekday(ms: number, units: ClockUnits): string {
    return formatter(units, { weekday: 'short' }).format(ms);
}

/** The calendar day in the chosen zone, `2026-12-03`. */
export function formatDay(ms: number, units: ClockUnits): string {
    const parts = formatter(units, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms);
    const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
    return `${pick('year')}-${pick('month')}-${pick('day')}`;
}
