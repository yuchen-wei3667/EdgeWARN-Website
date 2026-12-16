'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Segmented } from '@/components/UI/Controls/Segmented';
import { pad2, WEEKDAYS_SHORT } from '@/utils/helpers/format';
import { dayStart } from '../ui/timeline/dayPicker';
import {
    ARCHIVE_WINDOWS_H, calendarMonth, calendarMonths, clampArchiveTime, DEFAULT_ARCHIVE_HOURS,
    type ArchiveHours, type ArchiveSpan,
} from './archiveModel';
import styles from '../ui/timeline/TimelineBar.module.css';

const MINUTE_MS = 60_000;
const MONTH_NAME = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const DAY_NAME = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const WINDOW_OPTIONS = ARCHIVE_WINDOWS_H.map((hours) => ({ value: String(hours), label: `${hours} h` }));

interface ArchivePickerProps {
    /** The window on screen; the picker opens on its day, time and length. Null opens on today. */
    span: ArchiveSpan | null;
    /** The newest time the calendar offers; read when the picker opens if not given. */
    nowMs?: number;
    onShow: (span: ArchiveSpan) => void;
    /** The desktop popover has a close button; the phone sheet has its own. */
    onClose?: () => void;
    /** `card`: floats over the timeline's controls. `panel`: fills the phone sheet. */
    variant: 'card' | 'panel';
}

/** "Go to a past time": a month calendar from January 2021, the UTC time, and how many hours the bar holds. */
export function ArchivePicker({ span, nowMs: givenNowMs, onShow, onClose, variant }: ArchivePickerProps) {
    // Fixed while the picker is open, so the calendar does not shift under the pointer.
    const [nowMs] = useState(() => givenNowMs ?? Date.now());
    const startMs = span?.centerMs ?? clampArchiveTime(nowMs, nowMs);
    const start = new Date(startMs);
    const [view, setView] = useState({ year: start.getUTCFullYear(), month: start.getUTCMonth() });
    const [day, setDay] = useState(dayStart(startMs));
    const [time, setTime] = useState(`${pad2(start.getUTCHours())}:${pad2(start.getUTCMinutes())}`);
    const [hours, setHours] = useState<ArchiveHours>(span?.hours ?? DEFAULT_ARCHIVE_HOURS);

    const months = useMemo(() => calendarMonths(nowMs), [nowMs]);
    const years = useMemo(() => [...new Set(months.map((m) => m.year))], [months]);
    const viewIndex = months.findIndex((m) => m.year === view.year && m.month === view.month);
    const days = useMemo(() => calendarMonth(view.year, view.month, nowMs), [view, nowMs]);
    const [hh, mm] = time.split(':').map(Number);
    const pickedMs = day + (Number.isFinite(hh) ? hh : 0) * 60 * MINUTE_MS + (Number.isFinite(mm) ? mm : 0) * MINUTE_MS;
    const pickedLabel = `${DAY_NAME.format(day)}, ${time} UTC`;

    // Keep the selected day in the viewed month, preserving its number where the month has it.
    const selectView = (next: { year: number; month: number }) => {
        setView(next);
        setDay((currentDay) => {
            const dayOfMonth = new Date(currentDay).getUTCDate();
            const available = calendarMonth(next.year, next.month, nowMs).filter((cell) => cell.start !== null && !cell.disabled);
            const chosen = available.find((cell) => cell.day === dayOfMonth) ?? available[available.length - 1];
            return chosen && chosen.start !== null ? chosen.start : currentDay;
        });
    };
    const step = (by: -1 | 1) => {
        const next = months[viewIndex + by];
        if (next) selectView(next);
    };
    // A year without the month on screen (this year, a later month) opens on its last month that has data.
    const setYear = (year: number) => {
        const inYear = months.filter((m) => m.year === year);
        const next = inYear.find((m) => m.month === view.month) ?? inYear[inYear.length - 1];
        if (next) selectView(next);
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        onShow({ centerMs: clampArchiveTime(pickedMs, nowMs), hours });
    };

    return (
        <form
            className={variant === 'card' ? `${styles.card} ${styles.archiveCard}` : `${styles.tokens} ${styles.archivePanel}`}
            role={variant === 'card' ? 'dialog' : undefined}
            aria-label="Go to a past time"
            onSubmit={submit}
        >
            <div className={styles.archiveHead}>
                <h2 className={styles.archiveTitle}>Go to a past time</h2>
                {onClose && (
                    <button type="button" className={styles.control} aria-label="Close" onClick={onClose}><X aria-hidden /></button>
                )}
            </div>

            <div className={styles.archiveMonth}>
                <button type="button" className={styles.control} aria-label="Previous month" disabled={viewIndex <= 0} onClick={() => step(-1)}>
                    <ChevronLeft aria-hidden />
                </button>
                <select className={styles.archiveSelect} aria-label="Month" value={view.month}
                    onChange={(event) => selectView({ year: view.year, month: Number(event.target.value) })}>
                    {months.filter((m) => m.year === view.year).map((m) => (
                        <option key={m.month} value={m.month}>{MONTH_NAME.format(Date.UTC(m.year, m.month, 1))}</option>
                    ))}
                </select>
                <select className={styles.archiveSelect} aria-label="Year" value={view.year} onChange={(event) => setYear(Number(event.target.value))}>
                    {years.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
                <button type="button" className={styles.control} aria-label="Next month" disabled={viewIndex >= months.length - 1} onClick={() => step(1)}>
                    <ChevronRight aria-hidden />
                </button>
            </div>

            <div className={styles.archiveGrid} role="group" aria-label={`${MONTH_NAME.format(Date.UTC(view.year, view.month, 1))} ${view.year}`}>
                {WEEKDAYS_SHORT.map((name) => <span key={name} className={styles.archiveWeekday} aria-hidden>{name.slice(0, 2)}</span>)}
                {days.map((cell, index) => (cell.start === null
                    ? <span key={`blank-${index}`} aria-hidden />
                    : (
                        <button
                            key={cell.start}
                            type="button"
                            className={styles.day}
                            aria-pressed={cell.start === day}
                            aria-label={DAY_NAME.format(cell.start)}
                            disabled={cell.disabled}
                            onClick={() => setDay(cell.start as number)}
                        >
                            {cell.day}
                        </button>
                    )))}
            </div>

            <div className={styles.archiveRow}>
                <label htmlFor={`archive-time-${variant}`} className={styles.archiveLabel}>Time (UTC)</label>
                <input
                    id={`archive-time-${variant}`}
                    className={styles.archiveTime}
                    type="time"
                    value={time}
                    required
                    onChange={(event) => setTime(event.target.value || '00:00')}
                />
            </div>

            <span className={styles.archiveLabel} aria-hidden>Hours on the bar</span>
            <Segmented
                label="Hours on the bar"
                value={String(hours)}
                options={WINDOW_OPTIONS}
                onChange={(value) => setHours(Number(value) as ArchiveHours)}
                classNames={{ group: styles.archiveSegmented, option: styles.archiveSegment }}
            />

            <p className={styles.archiveNote}>
                Archive starts 1 Jan 2021. Radar, satellite and lightning load from NOAA; warnings and reports from IEM.
            </p>

            <button type="submit" className={styles.archiveGo}>Show {pickedLabel}</button>
        </form>
    );
}
