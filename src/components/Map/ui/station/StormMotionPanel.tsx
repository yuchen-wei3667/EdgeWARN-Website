'use client';

import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { NexradStormMotionState } from '@/types';
import { useSettings } from '@/hooks/useSettings';
import { compassPoint, wrap360 } from '@/utils/helpers/geo';
import { STORM_MOTION_MAX_KNOTS, type StormMotion } from '@/utils/nexrad/velocity';
import { windParts } from '@/utils/units/displayUnits';
import styles from './stationCard.module.css';

const DEG = 180 / Math.PI;
/** The dial's drawing, in its own units: a 120-unit square with the centre at 0,0. */
const DIAL_VIEW = '-60 -60 120 120';
const RING = 46;
const TICKS = Array.from({ length: 24 }, (_, i) => i * 15).filter((deg) => deg % 90 !== 0);
const CARDINALS = [['N', 0, -RING], ['E', RING, 0], ['S', 0, RING], ['W', -RING, 0]] as const;
/** Arrow keys turn the dial by one degree; Page Up and Page Down, or Shift, by ten. */
const FINE_STEP = 1;
const COARSE_STEP = 10;

/** Where the storms came from the motion says; the arrow points where they are going. */
const headingOf = (motion: StormMotion) => wrap360(motion.fromDeg + 180);

function sourceText({ source, trackTime }: NexradStormMotionState): string {
    switch (source) {
        case 'manual': return 'Set by you';
        case 'tracked': return `NWS storm track${trackTime ? `, ${trackTime}` : ''}`;
        case 'loading': return 'Reading the NWS storm track';
        case 'none': return 'The radar is tracking no storms. Turn the dial to set a motion.';
        case 'unavailable': return 'No NWS storm track for this radar. Turn the dial to set a motion.';
    }
}

/**
 * The storm motion as a dial and a speed. Both draw on the map while they move; the motion is kept when they are let go,
 * so the rest of the page renders once per change and not once per pixel.
 */
export function StormMotionPanel({ motion }: { motion: NexradStormMotionState }) {
    const { settings } = useSettings();
    const speedId = useId();
    const [draft, setDraft] = useState<StormMotion | null>(null);
    /** Degrees between where the pointer took the arrow and the arrow itself, so grabbing it never makes it jump. */
    const grabRef = useRef<number | null>(null);
    const shown = draft ?? motion.value;
    const heading = headingOf(shown);
    const speed = windParts(shown.knots, settings);

    // The newest draft, for the release that follows a move before React has rendered it.
    const draftRef = useRef<StormMotion | null>(null);
    const preview = (next: StormMotion) => { draftRef.current = next; setDraft(next); motion.onPreview(next); };
    const keep = () => {
        if (!draftRef.current) return;
        motion.onChange(draftRef.current);
        draftRef.current = null;
        setDraft(null);
    };

    const pointerHeading = (event: PointerEvent<HTMLElement>) => {
        const box = event.currentTarget.getBoundingClientRect();
        return Math.atan2(event.clientX - (box.left + box.width / 2), (box.top + box.height / 2) - event.clientY) * DEG;
    };
    const turnTo = (degrees: number) => preview({ ...shown, fromDeg: Math.round(wrap360(degrees + 180)) % 360 });

    const onDialDown = (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const pointer = pointerHeading(event);
        // A press on the arrow's head holds it where it was taken; anywhere else on the dial brings the arrow there.
        const onArrow = (event.target as Element).closest('[data-arrow]') !== null;
        grabRef.current = onArrow ? heading - pointer : 0;
        if (!onArrow) turnTo(pointer);
    };
    const onDialMove = (event: PointerEvent<HTMLDivElement>) => {
        if (grabRef.current !== null) turnTo(pointerHeading(event) + grabRef.current);
    };
    const onDialUp = () => { grabRef.current = null; keep(); };

    const onDialKey = (event: KeyboardEvent) => {
        const step = event.shiftKey ? COARSE_STEP : FINE_STEP;
        const by = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? step
            : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -step
                : event.key === 'PageUp' ? COARSE_STEP : event.key === 'PageDown' ? -COARSE_STEP : null;
        if (by === null) return;
        event.preventDefault();
        event.stopPropagation();
        turnTo(heading + by);
    };

    return (
        <div className={styles.motion} role="group" aria-label="Storm motion">
            <div
                className={styles.dial}
                role="slider"
                tabIndex={0}
                aria-label="Direction storms come from"
                aria-valuemin={0}
                aria-valuemax={359}
                aria-valuenow={Math.round(shown.fromDeg)}
                aria-valuetext={`From ${compassPoint(shown.fromDeg)}, ${Math.round(shown.fromDeg)} degrees`}
                style={{ '--nx-heading': heading } as CSSProperties}
                onPointerDown={onDialDown}
                onPointerMove={onDialMove}
                onPointerUp={onDialUp}
                onPointerCancel={onDialUp}
                onKeyDown={onDialKey}
                onKeyUp={keep}
                onBlur={keep}
            >
                <svg viewBox={DIAL_VIEW} aria-hidden="true">
                    <circle className={styles.dialFace} r="56" />
                    {TICKS.map((deg) => <line key={deg} className={styles.dialTick} y1={-RING - 3} y2={-RING + 1} transform={`rotate(${deg})`} />)}
                    {CARDINALS.map(([name, x, y]) => <text key={name} className={styles.dialName} x={x} y={y}>{name}</text>)}
                    <g className={styles.arrow}>
                        <line className={styles.arrowShaft} y1="26" y2="-24" />
                        <path className={styles.arrowHead} d="M0 -36 L8 -21 Q0 -25 -8 -21 Z" />
                        <circle className={styles.arrowHit} data-arrow="" cy="-28" r="16" />
                    </g>
                </svg>
            </div>

            <div className={styles.motionBody}>
                <dl className={styles.readings}>
                    <div>
                        <dt>From</dt>
                        <dd>{compassPoint(shown.fromDeg)}<small>{Math.round(shown.fromDeg)}°</small></dd>
                    </div>
                    <div>
                        <dt><label htmlFor={speedId}>Speed</label></dt>
                        <dd>{speed.value}<small>{speed.unit}</small></dd>
                    </div>
                </dl>
                <input
                    id={speedId}
                    type="range"
                    className={styles.speed}
                    min={0}
                    max={STORM_MOTION_MAX_KNOTS}
                    step={1}
                    value={Math.round(shown.knots)}
                    aria-valuetext={`${speed.value} ${speed.unit}`}
                    style={{ '--nx-fill': Math.min(1, shown.knots / STORM_MOTION_MAX_KNOTS) } as CSSProperties}
                    onChange={(event) => preview({ ...shown, knots: Number(event.target.value) })}
                    onPointerUp={keep}
                    onPointerCancel={keep}
                    onKeyDown={(event) => event.stopPropagation()}
                    onKeyUp={keep}
                    onBlur={keep}
                />
                <div className={styles.source}>
                    <span>{sourceText(motion)}</span>
                    {motion.source === 'manual' && (
                        <button type="button" className={styles.textButton} onClick={() => motion.onChange(null)}>Use NWS track</button>
                    )}
                </div>
            </div>
        </div>
    );
}
