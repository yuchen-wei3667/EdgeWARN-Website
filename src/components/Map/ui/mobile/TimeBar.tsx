'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { CalendarDays, Pause, Play, X } from 'lucide-react';
import type { Colormap } from '@/types';
import { trackEvent } from '@/utils/analytics';
import type { FrameStatus } from '../../hooks/useTimelineFrameStatus';
import { buildTimelineSlots, forecastSlotLayout, nearestFrame, slotOfFrame, type TimelineRailSlot } from '../timeline/slots';
import { buildScanSlots, scanSegmentState, type ScanSlot } from '../timeline/scanSlots';
import type { NexradScanTrack, TimelineForecast } from '../timeline/TimelineBar';
import { ColorScaleKey } from './ColorScaleKey';
import {
    PLAY_LABELS,
    localClock,
    nearestIndex,
    playState,
    projectMomentum,
    railLabel,
    relativeLabel,
    scanRailLabel,
    releaseVelocity,
    rubberband,
    spacedLabels,
    type PlayState,
} from './timeline';
import styles from './mobileMap.module.css';

const ARCHIVE_CLOCK = { timeZone: 'UTC' };
import { rootFontSizePx } from '@/utils/helpers/dom';

const PAGE_STEP = 5;
/** Movement (px) under which a press counts as a tap on a frame. */
const TAP_SLOP = 6;
/** Pointer samples kept for the release velocity. */
const SAMPLES = 5;
const OBSERVED_LABEL_MINUTES = 10;

type RailSlot = TimelineRailSlot & Partial<Pick<ScanSlot, 'scan' | 'groupStart'>>;

/** Everything the bar and the collapsed pill show. */
export interface TimeBarProps {
    /** Observed frames (or a station's scans of one elevation), then forecast hours. */
    timestamps: string[];
    forecast: TimelineForecast | null;
    scanTrack: NexradScanTrack | null;
    /** The last frame playback and seeking can reach (the last published forecast hour). */
    lastIndex: number;
    currentIndex: number;
    isPlaying: boolean;
    /** Play was pressed and frames are still loading. */
    isBuffering: boolean;
    framesReady: number;
    frameStatus: FrameStatus[];
    connected: boolean;
    /** Jump to a frame; the caller stops playback. */
    onSeek: (index: number) => void;
    onTogglePlay: () => void;
    colormap: Colormap | null;
    /** Archive mode: the hours the bar holds; null when live. */
    archiveHours?: number | null;
    /** Archive mode: the window's frame lists are still loading. */
    archiveLoading?: boolean;
    /** Open the archive picker (the sheet's Archive panel). Absent: no calendar button. */
    onOpenArchive?: () => void;
    /** Leave the archive for the live feed. */
    onGoLive?: () => void;
}

/** What the clock and the mode chip say about the frame under the playhead. */
export function useClockState({ timestamps, forecast, currentIndex, isPlaying, isBuffering, framesReady, connected, archiveHours = null, archiveLoading = false }: Pick<TimeBarProps, 'timestamps' | 'forecast' | 'currentIndex' | 'isPlaying' | 'isBuffering' | 'framesReady' | 'connected' | 'archiveHours' | 'archiveLoading'>) {
    const total = timestamps.length;
    const observedCount = forecast ? forecast.observedCount : total;
    const latestObserved = Math.max(0, observedCount - 1);
    const index = Math.min(Math.max(0, currentIndex), Math.max(0, total - 1));
    const ts = timestamps[index] ?? null;
    // An archive window is read in UTC, the zone its picker takes.
    const clock = localClock(ts, archiveHours !== null ? ARCHIVE_CLOCK : {});
    const state = playState(isPlaying, isBuffering);
    const inForecast = index >= observedCount;
    const relative = ts && timestamps[latestObserved] ? relativeLabel(ts, timestamps[latestObserved]) : 'No radar frames yet';

    let kind: 'live' | 'past' | 'forecast' | 'loading' | 'offline';
    let mode: string;
    if (state === 'loading') {
        kind = 'loading';
        mode = framesReady >= total ? 'Loading layers' : `Loading ${framesReady}/${total}`;
    } else if (!connected) {
        kind = 'offline';
        mode = 'Offline';
    } else if (!ts) {
        kind = 'past';
        mode = relative;
    } else if (archiveHours !== null) {
        // An archive window's last frame is not now: the mode says archive, as desktop's chip does.
        kind = archiveLoading ? 'loading' : 'past';
        mode = `${archiveLoading ? 'Loading archive' : 'Archive'} · ${archiveHours} h`;
    } else if (index === latestObserved) {
        kind = 'live';
        mode = 'Live';
    } else {
        kind = inForecast ? 'forecast' : 'past';
        mode = relative;
    }
    return {
        clock,
        state,
        kind,
        mode,
        progress: total > 0 ? Math.min(1, framesReady / total) : 0,
        isLatest: index === latestObserved,
        latestObserved,
        hasFrames: total > 0,
        valueText: ts ? `${clock.time} ${clock.zone}, ${state === 'loading' ? `loading ${framesReady} of ${total}` : relative}` : relative,
    };
}

