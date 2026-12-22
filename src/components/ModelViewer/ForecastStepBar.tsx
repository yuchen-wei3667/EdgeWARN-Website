'use client';

import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { Colormap } from '@/types';
import { ModeChip } from '../Map/ui/modeChip/ModeChip';
import type { ModeChipResult } from '../Map/ui/modeChip/modeChip';
import { TimelineLegendCard, type LegendLine } from '../Map/ui/timeline/TimelineLegendCard';
import type { TimelineRailSlot } from '../Map/ui/timeline/slots';
import { TimePicker } from '../Map/ui/timeline/TimePicker';
import styles from '../Map/ui/timeline/TimelineBar.module.css';
import type { ClockUnits } from '@/utils/units/displayUnits';
import { cellState, clockText, localTimeText, type StepCell } from './forecastStepBar';
import viewerStyles from './ModelViewer.module.css';

interface ForecastStepBarProps {
    cells: readonly StepCell[];
    /** The step on the playhead, or -1 while there is no run. */
    index: number;
    /** Steps that have drawn on the map, by cell index. */
    isDrawable: (cell: StepCell) => boolean;
    isPlaying: boolean;
    /** The last step that is published; later ones cannot be selected. */
    lastPublished: number;
    chip: ModeChipResult;
    /** Valid time of the step on the playhead. */
    validMs: number | null;
    /** Why the step cannot be shown, when it cannot. */
    statusText: string | null;
    onSeek: (index: number) => void;
    onStep: (direction: 1 | -1) => void;
    onTogglePlay: () => void;
    colormap: Colormap | null;
    /** Every colour scale on screen (a panel's field and its filled layers), to switch the legend between; `colormap` alone when absent. */
    legends?: readonly Colormap[];
    /** Contour lines on screen, listed under the scale. */
    lines?: readonly LegendLine[];
    /** Why Play is off (a comparison that is too heavy to animate); the button stays focusable and says so. */
    playBlocked?: string | null;
    /** Anchored above the controls: the heads-up before a comparison animates. */
    headsUp?: ReactNode;
    /** Shows the valid time in this clock too, beside UTC. */
    localClock?: ClockUnits | null;
    /** Leaves out the colour-scale card, for a page with no field on a map. */
    hideLegend?: boolean;
}

const PAGE_CELLS = 12;

/**
 * The `/models` bottom bar: the map timeline's day and hour picker, indexed by forecast step. The day strip
 * scrolls and snaps; the hour strip draws a step as wide as the time it covers, so a model that thins out
 * after a point (hourly, then 3-hourly) is drawn in true time.
 */
export function ForecastStepBar({
    cells, index, isDrawable, isPlaying, lastPublished, chip, validMs, statusText, onSeek, onStep, onTogglePlay, colormap, legends, lines, playBlocked = null, headsUp = null, localClock = null, hideLegend = false,
}:ForecastStepBarProps) {
    const { day, time } = clockText(validMs);
    const local = localTimeText(validMs, localClock);
    // The picker reads timeline slots; a step is one forecast slot whose frame is its index.
    const slots = useMemo<TimelineRailSlot[]>(
        () => cells.map((cell) => ({ time: cell.hour.time, frame: cell.index, weight: cell.span, forecast: cell.hour })),
        [cells],
    );

    const seek = (target: number) => {
        const next = Math.min(Math.max(0, target), lastPublished);
        if (next !== index && lastPublished >= 0) onSeek(next);
    };

    // Arrows and Space are the page-wide shortcuts, which run once from anywhere, this slider included.
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'PageDown') seek(index - PAGE_CELLS);
        else if (event.key === 'PageUp') seek(index + PAGE_CELLS);
        else if (event.key === 'Home') seek(0);
        else if (event.key === 'End') seek(lastPublished);
        else return;
        event.preventDefault();
    };

    // The legend shows the scale picked from those on screen, the panel's own until another is picked.
    const scales = legends ?? (colormap ? [colormap] : []);
    const [picked, setPicked] = useState<string | null>(null);
    const legend = scales.find(c => c.name === picked) ?? scales[0] ?? (legends ? null : colormap);

    const empty = cells.length === 0;
    const controls = [
        { label: 'First step', icon: SkipBack, disabled: empty || index <= 0, run: () => seek(0) },
        { label: 'Back one step', icon: ChevronLeft, disabled: empty || index <= 0, run: () => onStep(-1) },
        { label: isPlaying ? 'Pause' : 'Play', icon: isPlaying ? Pause : Play, pressed: isPlaying, disabled: empty || lastPublished < 1, run: onTogglePlay, blocked: !isPlaying && playBlocked ? playBlocked : null },
        { label: 'Forward one step', icon: ChevronRight, disabled: empty || index >= lastPublished, run: () => onStep(1) },
        { label: 'Last published step (End)', icon: SkipForward, disabled: empty || index >= lastPublished, run: () => seek(lastPublished) },
    ];

    return (
        <div className={styles.root} data-mode="forecast">
            {!hideLegend && <TimelineLegendCard colormap={legend} availableColormaps={[...scales]} selectedIndex={Math.max(0, scales.indexOf(legend as Colormap))} onSelect={(i) => setPicked(scales[i]?.name ?? null)} lines={lines} />}
            <div className={styles.bar} data-picker="true">
                <div className={styles.clock} data-forecast="true">
                    <span className={styles.clockDate}><span>{day}</span>{local && <span>{local}</span>}</span>
                    <span className={styles.clockRow}>
                        <span className={styles.clockTime}>{time}</span>
                        <ModeChip chip={chip} />
                    </span>
                </div>

                {/* Always mounted, so a new status is announced; visually hidden while there is none. */}
                <span role="status" aria-atomic="true" className={statusText ? styles.notice : 'sr-only'}>{statusText}</span>

                <TimePicker
                    slots={slots}
                    stateOf={(slot) => { const cell = cells[slot.frame ?? -1]; return cell ? cellState(cell, isDrawable(cell)) : 'gap'; }}
                    cellMark={(slot) => {
                        const alignment = cells[slot.frame ?? -1]?.alignment;
                        return alignment ? <span className={viewerStyles.alignMark} data-alignment={alignment} /> : null;
                    }}
                    currentIndex={index}
                    lastIndex={lastPublished}
                    nowTime={null}
                    disabled={false}
                    onSeek={seek}
                    sliderProps={{
                        role: 'slider',
                        tabIndex: 0,
                        'aria-label': 'Forecast step',
                        'aria-valuemin': 0,
                        'aria-valuemax': Math.max(0, lastPublished),
                        'aria-valuenow': Math.max(0, index),
                        'aria-valuetext': index >= 0 && cells[index] ? `${cells[index].lead}, ${day} ${time}` : 'No step',
                        onKeyDown,
                    }}
                />

                <div className={styles.controls}>
                    {controls.map(({ label, icon: Icon, disabled, run, pressed, blocked }) => (
                        <button
                            key={label}
                            type="button"
                            className={styles.control}
                            aria-label={label}
                            aria-disabled={blocked ? true : undefined}
                            title={blocked ?? label}
                            data-active={pressed}
                            style={blocked ? { opacity: 'var(--mv-disabled-opacity)' } : undefined}
                            disabled={disabled}
                            onClick={run}
                        >
                            <Icon aria-hidden />
                        </button>
                    ))}
                </div>
            </div>
            {headsUp}
        </div>
    );
}
