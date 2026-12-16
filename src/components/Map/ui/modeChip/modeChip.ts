import { MODE_STALE_AFTER_MS } from '@/config/alerts';
import type { ReceivingKind } from '@edgewarn/web-utils/nexrad/feed';
import { SLOT_MS, formatSlotTime } from '../timeline/slots';
import type { ClockUnits } from '@/utils/units/displayUnits';

const MINUTE_MS = 60_000;
/** Ages up to this many minutes are read in minutes; longer ages in hours. */
const AGE_IN_MINUTES_MAX = 90;

/** A station in radar mode: its volumes not loaded yet, its receiving state, or the live or replayed volume. */
type RadarChipState ='loading' | 'live' | 'replay' | 'overdue' | 'offline' | 'error';

/** What the map is showing. The cursor's kind decides the word on the chip. */
export type MapMode =
    | { kind: 'live'; stale: boolean; validMs: number | null; ageMs: number | null }
    /** `archive`: the cursor is in an archive window (Archive mode), not just behind the newest frame. */
    | { kind: 'replay'; validMs: number | null; ageMs: number | null; archive?: boolean; loading?: boolean }
    | { kind: 'forecast'; leadMinutes: number; model: string | null; validMs: number | null }
    | { kind: 'radar'; stationId: string; state: RadarChipState; validMs: number | null; ageMs: number | null }
    | { kind: 'offline' };

/** Inputs the chip needs, from the timeline and the map layout. */
export interface ModeChipContext {
    connected: boolean;
    modelLabel: string | null;
    /** The NEXRAD station open in radar mode, or null. */
    stationId: string | null;
    /** The NWS alert snapshot time (`YYYYMMDD-HHMMSS`) when alerts are historical, else null. */
    alertsSnapshot: string | null;
    /** Archive mode: the hours the bar holds; null or absent on a live map. */
    archiveHours?: number | null;
    /** Archive mode: the window's frame lists are still loading. */
    archiveLoading?: boolean;
}

interface ModeChipInput extends ModeChipContext {
    nowMs: number | null;
    cursorMs: number | null;
    newestObservedMs: number | null;
    /** Minutes into the forecast when the cursor is on a forecast hour, else null. */
    forecastMinutes: number | null;
    /** Radar mode: the station's volume track has loaded (false while the bar is still on the frame grid). */
    volumeLoaded: boolean;
    /** Radar mode: the station's receiving state, the same one the Receiving card shows. */
    receivingKind: ReceivingKind | null;
    stationLive: boolean;
    alertsSnapshotMs: number | null;
    /** Settings › Units › Times and Clock; UTC on a 24-hour clock when not given. */
    clock?: ClockUnits;
}

/** Stale and live are different announcements, so each key stands for one state the chip can be in. */
export function announcementKey(mode: MapMode): string {
    if (mode.kind === 'live') return mode.stale ? 'liveStale' : 'live';
    if (mode.kind === 'radar') return `radar:${mode.state}`;
    if (mode.kind === 'replay' && mode.archive) return mode.loading ? 'archive:loading' : 'archive';
    return mode.kind;
}

interface AnnouncementStep {
    /** The key to remember for the next render. */
    seen: string | null;
    /** Text to put in the live region, or null to leave it alone. */
    announce: string | null;
}

/**
 * The first key seen is recorded silently (no announcement on mount). After that, a change of key
 * announces the chip's text once. A page that loads already stale says so on the first tick, because
 * the first render has no clock and reads as live.
 */
export function advanceAnnouncement(seen: string | null, key: string, text: string): AnnouncementStep {
    if (seen === null) return { seen: key, announce: null };
    if (key === seen) return { seen, announce: null };
    return { seen: key, announce: text };
}

const RADAR_STATE_BY_RECEIVING: Partial<Record<ReceivingKind, RadarChipState>> = {
    overdue: 'overdue',
    offline: 'offline',
    error: 'error',
};

const RADAR_STATE_WORD: Record<RadarChipState, string> = {
    loading: 'loading',
    live: 'live',
    replay: 'replay',
    overdue: 'overdue',
    offline: 'offline',
    error: 'unreachable',
};

