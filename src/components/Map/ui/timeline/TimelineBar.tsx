'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, LoaderCircle, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { ArchivePicker } from '../../archive/ArchivePicker';
import { pageSpan, spanAtStart, spanReachesNow, type ArchiveSpan } from '../../archive/archiveModel';
import { useDismiss } from '@/hooks/useDismiss';
import { useShortcuts } from '../../keyboard/useShortcuts';
import type { Colormap } from '@/types';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { ModeChip, useNowMs } from '../modeChip/ModeChip';
import { buildModeChip, type ModeChipContext } from '../modeChip/modeChip';
import { trackEvent } from '@/utils/analytics';
import type { FrameStatus, TimelineLamp } from '../../hooks/useTimelineFrameStatus';
import type { NexradReceiving } from '../../hooks/useNexradFrameLog';
import { buildTimelineSlots, forecastSlotLayout, formatSlotTime, nearestFrame, slotOfFrame, type ForecastHour } from './slots';
import type { ReceivingState } from '@edgewarn/web-utils/nexrad/feed';
import type { NexradScan } from '@/utils/nexrad/scans';
import { buildScanSlots, scanAriaLabel, scanContext, scanSegmentState, scanStamp, volumeLabel, type ScanSlot } from './scanSlots';
import { TimelineLegendCard } from './TimelineLegendCard';
import { useDragScroll } from './useDragScroll';
import styles from './TimelineBar.module.css';
import { pad2 } from '@/utils/helpers/format';
import { useSettings } from '@/hooks/useSettings';
import { formatClock, formatDay, formatHourMark, formatWeekday, zoneLabel, zoneMark, UTC_CLOCK, type ClockUnits } from '@/utils/units/displayUnits';
import { prefersReducedMotion } from '@/utils/helpers/dom';

/** Forecast hours of the selected model run, shown after the observed frames. */
export interface TimelineForecast {
    /** Frames 0..observedCount-1 are observed; frame observedCount + k is `hours[k]`. */
    observedCount: number;
    hours: readonly ForecastHour[];
}

/** Radar mode: the bar is the scans of the chosen elevation, one segment each, grouped under their volume. */
export interface NexradScanTrack {
    /** Every scan, with missing volumes and the live volume's cuts still to come (drawn, not playable). */
    scans: readonly NexradScan[];
    /** The chosen elevation as shown (`0.5°`). */
    angleLabel: string | null;
    receiving: NexradReceiving | null;
    /** What the Receiving card says. */
    status: ReceivingState;
    /** The station's sweeps arrive whole (a TDWR, now), so its newest one is the live one: there is no volume to watch arriving. */
    newestIsLive: boolean;
}

type BarSlot = Omit<ScanSlot, 'scan' | 'groupStart' | 'groupSize'> & Partial<Pick<ScanSlot, 'scan' | 'groupStart' | 'groupSize'>>;

interface TimelineBarProps {
    /** Set in radar mode; `timestamps` then holds the playable scan times (missing volumes included), then forecast hours. */
    scanTrack?: NexradScanTrack | null;
    /** Observed frames, then one frame per forecast hour when `forecast` is set. */
    timestamps: string[];
    forecast?: TimelineForecast | null;
    currentIndex: number;
    isPlaying: boolean;
    /** Play was pressed and frames are still loading. */
    isBuffering: boolean;
    /** Frames that have every layer loaded. */
    framesReady: number;
    /** Step one frame forward once every layer has updated the current one. */
    onStepForward: () => void;
    /** A forward step is waiting for the current frame to finish updating. */
    stepQueued: boolean;
    /** Jump to a frame; stops playback. */
    onSeek: (index: number) => void;
    onTogglePlay: () => void;
    frameStatus: FrameStatus[];
    lamps: TimelineLamp[];
    colormap: Colormap | null;
    availableColormaps: Colormap[];
    colormapIndex: number;
    onColormapSelect: (index: number) => void;
    error?: string | null;
    /** A short, passing note (where a field switch moved the cursor). */
    notice?: string | null;
    /** Where the map mode chip reads its model, station and historical-alert values. */
    modeContext: ModeChipContext;
    /** The colour scale card. Hidden while disconnected, where the map shows its own legend. */
    showLegend?: boolean;
    /** Archive mode: the window on the bar, or null when live. */
    archive?: ArchiveSpan | null;
    /** Show a past window (the calendar button, G, and the edge pills). Absent: no archive controls. */
    onShowArchive?: (span: ArchiveSpan) => void;
    /** Leave the archive for the live feed (LIVE, N). */
    onGoLive?: () => void;
}

