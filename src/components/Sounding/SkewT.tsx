'use client';

import { useId, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { createSkewT, buoyancyAreas, columnTrace, heightTicks, levelReadout, parcelMarkers, parcelTrace, skewTBackground, windBarbs } from '@edgewarn/web-utils/met/plot';
import type { Column, ParcelKey, SoundingAnalysis } from '@/utils/sounding/types';
import { SOUNDING_SKEWT_ISOTHERM_STEP_C } from '@/config/sounding';
import { inferredAdvection, windTone } from '@edgewarn/web-utils/met';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { BARB_SIZE, barbGeometry, polygonPath, runsPath, pathOf } from './soundingDraw';
import { editCount, formatNumber, formatSpeed, formatTemp, NO_VALUE, PARCEL_NAMES, type ProfileEdit } from './soundingModel';
import { svgPoint } from './svgPointer';
import styles from './Sounding.module.css';

/** One model's column on the chart; the first is the primary and the only one with a parcel. */
export interface ChartModel { model: string; label: string; column: Column }

/** An observed radiosonde drawn beside the model profile; it has no parcel and is never edited. */
export interface ObservedOverlay { column: Column; label: string }

type EditKind = 't' | 'td';

interface Props {
    models: readonly ChartModel[];
    analysis: SoundingAnalysis | null;
    parcel: ParcelKey;
    showVirtual: boolean;
    showWetBulb: boolean;
    cursorP: number | null;
    onCursor: (pHpa: number | null) => void;
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    /** Latitude of the point, for the Coriolis parameter behind the inferred temperature advection. */
    latDeg: number;
    /** Sets one point of the profile (a level's temperature or dewpoint, °C) while it is dragged or nudged; null puts it back. */
    onEditPoint: (which: EditKind, index: number, tC: number | null) => void;
    edit: ProfileEdit | null;
    /** The profile as read, drawn faintly behind the edited one. */
    baseline: Column | null;
    observed: ObservedOverlay | null;
}

/* The drawing is 1000 units square (the Skew-T frame) with room around it for the labels and the barb column. */
const PAD = { left: 70, right: 380, top: 64, bottom: 58 };
const BARB_X = 1060;
const HEIGHT_LABEL_X = 10;
/** SHARPpy's plate: heavy isobars only at these, and the strips (wind speed, inferred advection) to the right of the barbs. */
const PLATE_ISOBARS_HPA = [100, 200, 300, 500, 700, 850, 1000] as const;
const SPEED_STRIP = { x: 1110, width: 140, maxKt: 120, ticks: [40, 80] } as const;
const ADVECTION_STRIP = { x: 1270, width: 96, maxPerHour: 2 } as const;
const KNOTS_PER_MS = 1.943844;
/** Two-line strip titles, centred over their strip so neither runs past the right edge. */
const STRIP_TITLE_Y = [-40, -14] as const;
const MARKER_LENGTH = 34;
const LABEL_GAP = 6;
const KEY_STEP = 1;
const HANDLE_RADIUS = 9;
const DOT_RADIUS = 4;
/** A press this close (screen pixels, so a finger on a phone chart still lands) to a point grabs it. */
const PICK_SCREEN_PX = 20;
/** Left and Right on a focused point move it this far in °C, four times as far with Shift. */
const NUDGE_C = 0.5;
const NUDGE_SHIFT_FACTOR = 4;
const EDIT_LABEL: Record<EditKind, string> = { t: 'Temperature', td: 'Dewpoint' };

const skewT = createSkewT();
const background = skewTBackground(skewT);
const FRAME = skewT.width;
const TEMPS_C = Array.from({ length: 10 }, (_, k) => -40 + k * SOUNDING_SKEWT_ISOTHERM_STEP_C);

export function SkewT({ models, analysis, parcel, showVirtual, showWetBulb, cursorP, onCursor, tempUnit, windSpeedUnit, latDeg, onEditPoint, edit, baseline, observed }: Props) {
    const clipId = useId();
    const svgRef = useRef<SVGSVGElement>(null);
    const dragging = useRef<{ which: EditKind; index: number } | null>(null);
    const primary = models[0]?.column ?? null;
    const multi = models.length > 1;
    const result = analysis?.parcels[parcel] ?? null;

    const scene = useMemo(() => {
        if (!primary) return null;
        const areas = result ? buoyancyAreas(skewT, primary, result) : { cape: [], cin: [] };
        const barbs = windBarbs(skewT, primary);
        const advection = inferredAdvection(barbs.map((b) => ({ pHpa: b.pHpa, u: b.u, v: b.v })), latDeg).map((a) => ({ ...a, y: skewT.y(a.pHpa) }));
        return {
            isobars: PLATE_ISOBARS_HPA.map((pHpa) => ({ pHpa, y: skewT.y(pHpa) })),
            speeds: barbs.map((b) => ({ pHpa: b.pHpa, y: b.y, tone: windTone(b.pHpa), width: Math.min(SPEED_STRIP.maxKt, b.speedMs * KNOTS_PER_MS) * (SPEED_STRIP.width / SPEED_STRIP.maxKt) })),
            advection,
            cape: areas.cape.map(polygonPath).join(''),
            cin: areas.cin.map(polygonPath).join(''),
            parcel: result ? pathOf(parcelTrace(skewT, result)) : '',
            markers: result ? parcelMarkers(skewT, result) : [],
            heights: heightTicks(skewT, primary),
            barbs: barbs.map((b) => ({ ...b, tone: windTone(b.pHpa), ...barbGeometry(BARB_X, b.y, b.dirDeg, b) })),
            virtual: runsPath(columnTrace(skewT, primary, 'tv')),
            wet: runsPath(columnTrace(skewT, primary, 'tw')),
        };
    }, [primary, result, latDeg]);

    const traces = useMemo(() => models.map(({ column }) => ({ t: runsPath(columnTrace(skewT, column, 't')), td: runsPath(columnTrace(skewT, column, 'td')) })), [models]);
    const observedPaths = useMemo(() => (observed ? { t: runsPath(columnTrace(skewT, observed.column, 't')), td: runsPath(columnTrace(skewT, observed.column, 'td')) } : null), [observed]);
    const edited = editCount(edit);
    const ghost = useMemo(() => (baseline && edited > 0 ? { t: runsPath(columnTrace(skewT, baseline, 't')), td: runsPath(columnTrace(skewT, baseline, 'td')) } : null), [baseline, edited]);

    // Every level of the primary profile can be edited: a dot on its temperature and one on its dewpoint, where it has them.
    const points = useMemo(() => {
        if (!primary) return [];
        const out: { which: EditKind; index: number; pHpa: number; value: number; x: number; y: number }[] = [];
        for (let k = 0; k < primary.p.length; k++) {
            const pHpa = primary.p[k];
            if (pHpa < skewT.pTopHpa) continue;
            for (const which of ['t', 'td'] as const) {
                const value = primary[which][k];
                if (Number.isFinite(value)) out.push({ which, index: k, pHpa, value, x: skewT.x(value, pHpa), y: skewT.y(pHpa) });
            }
        }
        return out;
    }, [primary]);

    if (!primary || !scene) return null;
    const readout = levelReadout(primary, cursorP ?? primary.p[0]);
    const label = cursorP === null ? 'Surface' : `${Math.round(cursorP)} hPa`;
    // The level whose two points take the keyboard: the one nearest the readout cursor, else the surface.
    let activeIndex = 0;
    if (cursorP !== null) for (let k = 1; k < primary.p.length; k++) if (Math.abs(primary.p[k] - cursorP) < Math.abs(primary.p[activeIndex] - cursorP)) activeIndex = k;
    const active = points.filter((point) => point.index === activeIndex);

    const locate = (event: PointerEvent<SVGElement>) => {
        const svg = svgRef.current;
        const at = svg ? svgPoint(svg, event) : null;
        return at ? { ...at, ...skewT.invert(at.x, at.y) } : null;
    };
    const onMove = (event: PointerEvent<SVGElement>) => {
        const at = locate(event);
        if (!at) return;
        const drag = dragging.current;
        if (drag) {
            // A point slides along its own isobar: only its temperature changes.
            onEditPoint(drag.which, drag.index, skewT.invert(at.x, skewT.y(primary.p[drag.index])).tC);
        } else onCursor(at.pHpa >= skewT.pTopHpa && at.pHpa <= skewT.pBottomHpa ? at.pHpa : null);
    };
    // A press near any point on the profile grabs the nearest one, so a thin dot is easy to hit.
    const grab = (event: PointerEvent<SVGSVGElement>) => {
        const at = locate(event);
        if (!at) return;
        let best: (typeof points)[number] | null = null;
        let bestDistance = PICK_SCREEN_PX / (event.currentTarget.getScreenCTM()?.a || 1);
        for (const point of points) {
            const distance = Math.hypot(point.x - at.x, point.y - at.y);
            if (distance <= bestDistance) { best = point; bestDistance = distance; }
        }
        if (!best) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = { which: best.which, index: best.index };
        onCursor(best.pHpa);
    };
    const release = () => { dragging.current = null; };
    const nudge = (which: EditKind, index: number, value: number) => (event: KeyboardEvent<SVGElement>) => {
        const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (direction !== 0) {
            onEditPoint(which, index, value + direction * NUDGE_C * (event.shiftKey ? NUDGE_SHIFT_FACTOR : 1));
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            onEditPoint(which, index, null);
        } else return;
        event.preventDefault();
        event.stopPropagation();
    };

    // Up and Down walk the cursor level by level for a keyboard; the arrows left and right belong to the valid time.
    const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        const levels = Array.from(primary.p).filter((p) => p >= skewT.pTopHpa);
        const here = cursorP === null ? 0 : levels.findIndex((p) => p <= cursorP + 0.01);
        const next = Math.min(levels.length - 1, Math.max(0, (here < 0 ? levels.length - 1 : here) + (event.key === 'ArrowUp' ? KEY_STEP : -KEY_STEP)));
        onCursor(levels[next]);
        event.preventDefault();
    };

    const viewBox = `${-PAD.left} ${-PAD.top} ${FRAME + PAD.left + PAD.right} ${FRAME + PAD.top + PAD.bottom}`;
    return (
        <figure className={styles.chart} data-chart="skewt">
            <svg
                ref={svgRef}
                className={styles.svg}
                viewBox={viewBox}
                role="application"
                aria-label={`Skew-T log-P diagram, ${PARCEL_NAMES[parcel]} parcel. Up and Down move the level readout. Tab to the temperature and dewpoint points of that level, then Left and Right edit them.`}
                tabIndex={0}
                onPointerDown={grab}
                onPointerMove={onMove}
                onPointerLeave={() => { if (!dragging.current) onCursor(null); }}
                onPointerUp={release}
                onPointerCancel={release}
                onKeyDown={onKey}
            >
                <defs><clipPath id={clipId}><rect x={0} y={0} width={FRAME} height={FRAME} /></clipPath></defs>
                <rect className={styles.skewFrame} x={0} y={0} width={FRAME} height={FRAME} />
                <g clipPath={`url(#${clipId})`}>
                    {background.mixingRatios.map((line) => <path key={`w${line.value}`} className={styles.mixingRatio} d={runsPath(line.lines)} />)}
                    {background.dryAdiabats.map((line) => <path key={`d${line.value}`} className={styles.dryAdiabat} d={runsPath(line.lines)} />)}
                    {background.moistAdiabats.map((line) => <path key={`m${line.value}`} className={styles.moistAdiabat} d={runsPath(line.lines)} />)}
                    {background.isotherms.map((line) => <path key={`t${line.value}`} className={line.value === 0 ? styles.zeroIsotherm : styles.isotherm} d={runsPath(line.lines)} />)}
                    {scene.isobars.map((line) => <path key={`p${line.pHpa}`} className={styles.isobar} d={`M0 ${line.y}H${FRAME}`} />)}
                    <path className={styles.cinFill} d={scene.cin} />
                    <path className={styles.capeFill} d={scene.cape} />
                    {models.slice(1).map(({ model }, k) => (
                        <g key={model} className={styles.series} data-series={k + 2}>
                            <path className={styles.seriesTemp} d={traces[k + 1].t} />
                            <path className={styles.seriesDew} d={traces[k + 1].td} />
                        </g>
                    ))}
                    {ghost && (
                        <g className={styles.original} aria-hidden="true">
                            <path d={ghost.t} />
                            <path d={ghost.td} />
                        </g>
                    )}
                    {observedPaths && (
                        <g className={styles.observed}>
                            <path className={styles.observedTemp} d={observedPaths.t} />
                            <path className={styles.observedDew} d={observedPaths.td} />
                        </g>
                    )}
                    {showWetBulb && <path className={styles.wetBulb} d={scene.wet} />}
                    {showVirtual && <path className={styles.virtualTemp} d={scene.virtual} />}
                    {scene.parcel && <path className={styles.parcelTrace} d={scene.parcel} />}
                    <g className={styles.multi} data-multi={multi}>
                        <path className={styles.temp} d={traces[0].t} />
                        <path className={styles.dew} d={traces[0].td} />
                    </g>
                    {cursorP !== null && <path className={styles.cursor} d={`M0 ${skewT.y(cursorP)}H${FRAME}`} />}
                    <g className={styles.editDots} aria-hidden="true">
                        {points.filter((point) => point.index !== activeIndex).map((point) => (
                            <circle
                                key={`${point.which}${point.index}`} className={styles.editDot} data-which={point.which}
                                data-edited={edit?.[point.which][point.index] !== undefined}
                                cx={point.x} cy={point.y} r={DOT_RADIUS}
                            />
                        ))}
                    </g>
                </g>

                {scene.isobars.map((line) => <text key={`pl${line.pHpa}`} className={styles.axisLabel} data-side="start" x={-LABEL_GAP * 2} y={line.y}>{line.pHpa}</text>)}
                {TEMPS_C.map((tC) => <text key={`tl${tC}`} className={styles.axisLabel} data-side="bottom" x={skewT.x(tC, skewT.pBottomHpa)} y={FRAME + LABEL_GAP * 3.5}>{tC}</text>)}
                <text className={styles.axisTitle} x={FRAME / 2} y={FRAME + PAD.bottom - LABEL_GAP}>Temperature (°C)</text>
                {scene.heights.map((tick) => (
                    <g key={tick.km}>
                        <path className={styles.heightTick} d={`M0 ${tick.y}H${LABEL_GAP * 2}`} />
                        <text className={styles.heightLabel} x={HEIGHT_LABEL_X + LABEL_GAP * 2} y={tick.y}>{tick.km} km</text>
                    </g>
                ))}
                {scene.markers.map((m) => (
                    <g key={m.kind} data-kind={m.kind}>
                        <path className={styles.levelMarker} d={`M${FRAME - MARKER_LENGTH} ${m.y}H${FRAME}`} />
                        <text className={styles.levelLabel} x={FRAME - MARKER_LENGTH - LABEL_GAP} y={m.y}>{m.kind.toUpperCase()}</text>
                    </g>
                ))}
                {scene.barbs.map((b) => (
                    b.calm
                        ? <circle key={b.pHpa} className={styles.barbCalm} data-tone={b.tone} cx={BARB_X} cy={b.y} r={BARB_SIZE.calmRadius} />
                        : <g key={b.pHpa} className={styles.barb} data-tone={b.tone}><path d={b.lines} /><path className={styles.pennant} d={b.pennants} /></g>
                ))}

                <g className={styles.plateStrip} aria-hidden="true">
                    <text className={styles.stripTitle} x={SPEED_STRIP.x + SPEED_STRIP.width / 2} y={STRIP_TITLE_Y[0]}>Wind</text>
                    <text className={styles.stripTitle} x={SPEED_STRIP.x + SPEED_STRIP.width / 2} y={STRIP_TITLE_Y[1]}>kt</text>
                    <rect className={styles.stripFrame} x={SPEED_STRIP.x} y={0} width={SPEED_STRIP.width} height={FRAME} />
                    {SPEED_STRIP.ticks.map((kt) => (
                        <g key={kt}>
                            <path className={styles.stripGrid} d={`M${SPEED_STRIP.x + kt * (SPEED_STRIP.width / SPEED_STRIP.maxKt)} 0V${FRAME}`} />
                            <text className={styles.axisLabel} data-side="bottom" x={SPEED_STRIP.x + kt * (SPEED_STRIP.width / SPEED_STRIP.maxKt)} y={FRAME + LABEL_GAP * 3.5}>{kt}</text>
                        </g>
                    ))}
                    {scene.speeds.map((s) => <path key={s.pHpa} className={styles.speedBar} data-tone={s.tone} d={`M${SPEED_STRIP.x} ${s.y}h${s.width}`} />)}

                    <text className={styles.stripTitle} x={ADVECTION_STRIP.x + ADVECTION_STRIP.width / 2} y={STRIP_TITLE_Y[0]}>Adv</text>
                    <text className={styles.stripTitle} x={ADVECTION_STRIP.x + ADVECTION_STRIP.width / 2} y={STRIP_TITLE_Y[1]}>°C/h</text>
                    <rect className={styles.stripFrame} x={ADVECTION_STRIP.x} y={0} width={ADVECTION_STRIP.width} height={FRAME} />
                    <path className={styles.stripGrid} d={`M${ADVECTION_STRIP.x + ADVECTION_STRIP.width / 2} 0V${FRAME}`} />
                    {scene.advection.map((a) => {
                        const share = Math.max(-1, Math.min(1, a.perHour / ADVECTION_STRIP.maxPerHour));
                        const mid = ADVECTION_STRIP.x + ADVECTION_STRIP.width / 2;
                        return <path key={a.pHpa} className={styles.advectionBar} data-warm={share > 0} d={`M${mid} ${a.y}h${share * (ADVECTION_STRIP.width / 2)}`} />;
                    })}
                </g>

                <g className={styles.editHandles}>
                    {active.map((point) => (
                        <circle
                            key={point.which}
                            className={styles.editHandle}
                            data-which={point.which}
                            data-edited={edit?.[point.which][point.index] !== undefined}
                            cx={point.x}
                            cy={point.y}
                            r={HANDLE_RADIUS}
                            tabIndex={0}
                            role="slider"
                            aria-label={`${EDIT_LABEL[point.which]} at ${Math.round(point.pHpa)} hPa`}
                            aria-valuenow={Math.round(point.value * 10) / 10}
                            aria-valuetext={formatTemp(point.value, tempUnit, 1)}
                            onKeyDown={nudge(point.which, point.index, point.value)}
                        />
                    ))}
                </g>
            </svg>
            <figcaption className={styles.readout} data-idle={cursorP === null} aria-live="off">
                <span className={styles.readoutTitle}>{label}</span>
                {readout ? (
                    <dl className={styles.readoutList}>
                        <div><dt>Height</dt><dd>{formatNumber(readout.zAglM, 0, ' m')}</dd></div>
                        <div><dt>Temp</dt><dd>{formatTemp(readout.tC, tempUnit, 1)}</dd></div>
                        <div><dt>Dewpoint</dt><dd>{Number.isFinite(readout.tdC) ? formatTemp(readout.tdC, tempUnit, 1) : NO_VALUE}</dd></div>
                        <div><dt>{'θe'}</dt><dd>{formatNumber(readout.thetaEK, 0, ' K')}</dd></div>
                        <div><dt>Wind</dt><dd>{Number.isFinite(readout.speedMs) ? `${formatNumber(readout.dirDeg, 0)}° / ${formatSpeed(readout.speedMs, windSpeedUnit)}` : NO_VALUE}</dd></div>
                    </dl>
                ) : <span className={styles.readoutEmpty}>No data at this level</span>}
                {edited > 0 && <span className={styles.readoutEdited}>{edited} {edited === 1 ? 'point' : 'points'} edited</span>}
            </figcaption>
            {(models.length > 1 || observed) && (
                <ul className={styles.legend} aria-label="Profiles on the chart">
                    {models.length > 1 && models.map(({ model, label: name }, k) => <li key={model} data-series={k + 1}>{name}</li>)}
                    {observed && <li data-kind="observed">{observed.label}</li>}
                </ul>
            )}
        </figure>
    );
}
