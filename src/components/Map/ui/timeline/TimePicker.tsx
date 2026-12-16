'use client';

import { useEffect, useMemo, useRef, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { DAY_MS, dayIndexOf, dayLabel, frameNearTime, pickerDays, sameClockOn, slotRange } from './dayPicker';
import { slotOfFrame, type TimelineRailSlot } from './slots';
import { useDragScroll } from './useDragScroll';
import styles from './TimelineBar.module.css';
import { pad2 } from '../../../../utils/helpers/format';
import { prefersReducedMotion } from '../../../../utils/helpers/dom';

interface TimePickerProps {
    slots: TimelineRailSlot[];
    /** How a slot is drawn: a `data-state` of the timeline CSS (ready, forecast-pending, unpublished...). */
    stateOf: (slot: TimelineRailSlot) => string;
    /** Extra drawing inside a slot's cell (the /models comparison alignment mark). */
    cellMark?: (slot: TimelineRailSlot) => ReactNode;
    currentIndex: number;
    /** The last frame that can be selected. */
    lastIndex: number;
    /** Valid time of the newest observed frame, drawn as a line on the hour strip. */
    nowTime: number | null;
    disabled: boolean;
    onSeek: (index: number) => void;
    /** Slider role, value and keys, the same as the scrolling tape carries. */
    sliderProps: HTMLAttributes<HTMLDivElement>;
}

/** The strip is left alone this long after it scrolls itself. */
const AUTO_HOLD_MS = 500;
/** After the user stops scrolling, the strip settles on the selected day. */
const SETTLE_MS = 160;
const HOUR_LABEL_EVERY = 3;
const percent = (ms: number, from: number) => `${((ms - from) / DAY_MS) * 100}%`;

/**
 * Picks a time of a model run in two steps: a day strip that scrolls and snaps, and below it that day's 24
 * hours. The map follows the day under the middle of the strip as it scrolls, and a press or drag on the
 * hour strip moves the cursor to the nearest frame under the pointer.
 */
export function TimePicker({ slots, stateOf, cellMark, currentIndex, lastIndex, nowTime, disabled, onSeek, sliderProps }: TimePickerProps) {
    const stripRef = useRef<HTMLDivElement>(null);
    const pillRefs = useRef<(HTMLButtonElement | null)[]>([]);
    const drag = useDragScroll();
    const autoRef = useRef(false);
    const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const userRef = useRef(false);
    const placedRef = useRef(false);

    const days = useMemo(() => pickerDays(slots, lastIndex), [slots, lastIndex]);
    const currentSlot = slotOfFrame(slots, currentIndex);
    const current = currentSlot >= 0 ? slots[currentSlot] : null;
    const selected = current ? dayIndexOf(days, current.time) : -1;
    const windowStart = selected >= 0 ? days[selected].start : null;
    const selectedRef = useRef(selected);
    useEffect(() => { selectedRef.current = selected; });

    /** Scroll the strip so a day's pill sits in the middle. */
    const centerDay = (index: number, smooth: boolean) => {
        const strip = stripRef.current;
        const pill = pillRefs.current[index];
        if (!strip || !pill) return;
        autoRef.current = true;
        if (autoTimer.current) clearTimeout(autoTimer.current);
        autoTimer.current = setTimeout(() => { autoRef.current = false; }, AUTO_HOLD_MS);
        const calm = !smooth || prefersReducedMotion();
        strip.scrollTo({ left: pill.offsetLeft + pill.offsetWidth / 2 - strip.clientWidth / 2, behavior: calm ? 'auto' : 'smooth' });
    };

    // Playback and the hour strip move the day; the strip follows. The first placement does not animate.
    useEffect(() => {
        if (selected < 0 || userRef.current) return;
        centerDay(selected, placedRef.current);
        placedRef.current = true;
    }, [selected, days.length]);

    useEffect(() => {
        const strip = stripRef.current;
        if (!strip) return;
        const done = () => { autoRef.current = false; };
        strip.addEventListener('scrollend', done);
        return () => strip.removeEventListener('scrollend', done);
    }, []);

    const goToDay = (index: number) => {
        if (!current) return;
        const { start } = days[index];
        const frame = frameNearTime(slots, lastIndex, sameClockOn(current.time, start), start, start + DAY_MS);
        if (frame !== null) onSeek(frame);
    };

    /** Back to the selected day once the strip is let go; a held press or finger keeps it where it is. */
    const settle = () => {
        if (stripRef.current?.matches(':active')) { settleTimer.current = setTimeout(settle, SETTLE_MS); return; }
        userRef.current = false;
        centerDay(selectedRef.current, true);
    };

    // The day under the middle of the strip is the selected day, live while it scrolls.
    const onScroll = () => {
        const strip = stripRef.current;
        if (autoRef.current || !strip) return;
        userRef.current = true;
        if (settleTimer.current) clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(settle, SETTLE_MS);
        if (disabled) return;
        const middle = strip.scrollLeft + strip.clientWidth / 2;
        let best = -1;
        let bestDistance = Infinity;
        days.forEach((day, index) => {
            const pill = pillRefs.current[index];
            if (!pill || !day.enabled) return;
            const distance = Math.abs(pill.offsetLeft + pill.offsetWidth / 2 - middle);
            if (distance < bestDistance) { best = index; bestDistance = distance; }
        });
        if (best >= 0 && best !== selected) goToDay(best);
    };

    const pickHour = (event: PointerEvent<HTMLDivElement>) => {
        if (windowStart === null || disabled) return;
        const box = event.currentTarget.getBoundingClientRect();
        const along = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
        const frame = frameNearTime(slots, lastIndex, windowStart + along * DAY_MS, windowStart, windowStart + DAY_MS);
        if (frame !== null) onSeek(frame);
    };
    const onHoursDown = (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pickHour(event);
    };
    const onHoursMove = (event: PointerEvent<HTMLDivElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pickHour(event);
    };

    const cells = useMemo(() => {
        if (windowStart === null) return [];
        return slots.flatMap((slot, index) => {
            if (slot.frame === null) return [];
            const [from, to] = slotRange(slots, index);
            if (to <= windowStart || from >= windowStart + DAY_MS) return [];
            return [{ slot, left: percent(from, windowStart), width: `${((to - from) / DAY_MS) * 100}%` }];
        });
    }, [slots, windowStart]);

    return (
        <div className={styles.picker} data-forecast={current?.forecast != null}>
            <div ref={stripRef} className={styles.days} role="tablist" aria-label="Day" onScroll={onScroll} {...drag.handlers}>
                {days.map((day, index) => (
                    <button
                        key={day.start}
                        ref={(node) => { pillRefs.current[index] = node; }}
                        type="button"
                        role="tab"
                        className={styles.day}
                        aria-selected={index === selected}
                        disabled={disabled || !day.enabled}
                        title={day.enabled ? undefined : 'Not published yet'}
                        onClick={() => { if (!drag.moved()) goToDay(index); }}
                    >
                        {dayLabel(day.start)}
                    </button>
                ))}
            </div>
            <div className={styles.hours} onPointerDown={onHoursDown} onPointerMove={onHoursMove} {...sliderProps}>
                {windowStart !== null && (
                    <>
                        {cells.map(({ slot, left, width }) => (
                            <span key={slot.time} className={styles.hourCell} data-state={stateOf(slot)} style={{ left, width }}>
                                {cellMark?.(slot)}
                            </span>
                        ))}
                        {Array.from({ length: DAY_MS / 3_600_000 / HOUR_LABEL_EVERY }, (_, k) => k * HOUR_LABEL_EVERY).map((hour) => (
                            <span key={hour} className={styles.hourTick} style={{ left: `${(hour / 24) * 100}%` }}>{pad2(hour)}Z</span>
                        ))}
                        {nowTime !== null && nowTime >= windowStart && nowTime < windowStart + DAY_MS && (
                            <span className={styles.hoursNow} style={{ left: percent(nowTime, windowStart) }}>NOW</span>
                        )}
                        {current && <span className={styles.hoursHead} style={{ left: percent(current.time, windowStart) }} aria-hidden />}
                    </>
                )}
            </div>
        </div>
    );
}
