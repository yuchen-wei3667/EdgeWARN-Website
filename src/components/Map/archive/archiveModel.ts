import { msToTimestamp, parseTimestampUTC } from '@edgewarn/web-utils/time';
import { fillTimelineGaps } from '../../../utils/helpers/timelineGaps.ts';
import { clampToRange } from '../../../utils/helpers/math.ts';
import { SLOT_MS } from '../ui/timeline/slots.ts';
import { DAY_MS } from '../ui/timeline/dayPicker.ts';

/** The oldest time the map can go back to: every archive the map reads (MRMS from Oct 2020) covers it. */
export const ARCHIVE_START_MS = Date.UTC(2021, 0, 1);
/** Hours the bar can hold in archive mode. */
export const ARCHIVE_WINDOWS_H = [1, 3, 6, 12] as const;
export type ArchiveHours = (typeof ARCHIVE_WINDOWS_H)[number];
export const DEFAULT_ARCHIVE_HOURS: ArchiveHours = 6;

const HOUR_MS = 3_600_000;

/** What archive mode shows: a window of `hours` centred on `centerMs`. */
export interface ArchiveSpan {
    centerMs: number;
    hours: ArchiveHours;
}

export const isArchiveHours = (value: number): value is ArchiveHours => (ARCHIVE_WINDOWS_H as readonly number[]).includes(value);

const toSlot = (ms: number): number => Math.floor(ms / SLOT_MS) * SLOT_MS;

/** A time inside the archive: from 1 Jan 2021 to now, on the 2-minute grid. */
export const clampArchiveTime = (ms: number, nowMs: number): number => toSlot(clampToRange(ms, ARCHIVE_START_MS, nowMs));

/**
 * The frames' first and last times for a span: `hours` around the centre, shifted to stay inside the archive
 * (a window at 1 Jan 2021 starts there, one near now ends at now) so it always holds `hours` of frames.
 */
export function archiveWindow(span: ArchiveSpan, nowMs: number): { fromMs: number; toMs: number } {
    const length = span.hours * HOUR_MS;
    const end = toSlot(nowMs);
    const from = toSlot(clampToRange(span.centerMs - length / 2, ARCHIVE_START_MS, end - length));
    return { fromMs: from, toMs: Math.min(end, from + length) };
}

/** The window's frames on the timeline's 2-minute grid, as `YYYYMMDD-HHMMSS`. */
export function archiveTimestamps(span: ArchiveSpan, nowMs: number): string[] {
    const { fromMs, toMs } = archiveWindow(span, nowMs);
    return fillTimelineGaps([msToTimestamp(fromMs), msToTimestamp(toMs)]);
}

/** The span one window earlier (-1) or later (1), its centre kept inside the archive. */
export function pageSpan(span: ArchiveSpan, direction: -1 | 1, nowMs: number): ArchiveSpan {
    return { ...span, centerMs: clampArchiveTime(span.centerMs + direction * span.hours * HOUR_MS, nowMs) };
}

/** The window reaches the newest frame: paging later has nowhere to go and LIVE takes over. */
export const spanReachesNow = (span: ArchiveSpan, nowMs: number): boolean => archiveWindow(span, nowMs).toMs >= toSlot(nowMs);

/** The window starts at 1 Jan 2021. */
export const spanAtStart = (span: ArchiveSpan, nowMs: number): boolean => archiveWindow(span, nowMs).fromMs <= ARCHIVE_START_MS;

/** One cell of the calendar: a day of the month, or a blank before the 1st so weeks start on Sunday. */
interface CalendarDay {
    /** UTC midnight; null for a blank. */
    start: number | null;
    day: number;
    /** Outside the archive (before 1 Jan 2021 or after today). */
    disabled: boolean;
}

/** The days of a UTC month for the calendar grid, led by blanks so the 1st falls on its weekday. */
export function calendarMonth(year: number, month: number, nowMs: number): CalendarDay[] {
    const first = Date.UTC(year, month, 1);
    const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const blanks: CalendarDay[] = Array.from({ length: new Date(first).getUTCDay() }, () => ({ start: null, day: 0, disabled: true }));
    const days = Array.from({ length }, (_, index) => {
        const start = first + index * DAY_MS;
        return { start, day: index + 1, disabled: start + DAY_MS <= ARCHIVE_START_MS || start > nowMs };
    });
    return [...blanks, ...days];
}

/** Months the calendar can show, oldest first, as `{ year, month }`. */
export function calendarMonths(nowMs: number): Array<{ year: number; month: number }> {
    const now = new Date(nowMs);
    const out: Array<{ year: number; month: number }> = [];
    for (let year = 2021; year <= now.getUTCFullYear(); year++) {
        const last = year === now.getUTCFullYear() ? now.getUTCMonth() : 11;
        for (let month = 0; month <= last; month++) out.push({ year, month });
    }
    return out;
}

/** A link's `archive=` centre, inside the archive, or null when it does not parse. */
export function parseArchiveCenter(stamp: string | null, nowMs: number): number | null {
    const ms = stamp ? parseTimestampUTC(stamp)?.getTime() ?? null : null;
    return ms === null || !Number.isFinite(ms) ? null : clampArchiveTime(ms, nowMs);
}