/** A station's state, in order: not loaded yet, receiving problem, then live or replay. */
export function radarState(input: { volumeLoaded: boolean; receivingKind: ReceivingKind | null; stationLive: boolean }): RadarChipState {
    if (!input.volumeLoaded) return 'loading';
    const problem = input.receivingKind ? RADAR_STATE_BY_RECEIVING[input.receivingKind] : undefined;
    if (problem) return problem;
    return input.stationLive ? 'live' : 'replay';
}

export interface ModeChipResult {
    mode: MapMode;
    /** Visible text. The time of the frame is shown by the clock beside it, so it is not repeated here. */
    text: string;
    /** Plain-text equivalent with the frame time, for the live region and assistive technology. */
    ariaText: string;
    /** Secondary label (historical alerts), or null. */
    secondary: string | null;
}

/** Age in words: `now` under a minute, minutes up to 90, then hours. */
export function ageText(ageMs: number): string {
    const minutes = Math.floor(ageMs / MINUTE_MS);
    if (minutes < 1) return 'now';
    if (minutes <= AGE_IN_MINUTES_MAX) return `${minutes} min old`;
    return `${Math.floor(minutes / 60)} h old`;
}

/** Forecast lead as `+6 h`, or `+6 h 30 min` when the step is not on the hour. */
export function leadText(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `+${hours} h` : `+${hours} h ${rest} min`;
}

const spoken = (text: string) => text.replace(/ · /g, ', ');

export function buildModeChip(input: ModeChipInput): ModeChipResult {
    const archiveHours = input.archiveHours ?? null;
    // In archive mode every alert is historical, so the snapshot note says nothing new.
    const secondary = input.connected && archiveHours === null && input.alertsSnapshotMs !== null
        ? `Alerts: snapshot ${formatSlotTime(input.alertsSnapshotMs, input.clock)}`
        : null;
    if (!input.connected) return { mode: { kind: 'offline' }, text: 'Offline', ariaText: 'Offline', secondary: null };

    const { cursorMs, nowMs } = input;
    const ageMs = cursorMs !== null && nowMs !== null ? Math.max(0, nowMs - cursorMs) : null;
    const when = cursorMs !== null ? formatSlotTime(cursorMs, input.clock) : null;

    let mode: MapMode;
    let text: string;
    if (input.stationId !== null) {
        const state = radarState(input);
        mode = { kind: 'radar', stationId: input.stationId, state, validMs: cursorMs, ageMs };
        const age = state === 'live' && ageMs !== null ? ` · ${ageText(ageMs)}` : '';
        text = `${input.stationId} ${RADAR_STATE_WORD[state]}${age}`;
    } else if (input.forecastMinutes !== null) {
        mode = { kind: 'forecast', leadMinutes: input.forecastMinutes, model: input.modelLabel, validMs: cursorMs };
        text = `Forecast ${leadText(input.forecastMinutes)}${input.modelLabel ? ` · ${input.modelLabel}` : ''}`;
    } else if (archiveHours !== null) {
        // The window's last frame is its own newest, not now's: it is never "live".
        const loading = input.archiveLoading === true;
        mode = { kind: 'replay', validMs: cursorMs, ageMs, archive: true, loading };
        text = `${loading ? 'Loading archive' : 'Archive'} · ${archiveHours} h`;
    } else if (cursorMs !== null && input.newestObservedMs !== null && cursorMs >= input.newestObservedMs - SLOT_MS) {
        const stale = ageMs !== null && ageMs > MODE_STALE_AFTER_MS;
        mode = { kind: 'live', stale, validMs: cursorMs, ageMs };
        text = `${stale ? 'Stale' : 'Live'}${ageMs !== null ? ` · ${ageText(ageMs)}` : ''}`;
    } else {
        mode = { kind: 'replay', validMs: cursorMs, ageMs };
        text = `Replay${ageMs !== null ? ` · ${ageText(ageMs)}` : ''}`;
    }

    return {
        mode,
        text,
        ariaText: when ? `${spoken(text)}, ${when}` : spoken(text),
        secondary,
    };
}
