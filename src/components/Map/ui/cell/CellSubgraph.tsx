'use client';

import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { buildCellSeries, CELL_AXIS_TICK_MINUTES, CELL_HISTORY_MINUTES, readCellMetric, type CellMetric } from '../../utils/cellMetrics';
import type { Cell } from '@/types';
import { useElementSize } from '../radarVolume/useElementSize';
import styles from './cellWindow.module.css';

/** Room in the plot for the value labels on the left and the time labels below, in CSS px. */
const PAD = { left: 34, right: 8, top: 6, bottom: 4, bottomAxis: 16 } as const;
const GRID_LINES = 3;
const MIN_SPAN_FRACTION = 0.2;
const LABEL_NUDGE = 3;
const MARKER_RADIUS = 3.5;
const MINUTE_MS = 60_000;

interface CellSubgraphProps {
    metric: CellMetric;
    history: readonly Cell[];
    cell: Cell;
    endMs: number;
    /** The time under the pointer in any graph of the section, so the crosshair moves on all of them. */
    hoverMs: number | null;
    onHover: (ms: number | null) => void;
    /** Only the last graph of a section carries the time labels. */
    showTimeAxis: boolean;
}

const format = (value: number | null, decimals: number): string => (value === null ? '—' : value.toFixed(decimals));

/** One property over the last hour, with its own scale. */
export function CellSubgraph({ metric, history, cell, endMs, hoverMs, onHover, showTimeAxis }: CellSubgraphProps) {
    const plotRef = useRef<HTMLDivElement | null>(null);
    const { width, height } = useElementSize(plotRef);
    const points = useMemo(() => buildCellSeries(history, metric, endMs), [history, metric, endMs]);
    const startMs = endMs - CELL_HISTORY_MINUTES * MINUTE_MS;
    const bottom = showTimeAxis ? PAD.bottomAxis : PAD.bottom;

    // The newest point is the value of the cell on screen; fall back to the cell itself before the history arrives.
    const latest = points.length > 0 ? points[points.length - 1].value : readCellMetric(cell, metric);

    const scale = useMemo(() => {
        const values = points.flatMap((point) => (point.value === null ? [] : [point.value]));
        if (metric.fixed) return { low: metric.fixed[0], high: metric.fixed[1] };
        if (values.length === 0) return { low: 0, high: 1 };
        const low = Math.min(...values);
        const high = Math.max(...values);
        const pad = (high - low) * MIN_SPAN_FRACTION || Math.max(Math.abs(high) * MIN_SPAN_FRACTION, 1);
        return { low: low - pad, high: high + pad };
    }, [points, metric.fixed]);

    const x = (ms: number) => PAD.left + ((ms - startMs) / (endMs - startMs)) * (width - PAD.left - PAD.right);
    const y = (value: number) => height - bottom - ((value - scale.low) / (scale.high - scale.low)) * (height - PAD.top - bottom);

    let line = '';
    let pen = false;
    let firstMs: number | null = null;
    for (const point of points) {
        if (point.value === null) {
            pen = false;
            continue;
        }
        firstMs ??= point.ms;
        line += `${pen ? 'L' : 'M'}${x(point.ms).toFixed(1)},${y(point.value).toFixed(1)}`;
        pen = true;
    }
    const last = [...points].reverse().find((point) => point.value !== null);

    // Value shown under the pointer: the nearest point in time.
    const hovered = hoverMs === null ? null : points.reduce<typeof points[number] | null>((best, point) => (best === null || Math.abs(point.ms - hoverMs) < Math.abs(best.ms - hoverMs) ? point : best), null);
    const shown = hovered ? hovered.value : latest;

    const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const fraction = (event.clientX - rect.left - PAD.left) / (width - PAD.left - PAD.right);
        onHover(startMs + Math.min(1, Math.max(0, fraction)) * (endMs - startMs));
    };

    const ticks = Array.from({ length: GRID_LINES }, (_, index) => scale.low + ((scale.high - scale.low) * index) / (GRID_LINES - 1));
    const timeTicks = Array.from({ length: CELL_HISTORY_MINUTES / CELL_AXIS_TICK_MINUTES + 1 }, (_, index) => index * CELL_AXIS_TICK_MINUTES);
    const tickDecimals = scale.high - scale.low < GRID_LINES * 2 ? Math.max(metric.decimals, 1) : metric.decimals;

    return (
        <div className={styles.sub} data-tone={metric.tone}>
            <div className={styles.subHead}>
                <span className={styles.subName} title={metric.keys[0]}>{metric.label}</span>
                <span className={styles.subValue}>
                    {format(shown, metric.decimals)} <small>{metric.units}</small>
                </span>
            </div>
            <div ref={plotRef} className={styles.plot}>
                {width > 0 && height > 0 && (
                    <svg
                        viewBox={`0 0 ${width} ${height}`}
                        role="img"
                        aria-label={`${metric.label}, last hour, now ${format(latest, metric.decimals)} ${metric.units}`}
                        onPointerMove={onMove}
                        onPointerLeave={() => onHover(null)}
                    >
                        {ticks.map((tick) => (
                            <g key={tick}>
                                <line className={styles.grid} x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} />
                                <text className={styles.axisText} x={PAD.left - LABEL_NUDGE * 2} y={y(tick) + LABEL_NUDGE} textAnchor="end">{tick.toFixed(tickDecimals)}</text>
                            </g>
                        ))}
                        {showTimeAxis && timeTicks.map((minutes) => {
                            const ms = startMs + minutes * MINUTE_MS;
                            const anchor = minutes === 0 ? 'start' : minutes === CELL_HISTORY_MINUTES ? 'end' : 'middle';
                            return (
                                <text key={minutes} className={styles.axisText} x={x(ms)} y={height - LABEL_NUDGE} textAnchor={anchor}>
                                    {minutes === CELL_HISTORY_MINUTES ? 'now' : `−${CELL_HISTORY_MINUTES - minutes}m`}
                                </text>
                            );
                        })}
                        {line && firstMs !== null && <path className={styles.area} d={`${line}L${x(last?.ms ?? endMs)},${y(scale.low)}L${x(firstMs)},${y(scale.low)}Z`} />}
                        {line && <path className={styles.line} d={line} />}
                        {last && last.value !== null && <circle className={styles.marker} cx={x(last.ms)} cy={y(last.value)} r={MARKER_RADIUS} />}
                        {points.length === 0 && (
                            <text className={styles.axisText} x={width / 2} y={height / 2} textAnchor="middle">No history yet</text>
                        )}
                        {hovered && hovered.value !== null && (
                            <g>
                                <line className={styles.crosshair} x1={x(hovered.ms)} x2={x(hovered.ms)} y1={PAD.top} y2={height - bottom} />
                                <circle className={styles.marker} cx={x(hovered.ms)} cy={y(hovered.value)} r={MARKER_RADIUS} />
                            </g>
                        )}
                    </svg>
                )}
            </div>
        </div>
    );
}
