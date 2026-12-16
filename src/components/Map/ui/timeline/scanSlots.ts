import { timestampToMs } from '@edgewarn/web-utils/time';
import type { NexradScan } from '@/utils/nexrad/scans';
import { forecastSlotWeights } from './slots';
import type { ForecastHour, TimelineRailSlot } from './slots';
import { formatClockTime, UTC_CLOCK, zoneMark, type ClockUnits } from '@/utils/units/displayUnits';

/** One scan on the bar (radar mode), or a forecast hour after them. */
export interface ScanSlot extends TimelineRailSlot {
    scan: NexradScan | null;
    /** The first scan of its volume: the bar leaves a wider gap before it and puts the volume's label under it. */
    groupStart: boolean;
    /** Scans of the volume on the bar (the label is dropped when it would only repeat a lone scan's minute). */
    groupSize: number;
}

/**
 * One segment per scan, all the same width, then one per forecast hour. Scans still to come (`expected`) are drawn
 * but have no frame; the others' frame indices match `buildTimelineModel` (the playable scans, then forecast hours).
 */
export function buildScanSlots(scans: readonly NexradScan[], forecast: readonly ForecastHour[]): ScanSlot[] {
    const sizes = new Map<string, number>();
    for (const s of scans) sizes.set(s.volumeId, (sizes.get(s.volumeId) ?? 0) + 1);
    let frame = 0;
    const slots: ScanSlot[] = scans.map((scan, i) => ({
        time: scan.startMs,
        frame: scan.kind === 'expected' ? null : frame++,
        weight: 1,
        forecast: null,
        scan,
        groupStart: i === 0 || scans[i - 1].volumeId !== scan.volumeId,
        groupSize: sizes.get(scan.volumeId) ?? 1,
    }));
    const weights = forecastSlotWeights(slots.length, forecast);
    return [...slots, ...forecast.map((hour, k) => ({
        time: hour.time, frame: frame + k, weight: weights[k], forecast: hour, scan: null, groupStart: k === 0, groupSize: 1,
    }))];
}

type ScanSegmentState = 'missing' | 'expected' | 'receiving' | 'ready' | 'partial' | 'pending';

/** How far along a scan is: the frame's load state, or what the station is doing with it. */
export function scanSegmentState(
    scan: NexradScan,
    frame: 'ready' | 'partial' | 'pending' | undefined,
    receiving: { volumeId: string; elevationId: number; fraction: number } | null,
): ScanSegmentState {
    if (scan.kind === 'missing' || scan.kind === 'expected') return scan.kind;
    if (receiving && receiving.volumeId === scan.volumeId && receiving.elevationId === scan.elevationId && receiving.fraction < 1) return 'receiving';
    return frame ?? 'pending';
}

/** Times follow Settings › Units › Times and Clock; UTC on a 24-hour clock when no settings are given. */
const clock = (ms: number, seconds: boolean, units: ClockUnits) => formatClockTime(ms, units, seconds);

/** The segment's stamp: its own scan time, `~` when estimated (not decoded, or not taken yet). */
export const scanStamp = (scan: NexradScan, units: ClockUnits = UTC_CLOCK): string =>
    scan.kind === 'missing' ? 'no data' : `${scan.timeSource === 'estimate' ? '~' : ''}${clock(scan.startMs, true, units)}`;

const volumeClock = (volumeId: string, units: ClockUnits) => clock(timestampToMs(volumeId) ?? 0, false, units);

/** The volume label under a group's bracket. */
export const volumeLabel = (volumeId: string, size: number, units: ClockUnits = UTC_CLOCK): string =>
    `${size > 1 ? 'vol ' : ''}${volumeClock(volumeId, units)}${zoneMark(units)}`;

const STATE_WORDS: Record<ScanSegmentState, string> = {
    missing: 'no volume', expected: 'not scanned yet', receiving: 'arriving', ready: 'loaded', partial: 'loading', pending: 'not loaded',
};

/** What a screen reader hears for one segment: time, elevation, which scan of the volume, and its state. */
export function scanAriaLabel(scan: NexradScan, angleLabel: string | null, state: ScanSegmentState, units: ClockUnits = UTC_CLOCK): string {
    const time = `${scan.timeSource === 'estimate' ? 'about ' : ''}${clock(scan.startMs, true, units)}${zoneMark(units)}`;
    const repeat = scan.count > 1 ? `, scan ${scan.occurrence + 1} of ${scan.count}` : '';
    return `${time}${angleLabel ? `, ${angleLabel}` : ''}${repeat}, ${STATE_WORDS[state]}`;
}

/**
 * The line over the clock in radar mode: `0.5° scan 2 of 4 · vol 12:42Z`. The clock under it carries the scan's own
 * time and the mode chip beside it how long ago that was.
 */
export function scanContext(scan: NexradScan, angleLabel: string | null, units: ClockUnits = UTC_CLOCK): string {
    if (scan.kind === 'missing') return `No volume · near ${volumeClock(scan.volumeId, units)}${zoneMark(units)}`;
    const what = [angleLabel, scan.count > 1 ? `scan ${scan.occurrence + 1} of ${scan.count}` : null].filter(Boolean).join(' ');
    return `${what ? `${what} · ` : ''}vol ${volumeClock(scan.volumeId, units)}${zoneMark(units)}`;
}
