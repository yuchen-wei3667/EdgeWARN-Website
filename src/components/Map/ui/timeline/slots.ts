import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { formatClockTime, UTC_CLOCK, zoneMark, type ClockUnits } from '@/utils/units/displayUnits';

const MINUTE_MS = 60 * 1000;
export const SLOT_MS = 2 * MINUTE_MS;

interface TimelineSlot {
    /** Start of the slot, ms since epoch. */
    time: number;
    /** Newest frame inside the slot, or null for a gap in the data. */
    frame: number | null;
}

/** Lay the frames on a fixed 2-minute grid from the first frame's slot to the last frame's slot. */
export function buildSlots(timestamps: string[]): TimelineSlot[] {
    const times = timestamps.map((ts) => parseTimestampUTC(ts)?.getTime() ?? null);
    const known = times.filter((t): t is number => t !== null);
    if (known.length === 0) return [];
    const first = Math.floor(Math.min(...known) / SLOT_MS) * SLOT_MS;
    const last = Math.floor(Math.max(...known) / SLOT_MS) * SLOT_MS;

    const slots: TimelineSlot[] = [];
    for (let time = first; time <= last; time += SLOT_MS) slots.push({ time, frame: null });
    times.forEach((time, index) => {
        if (time === null) return;
        const slot = slots[Math.floor((time - first) / SLOT_MS)];
        const held = slot.frame === null ? null : times[slot.frame];
        if (held === null || held === undefined || time >= held) slot.frame = index;
    });
    return slots;
}

/** Slot that holds `frame`, or -1. */
export function slotOfFrame(slots: TimelineSlot[], frame: number): number {
    return slots.findIndex((slot) => slot.frame === frame);
}

/** The frame in the slot nearest to `slotIndex` that has one. */
export function nearestFrame(slots: TimelineSlot[], slotIndex: number): number | null {
    for (let offset = 0; offset < slots.length; offset++) {
        const after = slots[slotIndex + offset];
        if (after && after.frame !== null) return after.frame;
        const before = slots[slotIndex - offset];
        if (before && before.frame !== null) return before.frame;
    }
    return null;
}

/** A slot's time, `23:40Z`; with settings, in their zone and clock (`7:40 PM`). */
export const formatSlotTime = (time: number, units: ClockUnits = UTC_CLOCK): string => formatClockTime(time, units) + zoneMark(units);

/** One forecast step is drawn as wide as this many 2-minute slots, until forecast would pass half the bar. */
export const FORECAST_HOUR_SLOTS = 3;
/**
 * A step is never narrower than one observed slot per step of its model's usual spacing. The bar
 * scrolls under a fixed playhead, so forecast never has to fit in half of it.
 */
const MIN_FORECAST_STEP_SLOTS = 1;

/** One forecast step of the selected run, after the newest observed frame. */
export interface ForecastHour {
    /** Valid time, ms since epoch. */
    time: number;
    /** Minutes since the cycle. The slot's label and its publication check both read it. */
    minutes: number;
    /** Published on S3 yet; unpublished steps are drawn striped and cannot be selected. */
    published: boolean;
    /**
     * How many of the model's usual steps this one covers: the minutes since the previous step of the
     * same list over the usual spacing. 1 for every step of an hourly or 15-minute model, 3 for the
     * step after a 3-hour gap. The slot is drawn that many times as wide (true time).
     */
    span: number;
}

/**
 * Forecast steps of a run that are valid after `afterMs`, up to the run's last step.
 *
 * Without `run.steps` the steps are evenly spaced `stepMinutes` apart from the cycle (hourly models; the
 * 15-minute products every 15 minutes). With it they are exactly those valid times, so a model whose
 * steps thin out lists hourly slots, then 3-hourly ones. `fieldSteps` narrows the list to the steps the
 * active field has (a field published less often than the run), and spans are measured along the
 * narrowed list. An unpublished step still gets a striped slot when it falls on the hour.
 */
export function buildForecastHours(
    run: { initMs: number; maxSteps: number; published: number; stepMinutes?: number; steps?: readonly number[] } | null,
    afterMs: number,
    stepIndex?: (minutes: number) => number,
    fieldSteps?: readonly number[] | null,
): ForecastHour[] {
    if (!run) return [];
    const stepMinutes = run.stepMinutes ?? 60;
    const list = fieldSteps ?? run.steps ?? Array.from({ length: Math.floor(run.maxSteps * 60 / stepMinutes) + 1 }, (_, k) => k * stepMinutes);
    const out: ForecastHour[] = [];
    list.forEach((minutes, k) => {
        const time = run.initMs + minutes * 60_000;
        if (time <= afterMs) return;
        const index = stepIndex ? stepIndex(minutes) : minutes / 60;
        if (index < 0) return;
        const published = index < run.published;
        // An unpublished step is still worth a striped slot on the hour, so the bar shows how far the
        // run is expected to reach; the quarter-hours in between would just crowd it.
        if (!published && minutes % 60 !== 0) return;
        const span = k === 0 ? 1 : (minutes - list[k - 1]) / stepMinutes;
        out.push({ time, minutes, published, span });
    });
    return out;
}

/**
 * Width of one usual forecast step in 2-minute slots: FORECAST_HOUR_SLOTS, or less so forecast fills at
 * most half the bar, but never under MIN_FORECAST_STEP_SLOTS. `totalSpan` is the forecast's length in
 * usual steps (their count, when every step is the usual one apart).
 */
export function forecastHourWeight(observedSlots: number, totalSpan: number): number {
    return totalSpan === 0 ? 0 : Math.max(MIN_FORECAST_STEP_SLOTS, Math.min(FORECAST_HOUR_SLOTS, observedSlots / totalSpan));
}

/** The relative width of each forecast slot: the usual step's width times how many usual steps it spans. */
export function forecastSlotWeights(observedSlots: number, forecast: readonly ForecastHour[]): number[] {
    const unit = forecastHourWeight(observedSlots, forecast.reduce((sum, hour) => sum + hour.span, 0));
    return forecast.map((hour) => unit * hour.span);
}

/**
 * A forecast slot draws its own label only when it is at least this many usual-step widths wide
 * (one hourly slot is 1). Narrower slots label every k-th step so the labels never touch.
 */
const FORECAST_LABEL_MIN_SPAN = 0.75;

/**
 * How a forecast slot is drawn: `span` is its width in usual steps (`--tl-span`), straight from the
 * step's own span so it does not depend on how many observed slots there are; `labelled` is whether
 * it carries a label, `offset` being its position among the forecast slots.
 */
export function forecastSlotLayout(hour: ForecastHour, offset: number): { span: number; labelled: boolean } {
    return { span: hour.span, labelled: offset % Math.ceil(FORECAST_LABEL_MIN_SPAN / hour.span) === 0 };
}

export interface TimelineRailSlot extends TimelineSlot {
    /** Relative width (observed slots are 1). */
    weight: number;
    forecast: ForecastHour | null;
}

/**
 * The observed 2-minute slots, then one slot per forecast hour. Forecast frame indices continue after
 * the observed frames (frame `observedCount + k` is forecast hour k).
 */
export function buildTimelineSlots(observed: string[], forecast: readonly ForecastHour[]): TimelineRailSlot[] {
    const obs = buildSlots(observed).map((slot) => ({ ...slot, weight: 1, forecast: null }));
    const weights = forecastSlotWeights(obs.length, forecast);
    return [...obs, ...forecast.map((hour, k) => ({ time: hour.time, frame: observed.length + k, weight: weights[k], forecast: hour }))];
}
