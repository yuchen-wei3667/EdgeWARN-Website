import { SLOT_MS, type TimelineRailSlot } from './slots.ts';
import { WEEKDAYS_SHORT } from '../../../../utils/helpers/format.ts';

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Width given to a forecast step with no neighbour to measure against. */
const LONE_STEP_MS = 60 * 60 * 1000;

/** One UTC day on the picker's day strip. */
interface PickerDay {
    /** UTC midnight, ms since epoch. */
    start: number;
    /** Has at least one frame that can be selected. */
    enabled: boolean;
}

export const dayStart = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

const selectable = (slot: TimelineRailSlot, lastIndex: number): slot is TimelineRailSlot & { frame: number } =>
    slot.frame !== null && slot.frame <= lastIndex;

/** Every UTC day from the first slot to the last. Days with nothing published yet are listed, but disabled. */
export function pickerDays(slots: readonly TimelineRailSlot[], lastIndex: number): PickerDay[] {
    if (slots.length === 0) return [];
    const live = new Set(slots.filter((slot) => selectable(slot, lastIndex)).map((slot) => dayStart(slot.time)));
    const days: PickerDay[] = [];
    for (let start = dayStart(slots[0].time); start <= slots[slots.length - 1].time; start += DAY_MS) {
        days.push({ start, enabled: live.has(start) });
    }
    return days;
}

/** Index of the day that holds `ms`, or -1. */
export const dayIndexOf = (days: readonly PickerDay[], ms: number): number => days.findIndex((day) => day.start === dayStart(ms));

/** A day pill reads "Tue 28". */
export function dayLabel(start: number): string {
    const date = new Date(start);
    return `${WEEKDAYS_SHORT[date.getUTCDay()]} ${date.getUTCDate()}`;
}

/** The same time of day on another day. */
export const sameClockOn = (ms: number, day: number): number => day + (ms - dayStart(ms));

/**
 * The selectable frame nearest to `ms` among the slots inside [from, to), or null. Observed slots are
 * 2-minute starts and forecast slots their valid time, so a pointer on the hour strip lands on the
 * closest frame in true time.
 */
export function frameNearTime(slots: readonly TimelineRailSlot[], lastIndex: number, ms: number, from: number, to: number): number | null {
    let best: number | null = null;
    let bestDistance = Infinity;
    for (const slot of slots) {
        if (!selectable(slot, lastIndex) || slot.time < from || slot.time >= to) continue;
        const distance = Math.abs(slot.time - ms);
        if (distance < bestDistance) { best = slot.frame; bestDistance = distance; }
    }
    return best;
}

/**
 * The time a slot covers on the hour strip: an observed slot is its 2 minutes; a forecast step is centred
 * on its valid time and as wide as the gap to its neighbour, so a 3-hourly step is three times an hourly one.
 */
export function slotRange(slots: readonly TimelineRailSlot[], index: number): [number, number] {
    const slot = slots[index];
    if (!slot.forecast) return [slot.time, slot.time + SLOT_MS];
    const before = slots[index - 1]?.forecast ? slot.time - slots[index - 1].time : null;
    const after = slots[index + 1]?.forecast ? slots[index + 1].time - slot.time : null;
    const gap = before ?? after ?? LONE_STEP_MS;
    return [slot.time - gap / 2, slot.time + gap / 2];
}
