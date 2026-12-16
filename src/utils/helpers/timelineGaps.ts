import { ExpiringSet } from './expiringMap.ts';
import { parseTimestampUTC, msToTimestamp } from '@edgewarn/web-utils/time';

const MINUTE_MS = 60 * 1000;
/** Timeline step. EdgeWARN frames further apart than `GAP_MS` get frames added between them. */
const TIMELINE_STEP_MS = 2 * MINUTE_MS;
/** A little over one step, so a few seconds of jitter in EdgeWARN's cadence is not a gap. */
const GAP_MS = TIMELINE_STEP_MS + 30 * 1000;
/** Furthest an EdgeWARN frame can be from a time and still go with it (storm cells beside a NEXRAD volume). */
export const EDGEWARN_MAX_FRAME_GAP_MS = GAP_MS;

// Frames added to fill gaps. EdgeWARN has nothing for them (no storm cells), but MRMS and GOES do.
const filledFrames = new ExpiringSet<string>();

/** True for a frame added to fill a gap in EdgeWARN's timeline. */
export function isFilledFrame(ts: string): boolean {
    return filledFrames.has(ts);
}

/**
 * EdgeWARN's frames, sorted, with a frame every 2 minutes added inside any longer gap so the
 * NOAA layers still play through it.
 */
export function fillTimelineGaps(timestamps: readonly string[]): string[] {
    const sorted = [...new Set(timestamps)].sort();
    const out: string[] = [];
    let previous: number | null = null;
    for (const ts of sorted) {
        const time = parseTimestampUTC(ts)?.getTime() ?? null;
        if (time !== null && previous !== null && time - previous > GAP_MS) {
            for (let t = previous + TIMELINE_STEP_MS; time - t >= TIMELINE_STEP_MS / 2; t += TIMELINE_STEP_MS) {
                const filled = msToTimestamp(t);
                filledFrames.add(filled);
                out.push(filled);
            }
        }
        out.push(ts);
        if (time !== null) previous = time;
    }
    return out;
}
