import type { ViewerStep } from '@/utils/models/viewerFrames';
import { leadLabel } from '@/utils/models/viewerFrames';
import type { ModeChipResult } from '../Map/ui/modeChip/modeChip';
import type { ForecastHour } from '../Map/ui/timeline/slots';
import { pad2 } from '@/utils/helpers/format';
import { formatClock, formatWeekday, UTC_CLOCK, type ClockUnits } from '@/utils/units/displayUnits';

/** The bar reuses the map timeline's forecast slot: a published step is drawn lit, an unpublished one striped. */
export interface StepCell {
    index: number;
    hour: ForecastHour;
    /** Width in the model's usual steps (`--tl-span`): 3 for the step after a 3-hour gap. */
    span: number;
    /** Carries a label; narrower slots label every k-th step so the labels never touch. */
    labelled: boolean;
    /** `F+024` */
    lead: string;
    /** `12Z` on the 3-hour marks, the day name at 00Z. */
    stamp: string | null;
    /** Set when a comparison draws this time from an earlier step (held) or between two steps (interpolated). */
    alignment?: 'held' | 'interpolated';
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** A slot is labelled when it is at least this many usual steps wide. */
const LABEL_MIN_SPAN = 0.75;
const STAMP_EVERY_HOURS = 3;

/**
 * One cell per step of the run. A cell's width is the time it covers, so a model whose steps thin out
 * (NBM: hourly to F048, then every 3 hours, then every 6) is drawn in true time.
 */
export function stepCells(steps: readonly ViewerStep[], usualStepMinutes: number): StepCell[] {
    return steps.map((step, index) => {
        const previous = index === 0 ? null : steps[index - 1];
        const span = previous ? (step.minutes - previous.minutes) / usualStepMinutes : 1;
        const labelled = index % Math.ceil(LABEL_MIN_SPAN / span) === 0;
        const date = new Date(step.validMs);
        const hour = date.getUTCHours();
        const stamp = labelled && date.getUTCMinutes() === 0 && hour % STAMP_EVERY_HOURS === 0
            ? (hour === 0 ? DAYS[date.getUTCDay()] : `${pad2(hour)}Z`)
            : null;
        return {
            index,
            hour: { time: step.validMs, minutes: step.minutes, published: step.published, span },
            span,
            labelled,
            lead: leadLabel(step.minutes),
            stamp,
        };
    });
}

/** The state a cell's segment is drawn in, as the map timeline's CSS names it. */
export function cellState(cell: StepCell, drawable: boolean): 'unpublished' | 'forecast-pending' | 'forecast-ready' {
    if (!cell.hour.published) return 'unpublished';
    return drawable ? 'forecast-ready' : 'forecast-pending';
}

/** The chip beside the clock: the model and run the frame comes from, in the map's forecast chip form. */
export function stepChip(label: string, initMs: number | null, minutes: number | null, validMs: number | null): ModeChipResult {
    const run = initMs === null ? null : `${pad2(new Date(initMs).getUTCHours())}Z run`;
    const text = [label, run].filter(Boolean).join(' ');
    return {
        mode: { kind: 'forecast', leadMinutes: minutes ?? 0, model: label, validMs },
        text,
        ariaText: minutes === null ? text : `${text}, ${leadLabel(minutes)}`,
        secondary: null,
    };
}

/** Valid time as the clock shows it: `Sun 2026-10-25` and `18:00Z`. */
export function clockText(validMs: number | null): { day: string; time: string } {
    if (validMs === null) return { day: '', time: '' };
    const date = new Date(validMs);
    const iso = date.toISOString();
    return { day: `${DAYS[date.getUTCDay()]} ${iso.slice(0, 10)}`, time: `${iso.slice(11, 16)}Z` };
}

/** The local time to show beside a UTC one, `2:00 PM EDT`, with its weekday when that is another day; '' when there is no clock. */
export function localTimeText(ms: number | null, clock: ClockUnits | null): string {
    if (ms === null || !clock) return '';
    const day = formatWeekday(ms, clock);
    return `${day === formatWeekday(ms, UTC_CLOCK) ? '' : `${day} `}${formatClock(ms, clock)}`;
}
