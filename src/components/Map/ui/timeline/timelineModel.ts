import { parseTimestampUTC } from '@edgewarn/web-utils/time';

/** `grid`: EdgeWARN frames on 2-minute slots. `scans`: one frame per scan of the chosen NEXRAD elevation (radar mode). */
type TimelineMode = 'grid' | 'scans';

interface TimelineModel {
    mode: TimelineMode;
    /** Observed frames: EdgeWARN timestamps, or the station's scan times (missing volumes included). */
    observed: string[];
    /** Observed frames, then forecast hours. */
    timestamps: string[];
    observedCount: number;
}

/**
 * Radar mode needs at least one scan; until the listing arrives the bar keeps the EdgeWARN grid, so entering
 * radar mode never leaves it empty.
 */
export function buildTimelineModel(input: {
    radarMode: boolean;
    edgewarn: string[];
    scanTimes: string[];
    forecastTimestamps: string[];
}): TimelineModel {
    const mode: TimelineMode = input.radarMode && input.scanTimes.length > 0 ? 'scans' : 'grid';
    const observed = mode === 'scans' ? input.scanTimes : input.edgewarn;
    return { mode, observed, timestamps: input.forecastTimestamps.length ? [...observed, ...input.forecastTimestamps] : observed, observedCount: observed.length };
}

/**
 * "Jump to latest": a new newest frame takes the cursor along only when the cursor was on the newest frame. A
 * frame someone paused on, scrubbed to, or opened from a shared link stays put; following them would pull the
 * time out from under the person looking at it.
 */
export function followsNewestFrame(input: {
    enabled: boolean;
    playing: boolean;
    cursorIndex: number;
    previous: { count: number; newest: string | null };
    newest: string | null;
}): boolean {
    const { previous, newest } = input;
    if (!input.enabled || input.playing || previous.newest === null || newest === null || newest <= previous.newest) return false;
    return input.cursorIndex === previous.count - 1;
}

/** Epoch ms of a frame timestamp, or null when it does not parse. */
export const timeOf = (ts: string): number | null => parseTimestampUTC(ts)?.getTime() ?? null;

/** Index of the timestamp nearest `target` (ties to the earlier), or -1 for an empty list or an unparsable target. */
export function nearestIndexByTime(timestamps: readonly string[], target: string | null): number {
    const t = target ? timeOf(target) : null;
    if (t === null) return -1;
    let best = -1;
    let gap = Infinity;
    timestamps.forEach((ts, i) => {
        const time = timeOf(ts);
        if (time === null) return;
        const d = Math.abs(time - t);
        if (d < gap) { best = i; gap = d; }
    });
    return best;
}

/**
 * Index of the latest timestamp at or before `target` in an ascending list, or -1 when every one is later or
 * the target does not parse. A cursor on a forecast step the timeline no longer has (another field, whose steps
 * are fewer) goes to the step just before it, never forward.
 */
export function indexAtOrBefore(timestamps: readonly string[], target: string | null): number {
    const t = target ? timeOf(target) : null;
    if (t === null) return -1;
    let best = -1;
    timestamps.forEach((ts, i) => {
        const time = timeOf(ts);
        if (time !== null && time <= t) best = i;
    });
    return best;
}

/**
 * The EdgeWARN frame that goes with a cursor time in radar mode: the nearest one, or null when none is within
 * `maxGapMs` (storm cells then show nothing for that step).
 */
export function edgewarnIndexFor(cursor: string | null, edgewarn: readonly string[], maxGapMs: number): number | null {
    const index = nearestIndexByTime(edgewarn, cursor);
    if (index < 0 || !cursor) return null;
    const gap = Math.abs((timeOf(edgewarn[index]) ?? Infinity) - (timeOf(cursor) ?? Infinity));
    return gap <= maxGapMs ? index : null;
}

/** Indices of the scans of `missing` volumes, which playback passes over without a dwell. */
export function missingIndices(scans: ReadonlyArray<{ kind: string }>): Set<number> {
    const out = new Set<number>();
    scans.forEach((s, i) => { if (s.kind === 'missing') out.add(i); });
    return out;
}