const PAGE_SLOTS = 15;
/**
 * How long scroll events are ignored after the bar scrolls itself. A smooth scroll is held until `scrollend`; the
 * timer is only the fallback for a browser without it. A hold that ended mid-animation read the passing slots as
 * scrubs, so Latest stopped short (172 of 180) and the cursor drifted back.
 */
const SMOOTH_HOLD_FALLBACK_MS = 1500;
const INSTANT_HOLD_MS = 80;
/** Moves of more slots than this jump instead of gliding: Latest, End and Earliest answer at once. */
const SMOOTH_MAX_SLOTS = 12;
/** The layer lamps stay up this long after the last scroll. */
const SCRUB_LAMPS_MS = 800;
/** Observed frames are labelled every this many minutes; forecast hours every this many hours. */
const OBSERVED_LABEL_MINUTES = 10;
const FORECAST_LABEL_HOURS = 3;
/** Hourly models read F06; the 15-minute products read F06h15. */
const stepLabel = (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `F${pad2(h)}` : `F${pad2(h)}h${pad2(m)}`;
};

/** The big clock and the day over it, in the zone and clock chosen in Settings › Units and time. */
function clockParts(ts: string | undefined, forecast: boolean, units: ClockUnits) {
    const date = ts ? parseTimestampUTC(ts) : null;
    if (!date) return { day: '', time: '' };
    const ms = date.getTime();
    const day = formatDay(ms, units);
    if (forecast) return { day: `${formatWeekday(ms, units)} ${day}`, time: formatClock(ms, units) };
    return { day, time: formatClock(ms, units, true) };
}

/**
 * The map timeline: a 2-minute rail that lights each frame once every time-based layer has loaded
 * it, the current playback controls, the colour scale card, and the layer lamps shown while playing.
 */