interface PlayButtonProps {
    state: PlayState;
    /** Share of frames in, for the Loading ring. */
    progress: number;
    disabled: boolean;
    onClick: () => void;
}

/** Play, Loading (ring; a tap cancels), Pause. */
export function PlayButton({ state, progress, disabled, onClick }: PlayButtonProps) {
    const Icon = state === 'pause' ? Pause : state === 'loading' ? X : Play;
    return (
        <button
            type="button"
            className={styles.play}
            data-state={state}
            style={{ '--mm-progress': progress } as CSSProperties}
            onClick={() => {
                trackEvent(state === 'play' ? 'map_playback_play' : 'map_playback_pause', { source: 'mobile' });
                onClick();
            }}
            disabled={disabled}
            aria-label={PLAY_LABELS[state]}
        >
            <Icon aria-hidden="true" fill={state === 'loading' ? 'none' : 'currentColor'} strokeWidth={state === 'loading' ? 2 : 0} />
        </button>
    );
}

interface DragState {
    pointerId: number;
    startX: number;
    startOffset: number;
    offset: number;
    moved: boolean;
    samples: Array<{ at: number; t: number }>;
}

/**
 * The phone time bar in one row, after desktop's TimelineBar: play, the clock over the mode chip,
 * the frame tape with the colour key under it, and Now. The tape slides under a fixed playhead.
 * Dragging tracks the finger 1:1 and settles on the frame nearest where the flick would stop.
 */
