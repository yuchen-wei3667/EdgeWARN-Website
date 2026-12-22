'use client';

import { useEffect, useRef, useState } from 'react';
import type { ModelFieldDef } from '@edgewarn/web-utils/models';
import type { ViewerStep } from '@/utils/models/viewerFrames';
import type { ClockUnits } from '@/utils/units/displayUnits';
import { localTimeText } from './forecastStepBar';
import { displayPoint, type PointResult } from './pointAnalysis';
import styles from './ModelViewer.module.css';

interface Props {
    results: PointResult[];
    plumeResults: PointResult[];
    plume: 'off' | 'band' | 'members';
    steps: readonly ViewerStep[];
    units: Parameters<typeof displayPoint>[1];
    field: ModelFieldDef;
    selectedMinutes: number;
    onSeek: (minutes: number) => void;
    localClock: ClockUnits | null;
}

/** Geometry is in SVG viewBox units; CSS supplies the visual tokens. */
const CHART = { width: 560, height: 220, left: 60, right: 20, top: 20, bottom: 40 };
const stamp = (ms: number) => `${new Date(ms).toISOString().slice(5, 16).replace('T', ' ')}Z`;

export function Meteogram({ results, plumeResults, plume, steps, units, field, selectedMinutes, onSeek, localClock }: Props) {
    const [hover, setHover] = useState<number | null>(null);
    const [width, setWidth] = useState(CHART.width);
    const svgRef = useRef<SVGSVGElement>(null);
    const hasSteps = steps.length > 0;
    useEffect(() => {
        const element = svgRef.current;
        if (!element) return;
        const observer = new ResizeObserver(() => {
            // SVG ResizeObserver boxes use SVG units; measure the CSS viewport instead.
            const measured = element.getBoundingClientRect().width;
            if (measured > 0) setWidth(Math.max(280, measured));
        });
        observer.observe(element.parentElement ?? element);
        return () => observer.disconnect();
    }, [hasSteps]);
    const byMinutes = new Map(results.map(r => [r.frame.minutes, r]));
    const values = [...results, ...plumeResults].flatMap(r => { const v = displayPoint(r, units); return v ? [v.value] : []; });
    const means = new Map(plumeResults.filter(r => r.frame.product === 'mean').map(r => [r.frame.minutes, displayPoint(r, units)?.value]));
    const spreads = new Map(plumeResults.filter(r => r.frame.product === 'sprd').map(r => [r.frame.minutes, displayPoint(r, units)?.value]));
    if (plume === 'band') for (const [minute, mean] of means) {
        const spread = spreads.get(minute);
        if (mean !== undefined && spread !== undefined) values.push(mean - spread, mean + spread);
    }
    if (!steps.length) return <p className={styles.status}>No forecast steps in this range.</p>;
    const first = steps[0].minutes, last = steps.at(-1)!.minutes;
    const min = field.kind === 'categorical' ? 0 : values.length ? Math.min(...values) : 0;
    const max = field.kind === 'categorical' ? 4 : values.length ? Math.max(...values) : 1;
    const pad = max === min ? Math.max(1, Math.abs(min) * 0.05) : (max - min) * 0.1;
    const low = min - pad, high = max + pad;
    const plotW = width - CHART.left - CHART.right;
    const plotH = CHART.height - CHART.top - CHART.bottom;
    const x = (m: number) => CHART.left + (m - first) / (last - first || 1) * plotW;
    const y = (v: number) => CHART.top + (high - v) / (high - low) * plotH;
    let path = '', pen = false;
    for (const step of steps) {
        const r = byMinutes.get(step.minutes);
        const value = r ? displayPoint(r, units) : null;
        if (!value) { pen = false; continue; }
        path += `${pen ? 'L' : 'M'}${x(step.minutes)},${y(value.value)} `;
        pen = true;
    }
    const memberPaths = new Map<number, string>();
    let meanPath = '', meanDrawing = false;
    if (plume !== 'off') for (const step of steps) {
        const value = means.get(step.minutes);
        if (value === undefined) { meanDrawing = false; continue; }
        meanPath += `${meanDrawing ? 'L' : 'M'}${x(step.minutes)},${y(value)} `;
        meanDrawing = true;
    }
    if (plume === 'members') for (const id of new Set(plumeResults.filter(r => r.frame.product === 'member').map(r => r.frame.member))) {
        if (id === undefined) continue;
        let line = '', drawing = false;
        for (const step of steps) {
            const result = plumeResults.find(r => r.frame.product === 'member' && r.frame.member === id && r.frame.minutes === step.minutes);
            const value = result && displayPoint(result, units)?.value;
            if (value === undefined) { drawing = false; continue; }
            line += `${drawing ? 'L' : 'M'}${x(step.minutes)},${y(value)} `;
            drawing = true;
        }
        memberPaths.set(id, line);
    }
    const bands: string[] = [];
    let segment: Array<{ minute: number; mean: number; spread: number }> = [];
    const finishBand = () => {
        if (segment.length > 1) bands.push([...segment.map(p => `${x(p.minute)},${y(p.mean + p.spread)}`), ...segment.slice().reverse().map(p => `${x(p.minute)},${y(p.mean - p.spread)}`)].join(' '));
        segment = [];
    };
    if (plume === 'band') for (const step of steps) {
        const mean = means.get(step.minutes), spread = spreads.get(step.minutes);
        if (mean === undefined || spread === undefined) finishBand(); else segment.push({ minute: step.minutes, mean, spread });
    }
    finishBand();
    const inspected = byMinutes.get(hover ?? selectedMinutes);
    const inspectedMs = inspected ? inspected.frame.initMs + inspected.frame.minutes * 60_000 : null;
    const reading = inspected ? displayPoint(inspected, units) : null;
    const nearest = (svg: SVGSVGElement, clientX: number) => {
        const rect = svg.getBoundingClientRect();
        const at = first + ((clientX - rect.left) / rect.width * width - CHART.left) / plotW * (last - first);
        return steps.reduce((best, step) => Math.abs(step.minutes - at) < Math.abs(best.minutes - at) ? step : best, steps[0]);
    };
    return <>
        <div className={styles.chartReadout} aria-live="polite">{inspected && inspectedMs !== null ? `${[stamp(inspectedMs), localTimeText(inspectedMs, localClock)].filter(Boolean).join(' · ')} · ${reading?.text ?? inspected.status}` : 'Inspect the chart to view forecast values.'}</div>
        <svg ref={svgRef} className={styles.meteogram} viewBox={`0 0 ${width} ${CHART.height}`} role="img" aria-label={`${field.label} meteogram.`}
            onPointerMove={e => setHover(nearest(e.currentTarget, e.clientX).minutes)} onPointerLeave={() => setHover(null)}
            onClick={e => { const step = nearest(e.currentTarget, e.clientX); if (step.published) onSeek(step.minutes); }}>
            {[0, 0.5, 1].map(t => {
                const value = low + (high - low) * t;
                return <g key={t}><line className={styles.chartGrid} x1={CHART.left} x2={width - CHART.right} y1={y(value)} y2={y(value)} /><text className={styles.chartLabel} x={CHART.left - 8} y={y(value)} textAnchor="end">{field.kind === 'categorical' ? '' : value.toFixed(1)}</text></g>;
            })}
            {bands.map((points, i) => <polygon key={i} className={styles.plumeBand} points={points} />)}
            {[...memberPaths].map(([id, d]) => <path key={id} className={id === 0 ? styles.plumeControl : styles.plumeMember} d={d} />)}
            {plume !== 'off' && <path className={styles.plumeMean} d={meanPath} />}
            {field.kind !== 'categorical' && <path className={styles.chartLine} d={path} />}
            <text className={styles.chartLabel} x={CHART.left} y={12}>{results.length ? displayPoint(results.find(r => r.status === 'ready') ?? results[0], units)?.unit : ''}</text>
            {steps.map((step, k) => {
                const r = byMinutes.get(step.minutes), v = r ? displayPoint(r, units) : null;
                if (!v) return null;
                const left = k === 0 ? CHART.left : (x(steps[k - 1].minutes) + x(step.minutes)) / 2;
                const right = k === steps.length - 1 ? width - CHART.right : (x(steps[k + 1].minutes) + x(step.minutes)) / 2;
                return field.kind === 'categorical' ? <rect key={step.minutes} className={styles.chartCategory} data-category={Math.round(v.value)} x={left} y={CHART.top} width={right - left} height={plotH}><title>{`${stamp(step.validMs)}: ${v.text}`}</title></rect> : <circle key={step.minutes} className={styles.chartDot} cx={x(step.minutes)} cy={y(v.value)} r={2}><title>{`${stamp(step.validMs)}: ${v.text}`}</title></circle>;
            })}
            {selectedMinutes >= first && selectedMinutes <= last && <line className={styles.chartCursor} x1={x(selectedMinutes)} x2={x(selectedMinutes)} y1={CHART.top} y2={CHART.top + plotH} />}
            {hover !== null && <line className={styles.chartHover} x1={x(hover)} x2={x(hover)} y1={CHART.top} y2={CHART.top + plotH} />}
            <text className={styles.chartLabel} x={CHART.left} y={CHART.height - 12}>{stamp(steps[0].validMs)}</text>
            <text className={styles.chartLabel} textAnchor="end" x={width - CHART.right} y={CHART.height - 12}>{stamp(steps.at(-1)!.validMs)}</text>
        </svg>
        {field.kind === 'categorical' && <div className={styles.categoryLegend}>{['None', 'Rain', 'Snow', 'Sleet', 'Freezing rain'].map((label, code) => <span key={code}><i aria-hidden="true" data-category={code} />{label}</span>)}</div>}
        {plume !== 'off' && <p className={styles.costLine}>{plume === 'band' ? 'Band: mean ± standard deviation. ' : 'Thin lines: members; gold: control. '}Cyan: ensemble mean.</p>}
        {!values.length && <p className={styles.status}>No sampled values available yet. Missing forecast values remain gaps.</p>}
    </>;
}