export function TimelineBar({
    scanTrack = null,
    timestamps,
    forecast = null,
    currentIndex,
    isPlaying,
    isBuffering,
    framesReady,
    onStepForward,
    stepQueued,
    onSeek,
    onTogglePlay,
    frameStatus,
    lamps,
    colormap,
    availableColormaps,
    colormapIndex,
    onColormapSelect,
    error,
    notice = null,
    modeContext,
    showLegend = true,
    archive = null,
    onShowArchive,
    onGoLive,
}: TimelineBarProps) {
    const { settings } = useSettings();
    const { timeZone, clockFormat } = settings;
    // An archive window is read in UTC, the zone its picker takes; Settings applies again on LIVE.
    const clockUnits = useMemo<ClockUnits>(() => (archive ? UTC_CLOCK : { timeZone, clockFormat }), [archive, timeZone, clockFormat]);
    // Offline, the bar keeps the frames it has: pause still works, nothing new starts or moves.
    const offline = !modeContext.connected;
    const scrollerRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const cellRefs = useRef<(HTMLSpanElement | null)[]>([]);
    const holdRef = useRef(false);
    const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // A hand on the bar ends the bar's own scroll there and then: what it shows from now on is the person's.
    const drag = useDragScroll({ onGrab: () => { holdRef.current = false; } });
    const fromScrollRef = useRef(false);
    const scrubTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [scrubbing, setScrubbing] = useState(false);
    const centeredRef = useRef(false);
    const observedCount = forecast ? forecast.observedCount : timestamps.length;
    const hours = useMemo(() => forecast?.hours ?? [], [forecast]);
    const scans = scanTrack?.scans ?? null;
    const slots = useMemo<BarSlot[]>(
        () => (scans ? buildScanSlots(scans, hours) : buildTimelineSlots(timestamps.slice(0, observedCount), hours)),
        [scans, timestamps, observedCount, hours],
    );
    const segmentStateOf = (scan: NexradScan, frame: number | null) =>
        scanSegmentState(scan, frame === null ? undefined : frameStatus[frame] ?? 'pending', scanTrack?.receiving ?? null);
    const hasForecast = hours.length > 0;
    const firstForecastSlot = slots.findIndex((slot) => slot.forecast !== null);
    // Unpublished hours cannot be selected: the last reachable frame is the last published one.
    const lastPublished = hours.reduce((last, hour, k) => (hour.published ? observedCount + k : last), observedCount - 1);
    const lastIndex = Math.min(timestamps.length - 1, lastPublished);
    const nowIndex = observedCount - 1;
    const currentSlot = slotOfFrame(slots, currentIndex);
    const currentHour = currentIndex >= observedCount ? hours[currentIndex - observedCount] ?? null : null;
    const nowSlot = slotOfFrame(slots, nowIndex);
    const currentScan = slots[currentSlot]?.scan ?? null;
    const clock = clockParts(timestamps[currentIndex], currentHour !== null, clockUnits);
    // Radar mode: the time is the scan's own (`~` while estimated); the line above says which scan of which volume it is.
    const day = currentScan ? scanContext(currentScan, scanTrack?.angleLabel ?? null, clockUnits) : clock.day;
    const time = currentScan && currentScan.kind !== 'missing'
        ? `${scanStamp(currentScan, clockUnits)} ${zoneLabel(currentScan.startMs, clockUnits)}` : clock.time;
    const nowMs = useNowMs();
    const modeChip = buildModeChip({
        ...modeContext,
        nowMs,
        cursorMs: timestampToMs(timestamps[currentIndex] ?? ''),
        newestObservedMs: timestampToMs(timestamps[(forecast ? forecast.observedCount : timestamps.length) - 1] ?? ''),
        forecastMinutes: currentHour?.minutes ?? null,
        volumeLoaded: scanTrack !== null,
        receivingKind: scanTrack ? scanTrack.status.kind : null,
        stationLive: !!currentScan && (scanTrack?.receiving?.volumeId === currentScan.volumeId || (!!scanTrack?.newestIsLive && currentIndex === nowIndex)),
        alertsSnapshotMs: modeContext.alertsSnapshot ? timestampToMs(modeContext.alertsSnapshot) : null,
        clock: clockUnits,
    });
    const loadedCount = lamps.filter((lamp) => lamp.ready).length;

    // The calendar popover. It works offline too: the archive does not need EdgeWARN Core.
    const [archiveOpen, setArchiveOpen] = useState(false);
    const archivePopRef = useRef<HTMLDivElement>(null);
    const calendarButtonRef = useRef<HTMLButtonElement>(null);
    const closeArchive = useCallback((reason: 'outside' | 'escape' | 'button') => {
        setArchiveOpen(false);
        if (reason !== 'outside') calendarButtonRef.current?.focus();
    }, []);
    useDismiss(archivePopRef, archiveOpen, closeArchive);
    useShortcuts({
        'timeline.archive': () => {
            if (!onShowArchive) return false;
            setArchiveOpen((open) => !open);
        },
    });
    const showArchive = (span: ArchiveSpan) => {
        setArchiveOpen(false);
        onShowArchive?.(span);
        trackEvent('map_archive_show', { hours: span.hours });
    };
    const archiveNowMs = nowMs ?? Date.now();

    const seekFrame = (index: number | null) => {
        if (offline || index === null || index < 0 || index === currentIndex) return;
        // Scrolling onto an unpublished hour snaps to the last published one.
        const target = Math.min(index, lastIndex);
        if (target !== currentIndex) onSeek(target);
    };

    /** Ignore scroll events for a moment: the bar moved itself and those are not the user. */
    const holdScroll = (ms: number) => {
        holdRef.current = true;
        if (holdTimer.current) clearTimeout(holdTimer.current);
        holdTimer.current = setTimeout(() => { holdRef.current = false; }, ms);
    };

    /** Scroll so the slot sits under the playhead: the track's left padding is the playhead offset. */
    const centerOn = (slot: number, smooth: boolean) => {
        const scroller = scrollerRef.current;
        const track = trackRef.current;
        const cell = cellRefs.current[slot];
        if (!scroller || !track || !cell) return;
        const pad = parseFloat(getComputedStyle(track).paddingLeft);
        // Reduced motion: the bar jumps, it never glides.
        if (smooth && prefersReducedMotion()) smooth = false;
        holdScroll(smooth ? SMOOTH_HOLD_FALLBACK_MS : INSTANT_HOLD_MS);
        scroller.scrollTo({ left: cell.offsetLeft + cell.offsetWidth / 2 - pad, behavior: smooth ? 'smooth' : 'auto' });
    };

    // Opens on the newest observed frame with the past trailing left; later changes follow the frame. A new elevation
    // rebuilds the tape: it jumps under the still playhead rather than sliding, since the key or click asked for it.
    const tapeRef = useRef(scanTrack?.angleLabel ?? null);
    const lastCenteredRef = useRef(-1);
    useEffect(() => {
        if (fromScrollRef.current) { fromScrollRef.current = false; lastCenteredRef.current = currentSlot; return; }
        if (currentSlot < 0) return;
        const tape = scanTrack?.angleLabel ?? null;
        const rebuilt = tape !== tapeRef.current;
        tapeRef.current = tape;
        const near = Math.abs(currentSlot - lastCenteredRef.current) <= SMOOTH_MAX_SLOTS;
        lastCenteredRef.current = currentSlot;
        centerOn(currentSlot, centeredRef.current && !isPlaying && !rebuilt && near);
        centeredRef.current = true;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- re-centres on a frame or tape change only; a play/pause toggle must not move the bar.
    }, [currentSlot, slots.length, scanTrack?.angleLabel]);

    useEffect(() => {
        const scroller = scrollerRef.current;
        if (!scroller) return;
        const settle = () => { holdRef.current = false; };
        scroller.addEventListener('scrollend', settle);
        return () => scroller.removeEventListener('scrollend', settle);
    }, []);

    const onScroll = () => {
        // Offline, scrolling the rail only moves the view; it never moves the cursor.
        if (holdRef.current || offline) return;
        const scroller = scrollerRef.current;
        const track = trackRef.current;
        if (!scroller || !track || slots.length === 0) return;
        // The slot under the playhead is the last one that starts at or before the scroll position.
        const pad = parseFloat(getComputedStyle(track).paddingLeft);
        let low = 0;
        let high = slots.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            if ((cellRefs.current[mid]?.offsetLeft ?? 0) - pad <= scroller.scrollLeft) low = mid;
            else high = mid - 1;
        }
        const frame = nearestFrame(slots, low);
        if (frame === null) return;
        const target = Math.min(frame, lastIndex);
        if (target === currentIndex) return;
        fromScrollRef.current = true;
        setScrubbing(true);
        if (scrubTimer.current) clearTimeout(scrubTimer.current);
        scrubTimer.current = setTimeout(() => setScrubbing(false), SCRUB_LAMPS_MS);
        onSeek(target);
        trackEvent('map_time_step', { direction: 'scrub' });
    };

    const onCellClick = (slot: number) => {
        // A cut still to come has no frame yet.
        if (drag.moved() || slots[slot]?.scan?.kind === 'expected') return;
        seekFrame(nearestFrame(slots, slot));
    };

    // Arrows, N and Space are not handled here: the map-wide shortcuts run them once, from anywhere, this slider included.
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const page = { PageDown: -PAGE_SLOTS, PageUp: PAGE_SLOTS }[event.key];
        if (page !== undefined) seekFrame(nearestFrame(slots, Math.min(slots.length - 1, Math.max(0, currentSlot + page))));
        else if (event.key === 'Home') seekFrame(0);
        else if (event.key === 'End') seekFrame(lastIndex);
        else return;
        event.preventDefault();
    };

    // Screen readers hear the state changes only: "Loading frames" when buffering starts and "Ready" when it finishes.
    // The count beside Play is visible text and stays out of the announcement, so progress is never read out.
    const [announcement, setAnnouncement] = useState('');
    const wasBufferingRef = useRef(false);
    useEffect(() => {
        const allFramesReady = framesReady >= timestamps.length;
        if (isBuffering) setAnnouncement(allFramesReady ? 'Loading layers' : 'Loading frames');
        // Buffering ends in playback only when the load completes (MapLayout hands over to isPlaying).
        // A cancel, or a drop on disconnect, leaves isPlaying false and clears the text, so the next load is announced again.
        else if (wasBufferingRef.current) setAnnouncement(isPlaying ? 'Ready' : '');
        wasBufferingRef.current = isBuffering;
    }, [isBuffering, isPlaying, framesReady, timestamps.length]);

    const controls = [
        ...(onShowArchive ? [{
            label: 'Go to a past time (G)', icon: CalendarDays, disabled: false, pressed: archiveOpen, expanded: archiveOpen,
            ref: calendarButtonRef, run: () => setArchiveOpen((open) => !open),
        }] : []),
        { label: 'Earliest', icon: SkipBack, disabled: offline || currentIndex <= 0, run: () => seekFrame(0) },
        { label: 'Back one frame', icon: ChevronLeft, disabled: offline || currentIndex <= 0, run: () => { trackEvent('map_time_step', { direction: 'back' }); seekFrame(currentIndex - 1); } },
        {
            label: isBuffering ? 'Stop loading frames' : isPlaying ? 'Pause' : 'Play',
            icon: isBuffering ? LoaderCircle : isPlaying ? Pause : Play,
            pressed: isPlaying || isBuffering,
            spin: isBuffering,
            disabled: offline && !isPlaying && !isBuffering,
            // The count uses framesReady / timestamps.length, the same list the buffering gate waits on, not playableCount.
            // Once every frame is in, the gate is waiting on layers, so the note says that instead of repeating the count.
            note: isBuffering ? (framesReady >= timestamps.length ? 'layers' : `${framesReady}/${timestamps.length}`) : null,
            run: () => { trackEvent(isPlaying || isBuffering ? 'map_playback_pause' : 'map_playback_play', { source: 'footer' }); onTogglePlay(); },
        },
        { label: stepQueued ? 'Waiting for layers to update' : 'Forward one frame', icon: ChevronRight, disabled: offline || currentIndex >= lastIndex, pressed: stepQueued, queued: stepQueued, run: () => { trackEvent('map_time_step', { direction: 'fwd' }); onStepForward(); } },
        archive && onGoLive
            ? { label: 'Back to live (N)', text: 'LIVE', disabled: false, run: () => { trackEvent('map_archive_live'); onGoLive(); } }
            : { label: 'Back to now (N)', text: 'NOW', disabled: offline || currentIndex === nowIndex, run: () => seekFrame(nowIndex) },
        { label: hasForecast ? 'Last published forecast hour (End)' : 'Latest', icon: SkipForward, disabled: offline || currentIndex >= lastIndex, run: () => seekFrame(lastIndex) },
    ];

    return (
        <div className={styles.root} data-mode={modeChip.mode.kind} data-archive={archive ? 'true' : undefined} data-loading={archive && modeContext.archiveLoading ? 'true' : undefined}
            aria-busy={archive && modeContext.archiveLoading ? true : undefined}>
            {archiveOpen && onShowArchive && (
                <div ref={archivePopRef}>
                    <ArchivePicker
                        variant="card"
                        span={archive}
                        nowMs={archiveNowMs}
                        onShow={showArchive}
                        onClose={() => closeArchive('button')}
                    />
                </div>
            )}
            {showLegend && (
                <TimelineLegendCard
                    colormap={colormap}
                    availableColormaps={availableColormaps}
                    selectedIndex={colormapIndex}
                    onSelect={onColormapSelect}
                />
            )}


            {lamps.length > 0 && (
                <div className={styles.tray} data-shown={isPlaying || isBuffering || scrubbing} aria-hidden={!(isPlaying || isBuffering || scrubbing)}>
                    {lamps.map((lamp) => (
                        <span key={lamp.id} className={styles.lamp} data-ready={lamp.ready} title={`${lamp.label}: ${lamp.ready ? 'loaded' : 'loading'}`}>
                            <span className={styles.lampDot} />
                            <span className={styles.lampLabel}>{lamp.label}</span>
                        </span>
                    ))}
                </div>
            )}

            <div className={styles.bar}>
                <div className={styles.clock} data-forecast={currentHour !== null} data-scans={scans ? 'true' : undefined}>
                    <span className={styles.clockDate}>{day}</span>
                    <span className={styles.clockRow}>
                        <span className={styles.clockTime}>{time}</span>
                        <ModeChip chip={modeChip} /></span>
                </div>

                {error && <span className={styles.error} role="status">{error}</span>}
                {/* Always mounted, so a new notice is announced; visually hidden (and out of the flex gap) while there is none. */}
                <span role="status" aria-atomic="true" className={!error && notice ? styles.notice : 'sr-only'}>{!error ? notice : null}</span>

                <div className={styles.viewport}>
                    <div
                        ref={scrollerRef}
                        className={styles.scroller}
                        role="slider"
                        tabIndex={0}
                        aria-label="Map time"
                        aria-valuemin={0}
                        aria-valuemax={Math.max(0, lastIndex)}
                        aria-valuenow={currentIndex}
                        aria-valuetext={`${currentHour ? `${formatWeekday(currentHour.time, clockUnits)} ${formatClock(currentHour.time, clockUnits)} forecast ${stepLabel(currentHour.minutes)}` : currentScan ? scanAriaLabel(currentScan, scanTrack?.angleLabel ?? null, segmentStateOf(currentScan, currentIndex), clockUnits) : time}, ${loadedCount} of ${lamps.length} layers loaded`}
                        onScroll={onScroll}
                        {...drag.handlers}
                        onKeyDown={onKeyDown}
                    >
                        <div ref={trackRef} className={styles.track} data-scans={scans ? 'true' : undefined}>
                            {slots.map((slot, i) => {
                                const scan = slot.scan ?? null;
                                const status = slot.frame === null ? null : frameStatus[slot.frame] ?? 'pending';
                                const state = scan
                                    ? segmentStateOf(scan, slot.frame)
                                    : slot.forecast
                                        ? (!slot.forecast.published ? 'unpublished' : status === 'ready' ? 'forecast-ready' : 'forecast-pending')
                                        : status ?? 'gap';
                                const date = new Date(slot.time);
                                const hour = clockUnits.timeZone === 'utc' ? date.getUTCHours() : date.getHours();
                                // A forecast slot is as wide as the time it covers, whatever the observed count.
                                const layout = slot.forecast ? forecastSlotLayout(slot.forecast, i - firstForecastSlot) : null;
                                const span = layout?.span ?? 1;
                                const labelled = layout?.labelled ?? true;
                                const stamp = scan
                                    ? scanStamp(scan, clockUnits)
                                    : slot.forecast
                                        ? (labelled && hour % FORECAST_LABEL_HOURS === 0 ? (hour === 0 ? formatWeekday(slot.time, clockUnits) : `${formatHourMark(slot.time, clockUnits)}${zoneMark(clockUnits)}`) : null)
                                        : (date.getUTCMinutes() % OBSERVED_LABEL_MINUTES === 0 ? formatSlotTime(slot.time, clockUnits) : null);
                                return (
                                    <span
                                        key={slot.time}
                                        ref={(node) => { cellRefs.current[i] = node; }}
                                        className={styles.segment}
                                        data-state={scan ? undefined : state}
                                        data-scan={scan ? 'true' : undefined}
                                        data-group-start={scan && slot.groupStart && i > 0 ? 'true' : undefined}
                                        data-forecast={slot.forecast !== null}
                                        style={slot.forecast ? ({ '--tl-span': span } as CSSProperties) : undefined}
                                        data-played={i <= currentSlot}
                                        data-current={i === currentSlot}
                                        data-now-edge={hasForecast && i === nowSlot + 1}
                                        onClick={() => onCellClick(i)}
                                        role={scan ? 'button' : undefined}
                                        aria-disabled={scan?.kind === 'expected' ? true : undefined}
                                        aria-label={scan ? scanAriaLabel(scan, scanTrack?.angleLabel ?? null, segmentStateOf(scan, slot.frame), clockUnits) : undefined}
                                    >
                                        {hasForecast && i === nowSlot + 1 && <span className={styles.nowLabel}>NOW</span>}
                                        {stamp && <span className={styles.stamp} data-forecast={slot.forecast !== null} data-dim={state === 'missing' || state === 'expected' ? 'true' : undefined}>{stamp}</span>}
                                        {slot.forecast && labelled && <span className={styles.hourLabel}>{stepLabel(slot.forecast.minutes)}</span>}
                                        {scan && <span className={styles.scanBody} data-state={state} aria-hidden />}
                                        {scan && <span className={styles.bracket} data-start={slot.groupStart ? 'true' : undefined} aria-hidden>
                                            {slot.groupStart && volumeLabel(scan.volumeId, slot.groupSize ?? 1, clockUnits)}
                                        </span>}
                                    </span>
                                );
                            })}
                        </div>
                    </div>
                    <span className={styles.playhead} data-forecast={currentHour !== null} aria-hidden />
                    {archive && onShowArchive && (
                        <>
                            {!spanAtStart(archive, archiveNowMs) && (
                                <button type="button" className={styles.edge} data-side="start" onClick={() => showArchive(pageSpan(archive, -1, archiveNowMs))}>
                                    ‹ {archive.hours} h earlier
                                </button>
                            )}
                            {!spanReachesNow(archive, archiveNowMs) && (
                                <button type="button" className={styles.edge} data-side="end" onClick={() => showArchive(pageSpan(archive, 1, archiveNowMs))}>
                                    {archive.hours} h later ›
                                </button>
                            )}
                        </>
                    )}
                </div>

                <div className={styles.controls}>
                    {controls.map((control, index) => {
                        const { label, disabled, run } = control;
                        const Icon = 'icon' in control ? control.icon : null;
                        const note = 'note' in control ? control.note : null;
                        return (
                            <Fragment key={index}>
                                <button
                                    type="button"
                                    className={Icon ? styles.control : `${styles.control} ${styles.controlText}`}
                                    aria-label={label}
                                    title={label}
                                    data-active={'pressed' in control ? control.pressed : undefined}
                                    data-queued={'queued' in control ? control.queued : undefined}
                                    disabled={disabled}
                                    onClick={run}
                                    ref={'ref' in control ? control.ref : undefined}
                                    aria-expanded={'expanded' in control ? control.expanded : undefined}
                                    // The calendar button toggles its popover itself; the popover's outside-press close must not see it.
                                    onPointerDown={'expanded' in control ? (event) => event.stopPropagation() : undefined}
                                >
                                    {Icon ? <Icon aria-hidden data-spin={'spin' in control ? control.spin : undefined} /> : control.text}
                                </button>
                                {note && <span className={styles.playStatus} aria-hidden="true">Loading {note}</span>}
                            </Fragment>
                        );
                    })}
                    {/* Always mounted, so each announcement is read; the text itself is set only on state changes. */}
                    <span role="status" aria-atomic="true" className="sr-only">{announcement}</span>
                </div>
            </div>
        </div>
    );
}
