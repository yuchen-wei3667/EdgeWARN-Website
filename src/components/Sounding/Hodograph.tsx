'use client';

import { useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { SOUNDING_STORM_NUDGE_MS } from '@/config/sounding';
import { createHodograph, helicityArea, hodographMarkers, hodographPointAtPressure, hodographRings, hodographSegments, stormMotionAtPoint } from '@edgewarn/web-utils/met/plot';
import { pressureAtAgl, convertMetersPerSecond, type WindSpeedUnit, windFromComponents } from '@edgewarn/web-utils/met';
import type { Column, SoundingAnalysis, StormMotion } from '@/utils/sounding/types';
import type { ChartModel } from './SkewT';
import { pathOf, polygonPath } from './soundingDraw';
import { formatVector } from './soundingModel';
import { svgPoint } from './svgPointer';
import styles from './Sounding.module.css';

interface Props {
    models: readonly ChartModel[];
    analysis: SoundingAnalysis | null;
    cursorP: number | null;
    onCursor: (pHpa: number | null) => void;
    windSpeedUnit: WindSpeedUnit;
    /** An observed radiosonde's winds, only the levels that have one; drawn beside the model trace. */
    observed: Column | null;
    /** While the storm-motion handle is dragged. */
    onPreview: (motion: StormMotion | null) => void;
    /** When it is let go, or a mover is chosen, or a key moves it. */
    onCommit: (motion: StormMotion) => void;
}

const hodograph = createHodograph();
const rings = hodographRings(hodograph);
const SIZE = hodograph.size;
const PAD = 40;
const HANDLE_RADIUS = 14;
const MARKER_RADIUS = 8;
const CURSOR_RADIUS = 7;
const LABEL_OFFSET = 8;

const MARKER_TEXT = { 'right-mover': 'RM', 'left-mover': 'LM', 'mean-wind': 'MW', storm: '' } as const;

/** The hodograph with a draggable storm motion: the trace in height layers, the 0-3 km helicity area and the Bunkers movers. */
export function Hodograph({ models, analysis, cursorP, onCursor, windSpeedUnit, observed, onPreview, onCommit }: Props) {
    const svgRef = useRef<SVGSVGElement>(null);
    const dragging = useRef(false);
    const primary = models[0]?.column ?? null;

    const scene = useMemo(() => {
        if (!primary) return null;
        const segments = hodographSegments(hodograph, primary);
        return {
            segments: segments.map((s) => ({ layer: s.layer, d: pathOf(s.points) })),
            samples: segments.flatMap((s) => s.points),
            others: models.slice(1).map(({ column }) => pathOf(hodographSegments(hodograph, column).flatMap((s) => s.points))),
        };
    }, [primary, models]);

    const observedTrace = useMemo(() => (observed ? pathOf(hodographSegments(hodograph, observed).flatMap((s) => s.points)) : ''), [observed]);

    if (!primary || !scene) return null;
    const storm = analysis?.kinematics.stormMotion ?? null;
    const markers = analysis ? hodographMarkers(hodograph, analysis) : [];
    const area = analysis && storm ? polygonPath(helicityArea(hodograph, primary, storm, 0, 3000)) : '';
    const cursor = cursorP === null ? null : hodographPointAtPressure(hodograph, primary, cursorP);
    const stormPoint = storm ? hodograph.point(storm.u, storm.v) : null;

    const motionAt = (event: PointerEvent<SVGElement>): StormMotion | null => {
        const svg = svgRef.current;
        const at = svg ? svgPoint(svg, event) : null;
        return at ? stormMotionAtPoint(hodograph, at.x, at.y) : null;
    };
    const onMove = (event: PointerEvent<SVGElement>) => {
        if (dragging.current) { onPreview(motionAt(event)); return; }
        // Hovering the trace reads the Skew-T at the same height: the nearest sample's height, as a pressure.
        const svg = svgRef.current;
        const at = svg ? svgPoint(svg, event) : null;
        if (!at || scene.samples.length === 0) return;
        let best = scene.samples[0];
        for (const sample of scene.samples) if (Math.hypot(sample.x - at.x, sample.y - at.y) < Math.hypot(best.x - at.x, best.y - at.y)) best = sample;
        onCursor(pressureAtAgl(primary, best.zAglM));
    };
    const grab = (event: PointerEvent<SVGElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = true;
    };
    const release = (event: PointerEvent<SVGElement>) => {
        if (!dragging.current) return;
        dragging.current = false;
        const motion = motionAt(event);
        onPreview(null);
        if (motion) onCommit(motion);
    };
    const nudge = (event: KeyboardEvent<SVGElement>) => {
        if (!storm) return;
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const { speedMs, dirDeg } = windFromComponents(storm.u + step[0] * SOUNDING_STORM_NUDGE_MS, storm.v + step[1] * SOUNDING_STORM_NUDGE_MS);
        onCommit({ kind: 'user', dirDeg, speedMs });
    };

    const viewBox = `${-PAD} ${-PAD} ${SIZE + 2 * PAD} ${SIZE + 2 * PAD}`;
    return (
        <figure className={styles.chart} data-chart="hodograph">
            <svg
                ref={svgRef}
                className={styles.svg}
                viewBox={viewBox}
                role="group"
                aria-label="Hodograph, winds from the surface to 12 km. Drag the storm motion handle, or focus it and use the arrow keys."
                onPointerMove={onMove}
                onPointerLeave={() => { if (!dragging.current) onCursor(null); }}
                onPointerUp={release}
                onPointerCancel={release}
            >
                <rect className={styles.skewFrame} x={0} y={0} width={SIZE} height={SIZE} />
                {rings.map((ring) => (
                    <g key={ring.speedMs}>
                        <circle className={styles.ring} cx={SIZE / 2} cy={SIZE / 2} r={ring.r} />
                        {ring.speedMs % (2 * hodograph.ringStepMs) === 0 && (
                            <text className={styles.axisLabel} data-side="ring" x={SIZE / 2 + LABEL_OFFSET} y={SIZE / 2 - ring.r - LABEL_OFFSET / 2}>
                                {Math.round(convertMetersPerSecond(ring.speedMs, windSpeedUnit))}
                            </text>
                        )}
                    </g>
                ))}
                <path className={styles.hodoAxis} d={`M0 ${SIZE / 2}H${SIZE}M${SIZE / 2} 0V${SIZE}`} />
                {area && <path className={styles.helicityArea} d={area} />}
                {scene.others.map((d, k) => <path key={models[k + 1].model} className={styles.seriesTrace} data-series={k + 2} d={d} />)}
                {observedTrace && <path className={styles.observedTrace} d={observedTrace} />}
                {scene.segments.map((s) => <path key={s.layer} className={styles.hodoSegment} data-layer={s.layer} d={s.d} />)}
                {markers.filter((m) => m.kind !== 'storm').map((m) => (
                    <g key={m.kind} className={styles.hodoMarker} data-kind={m.kind} onClick={() => onCommit({ kind: m.kind === 'right-mover' ? 'bunkers-right' : m.kind === 'left-mover' ? 'bunkers-left' : 'mean-wind' })}>
                        <circle cx={m.x} cy={m.y} r={MARKER_RADIUS} />
                        <text x={m.x + MARKER_RADIUS + LABEL_OFFSET / 2} y={m.y}>{MARKER_TEXT[m.kind]}</text>
                    </g>
                ))}
                {cursor && <circle className={styles.hodoCursor} cx={cursor.x} cy={cursor.y} r={CURSOR_RADIUS} />}
                {stormPoint && (
                    <g
                        className={styles.stormHandle}
                        tabIndex={0}
                        role="slider"
                        aria-label="Storm motion"
                        aria-valuetext={formatVector(storm, windSpeedUnit)}
                        aria-valuenow={Math.round(Math.hypot(storm!.u, storm!.v))}
                        onPointerDown={grab}
                        onKeyDown={nudge}
                    >
                        <circle className={styles.stormHit} cx={stormPoint.x} cy={stormPoint.y} r={HANDLE_RADIUS * 2} />
                        <circle cx={stormPoint.x} cy={stormPoint.y} r={HANDLE_RADIUS} />
                    </g>
                )}
            </svg>
            <figcaption className={styles.readout}>
                <span className={styles.readoutTitle}>Storm motion</span>
                <span className={styles.readoutLine}>{formatVector(storm, windSpeedUnit)}</span>
            </figcaption>
        </figure>
    );
}