export function TimeBar(props: TimeBarProps) {
    const { timestamps, forecast, scanTrack, lastIndex, currentIndex, frameStatus, connected, onSeek, onTogglePlay, colormap } = props;
    const view = useClockState(props);
    const clockOptions = props.archiveHours != null ? ARCHIVE_CLOCK : {};
    const observedCount = forecast ? forecast.observedCount : timestamps.length;
    const hours = useMemo(() => forecast?.hours ?? [], [forecast]);
    const scans = scanTrack?.scans ?? null;
    // Radar mode: the same scan tape as desktop, without the volume labels (the cells are too small for them).
    const slots = useMemo<RailSlot[]>(
        () => (scans ? buildScanSlots(scans, hours) : buildTimelineSlots(timestamps.slice(0, observedCount), hours)),
        [scans, timestamps, observedCount, hours],
    );
    const firstForecastSlot = slots.findIndex(slot => slot.forecast !== null);
    const currentSlot = slotOfFrame(slots, currentIndex);
    const lastSlot = Math.max(0, slotOfFrame(slots, lastIndex));

    const railRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const cellRefs = useRef<(HTMLSpanElement | null)[]>([]);
    const labelRefs = useRef<(HTMLElement | null)[]>([]);
    const centers = useRef<number[]>([]);
    const placedRef = useRef(false);
    const dragRef = useRef<DragState | null>(null);
    const [dragging, setDragging] = useState(false);
    const [labelled, setLabelled] = useState<ReadonlySet<number>>(new Set());

    // Label candidates: observed frames on the 10-minute mark, every forecast hour that carries a label, every scan.
    const candidates = useMemo(() => slots.map((slot, i) => {
        if (slot.scan) return slot.scan.kind !== 'missing';
        if (slot.forecast) return forecastSlotLayout(slot.forecast, i - firstForecastSlot).labelled;
        return new Date(slot.time).getUTCMinutes() % OBSERVED_LABEL_MINUTES === 0;
    }), [slots, firstForecastSlot]);

    /** Move the tape so `offset` (px) sits under the playhead, and drop labels the rail edges would clip. */
    const place = useCallback((offset: number, settle: boolean) => {
        const track = trackRef.current;
        const rail = railRef.current;
        if (!track || !rail) return;
        track.classList.toggle(styles.settle, settle);
        track.style.transform = `translateX(${offset}px)`;
        const head = track.offsetLeft;
        const width = rail.clientWidth;
        labelRefs.current.forEach((label, i) => {
            if (!label) return;
            const x = head + offset + (centers.current[i] ?? 0);
            const half = label.offsetWidth / 2;
            label.hidden = x - half < 0 || x + half > width;
        });
    }, []);

    // Measure the cells once laid out; pick labels by on-screen spacing (the --mm-label-gap token).
    useLayoutEffect(() => {
        centers.current = cellRefs.current.slice(0, slots.length).map(cell => (cell ? cell.offsetLeft + cell.offsetWidth / 2 : 0));
        const rail = railRef.current;
        if (!rail) return;
        const rootPx = rootFontSizePx();
        const gap = parseFloat(getComputedStyle(rail).getPropertyValue('--mm-label-gap')) * rootPx || 0;
        const picks = spacedLabels(candidates.flatMap((on, index) => (on ? [{ index, x: centers.current[index] }] : [])), gap);
        setLabelled(new Set(picks));
    }, [slots, candidates]);

    // Follow the frame (playback, Now, keyboard). A drag places the tape itself. A new elevation rebuilds the tape,
    // which then jumps under the playhead instead of gliding.
    const tapeRef = useRef(scanTrack?.angleLabel ?? null);
    useLayoutEffect(() => {
        if (dragRef.current?.moved || currentSlot < 0) return;
        const tape = scanTrack?.angleLabel ?? null;
        const rebuilt = tape !== tapeRef.current;
        tapeRef.current = tape;
        place(-(centers.current[currentSlot] ?? 0), placedRef.current && !rebuilt);
        placedRef.current = true;
    }, [currentSlot, labelled, place, scanTrack?.angleLabel]);

    useEffect(() => {
        const rail = railRef.current;
        if (!rail || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            if (!dragRef.current && currentSlot >= 0) place(-(centers.current[currentSlot] ?? 0), false);
        });
        observer.observe(rail);
        return () => observer.disconnect();
    }, [currentSlot, place]);

    const frameAtOffset = (offset: number) => {
        const slot = Math.min(lastSlot, nearestIndex(centers.current, -offset));
        const frame = nearestFrame(slots, slot);
        return frame === null ? null : Math.min(frame, lastIndex);
    };

    const seek = (frame: number | null) => {
        if (!connected || frame === null || frame < 0) return;
        if (frame !== currentIndex) onSeek(Math.min(frame, lastIndex));
    };

    const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
        event.stopPropagation();
        // One finger drives the tape; a second touch while it moves is ignored.
        if (dragRef.current || event.button !== 0 || slots.length === 0) return;
        const track = trackRef.current;
        if (!track) return;
        // Catch the tape where it is, even mid-settle.
        const offset = new DOMMatrix(getComputedStyle(track).transform).m41;
        track.classList.remove(styles.settle);
        track.style.transform = `translateX(${offset}px)`;
        dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startOffset: offset, offset, moved: false, samples: [{ at: event.clientX, t: event.timeStamp }] };
        event.currentTarget.setPointerCapture(event.pointerId);
        if (props.isPlaying) onSeek(currentIndex);
    };

    const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const dx = event.clientX - drag.startX;
        if (!drag.moved && Math.abs(dx) < TAP_SLOP) return;
        if (!drag.moved) {
            drag.moved = true;
            setDragging(true);
        }
        const high = -(centers.current[0] ?? 0);
        const low = -(centers.current[lastSlot] ?? 0);
        const width = railRef.current?.clientWidth ?? 0;
        let offset = drag.startOffset + dx;
        if (offset > high) offset = high + rubberband(offset - high, width);
        if (offset < low) offset = low - rubberband(low - offset, width);
        drag.offset = offset;
        drag.samples.push({ at: event.clientX, t: event.timeStamp });
        if (drag.samples.length > SAMPLES) drag.samples.shift();
        place(offset, false);
        seek(frameAtOffset(offset));
    };

    const endDrag = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        dragRef.current = null;
        setDragging(false);
        let target: number | null = currentIndex;
        if (!cancelled && drag.moved) {
            const projected = drag.offset + projectMomentum(releaseVelocity(drag.samples, event.timeStamp));
            target = frameAtOffset(projected);
            trackEvent('map_time_step', { direction: 'scrub' });
        } else if (!cancelled) {
            // A tap: jump to the frame under the finger.
            const hit = document.elementsFromPoint(event.clientX, event.clientY)
                .find((element): element is HTMLElement => element instanceof HTMLElement && element.dataset.slot !== undefined);
            if (hit) {
                target = nearestFrame(slots, Number(hit.dataset.slot));
                if (target !== null && target !== currentIndex) trackEvent('map_time_step', { direction: 'scrub' });
            }
        }
        seek(target);
        const slot = target === null ? currentSlot : slotOfFrame(slots, Math.min(target, lastIndex));
        if (slot >= 0) place(-(centers.current[slot] ?? 0), true);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const targets: Record<string, number> = {
            ArrowLeft: currentIndex - 1,
            ArrowDown: currentIndex - 1,
            ArrowRight: currentIndex + 1,
            ArrowUp: currentIndex + 1,
            PageDown: currentIndex - PAGE_STEP,
            PageUp: currentIndex + PAGE_STEP,
            Home: 0,
            End: lastIndex,
        };
        if (!(event.key in targets) || slots.length === 0) return;
        event.preventDefault();
        // The map page also steps frames on arrow keys; don't step twice.
        event.stopPropagation();
        seek(Math.min(lastIndex, Math.max(0, targets[event.key])));
    };

    const goLatest = () => {
        trackEvent('map_time_step', { direction: 'latest' });
        seek(view.latestObserved);
    };

    return (
        <div className={styles.row} data-archive={props.archiveHours != null ? 'true' : undefined}>
            <PlayButton state={view.state} progress={view.progress} disabled={!view.hasFrames || (!connected && view.state === 'play')} onClick={onTogglePlay} />

            <div className={styles.clock}>
                <span className={styles.clockTime}>
                    {view.clock.time}
                    {view.clock.zone && <span className={styles.clockZone}>{view.clock.zone}</span>}
                </span>
                <span className={styles.mode} data-kind={view.kind}>{view.mode}</span>
            </div>

            <div className={styles.railCol}>
                <div
                    ref={railRef}
                    className={`${styles.rail} ${dragging ? styles.dragging : ''}`}
                    role="slider"
                    tabIndex={0}
                    aria-label="Radar time"
                    aria-valuemin={0}
                    aria-valuemax={Math.max(0, lastIndex)}
                    aria-valuenow={currentIndex}
                    aria-valuetext={view.valueText}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={event => endDrag(event, false)}
                    onPointerCancel={event => endDrag(event, true)}
                    onTouchStart={event => event.stopPropagation()}
                    onWheel={event => event.stopPropagation()}
                    onKeyDown={onKeyDown}
                >
                    <div ref={trackRef} className={styles.track}>
                        {slots.map((slot, i) => {
                            const scan = slot.scan ?? null;
                            const status = slot.frame === null ? null : frameStatus[slot.frame] ?? 'pending';
                            const state = scan
                                ? scanSegmentState(scan, status ?? undefined, scanTrack?.receiving ?? null)
                                : slot.forecast
                                    ? (!slot.forecast.published ? 'unpublished' : status ?? 'pending')
                                    : status ?? 'gap';
                            return (
                                <span
                                    key={`${slot.time}-${i}`}
                                    ref={node => { cellRefs.current[i] = node; }}
                                    className={styles.cell}
                                    data-slot={i}
                                    data-state={state}
                                    data-scan={scan ? 'true' : undefined}
                                    data-group-start={scan && slot.groupStart && i > 0 ? 'true' : undefined}
                                    data-forecast={slot.forecast !== null}
                                    data-played={i <= currentSlot}
                                    data-current={i === currentSlot}
                                    style={slot.forecast ? ({ '--mm-span': slot.forecast.span } as CSSProperties) : undefined}
                                >
                                    {labelled.has(i) && (
                                        <i ref={node => { labelRefs.current[i] = node; }} className={styles.label}>
                                            {slot.scan
                                                ? scanRailLabel(slot.scan.startMs, slot.scan.timeSource === 'estimate', clockOptions)
                                                : railLabel(slot.time, slot.forecast !== null, clockOptions)}
                                        </i>
                                    )}
                                </span>
                            );
                        })}
                    </div>
                    <span className={styles.playhead} aria-hidden="true" />
                </div>
                {colormap && <ColorScaleKey colormap={colormap} />}
            </div>

            {props.onOpenArchive && (
                <button type="button" className={styles.now} onClick={props.onOpenArchive} aria-label="Go to a past time">
                    <CalendarDays aria-hidden />
                </button>
            )}
            {props.archiveHours != null && props.onGoLive ? (
                <button type="button" className={styles.now} onClick={props.onGoLive} aria-label="Back to live">
                    Live
                </button>
            ) : (
                <button
                    type="button"
                    className={styles.now}
                    onClick={goLatest}
                    disabled={!view.hasFrames || view.isLatest || !connected}
                    aria-label="Go to the latest frame"
                >
                    Now
                </button>
            )}
        </div>
    );
}
