import { parseTimestampUTC } from '@edgewarn/web-utils/time';

const MINUTE_MS = 60 * 1000;

/** Ticks the loop holds on the latest frame before wrapping to the first. */
export const DWELL_TICKS = 3;

/** Minutes, then hours and minutes: "12 min", "2 hr", "2 hr 5 min". */
function span(minutes: number): string {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

/**
 * Where `ts` sits against the newest observed frame: "Latest" on it, "12 min ago" before it, and
 * "+42 min" or "+3 hr" after it (a forecast hour). Measuring against the newest observed frame, not
 * the end of the list, keeps "now" reading as now with a model's forecast hours on.
 */
export function relativeLabel(ts: string, lastObservedTs: string): string {
    const time = parseTimestampUTC(ts)?.getTime();
    const latest = parseTimestampUTC(lastObservedTs)?.getTime();
    if (time === undefined || latest === undefined || ts === lastObservedTs) return 'Latest';
    const minutes = Math.max(1, Math.round(Math.abs(time - latest) / MINUTE_MS));
    return time < latest ? `${span(minutes)} ago` : `+${span(minutes)}`;
}

interface ClockOptions {
    /** IANA zone; the device's zone when left out. Tests pass one. */
    timeZone?: string;
    locale?: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(options: ClockOptions, hourOnly: boolean): Intl.DateTimeFormat {
    const key = `${options.locale ?? ''}|${options.timeZone ?? ''}|${hourOnly}`;
    let format = formatters.get(key);
    if (!format) {
        format = new Intl.DateTimeFormat(options.locale, {
            hour: 'numeric',
            ...(hourOnly ? {} : { minute: '2-digit' }),
            timeZoneName: 'short',
            timeZone: options.timeZone,
        });
        formatters.set(key, format);
    }
    return format;
}

/** The phone clock in local time: the large part ("9:18") and the small part ("AM CST"). */
export function localClock(ts: string | null, options: ClockOptions = {}): { time: string; zone: string } {
    const date = ts ? parseTimestampUTC(ts) : null;
    return date ? clockAt(date, options) : { time: '--:--', zone: '' };
}

function clockAt(date: Date, options: ClockOptions): { time: string; zone: string } {
    const parts = formatter(options, false).formatToParts(date);
    const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
    return {
        time: `${pick('hour')}:${pick('minute')}`,
        zone: [pick('dayPeriod'), pick('timeZoneName')].filter(Boolean).join(' '),
    };
}

/** A rail label: the local clock time for an observed frame ("9:10"), the hour for a forecast one ("10 AM"). */
export function railLabel(ms: number, forecast: boolean, options: ClockOptions = {}): string {
    const parts = formatter(options, forecast).formatToParts(new Date(ms));
    const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
    if (!forecast) return `${pick('hour')}:${pick('minute')}`;
    const period = pick('dayPeriod');
    return period ? `${pick('hour')} ${period}` : `${pick('hour').padStart(2, '0')}:00`;
}

/**
 * A radar scan's rail label: its own local time to the second ("9:10:28"), since SAILS scans can share a minute, with
 * "~" while the time is estimated. Zone offsets are whole minutes, so the UTC seconds are the local ones.
 */
export function scanRailLabel(ms: number, estimated: boolean, options: ClockOptions = {}): string {
    const seconds = String(new Date(ms).getUTCSeconds()).padStart(2, '0');
    return `${estimated ? '~' : ''}${railLabel(ms, false, options)}:${seconds}`;
}

/** The valid time in local time with its zone, for the forecast status sentence ("10:00 AM CST"). */
export function localValidTime(ms: number, options: ClockOptions = {}): string {
    const clock = clockAt(new Date(ms), options);
    return `${clock.time} ${clock.zone}`.trim();
}

/**
 * Which labels to draw: walking left to right, a label is kept only when its centre clears the
 * last kept one by `minGap`. Positions and the gap are in the same unit (pixels on screen).
 */
export function spacedLabels(candidates: ReadonlyArray<{ index: number; x: number }>, minGap: number): number[] {
    const kept: number[] = [];
    let last = -Infinity;
    for (const candidate of [...candidates].sort((a, b) => a.x - b.x)) {
        if (candidate.x - last < minGap) continue;
        kept.push(candidate.index);
        last = candidate.x;
    }
    return kept;
}

export type PlayState = 'play' | 'loading' | 'pause';

/** The play button has three states: Play, Loading (frames still coming in; a tap cancels), Pause. */
export function playState(isPlaying: boolean, isBuffering: boolean): PlayState {
    if (isBuffering) return 'loading';
    return isPlaying ? 'pause' : 'play';
}

export const PLAY_LABELS: Record<PlayState, string> = {
    play: 'Play radar loop',
    loading: 'Loading frames, tap to cancel',
    pause: 'Pause radar loop',
};

/**
 * Where a flick would come to rest, from its release velocity in px/s: an exponential decay, the
 * same projection scroll views use. `rate` near 1 coasts further.
 */
export function projectMomentum(velocity: number, rate = 0.995): number {
    return (velocity / 1000) * rate / (1 - rate);
}

/** Resistance past a boundary: the further the drag goes, the less the content follows. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
    if (dimension <= 0) return 0;
    return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** Velocity (px/s) from the last few pointer samples; zero if the finger rested before letting go. */
export function releaseVelocity(samples: ReadonlyArray<{ at: number; t: number }>, releasedAt: number, restMs = 80): number {
    if (samples.length < 2) return 0;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = last.t - first.t;
    if (dt <= 0 || releasedAt - last.t > restMs) return 0;
    return ((last.at - first.at) / dt) * 1000;
}

/** The index of the value nearest `target`. */
export function nearestIndex(values: readonly number[], target: number): number {
    let best = 0;
    let bestDistance = Infinity;
    values.forEach((value, index) => {
        const distance = Math.abs(value - target);
        if (distance < bestDistance) {
            best = index;
            bestDistance = distance;
        }
    });
    return best;
}

/** One playback tick: advance, hold on the latest frame for `DWELL_TICKS`, then wrap to the first. */
export function nextPlaybackIndex(index: number, total: number, dwell: number): { index: number; dwell: number } {
    if (total <= 0) return { index: 0, dwell: 0 };
    if (index < total - 1) return { index: Math.max(0, index + 1), dwell: 0 };
    if (dwell + 1 >= DWELL_TICKS) return { index: 0, dwell: 0 };
    return { index: total - 1, dwell: dwell + 1 };
}
