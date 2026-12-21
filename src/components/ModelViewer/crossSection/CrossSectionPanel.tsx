'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { ChevronDown, X } from 'lucide-react';
import { rootFontSizePx } from '@/utils/helpers/dom';
import { clampToRange } from '@/utils/helpers/math';
import { findColormapByKey, type Colormap } from '@edgewarn/web-utils/colormap';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { getSettings } from '@/hooks/useSettings';
import { formatDistanceMeters, formatTempC, formatWindKnots } from '@/utils/units/displayUnits';
import { SECTION_FIELDS, sectionField, type SectionField, type SectionFieldId, type SectionLine } from '@/utils/models/crossSection';
import { belowGround, drawSection, plotArea, pressureOfY, rowOfPressure, sampleOfX, valueAt } from './sectionDraw';
import { useCrossSection, type SectionLoadStep } from './useCrossSection';
import styles from '../ModelViewer.module.css';

const MS_TO_KNOTS = 1.943844;
/** The strip's shortest height, and the map height it always leaves above it, in rem. */
const MIN_SECTION_REM = 10;
const MIN_MAP_REM = 12;
/** Arrow keys on the grip move the edge this far, in rem (Shift: four times). */
const KEY_STEP_REM = 2;
/** Room kept around the A to B line when the map is moved to show it, in rem. */
const FIT_PADDING_REM = 3;

interface Props {
    map: MapLibreMap | null;
    line: SectionLine;
    model: string;
    initMs: number | null;
    validMs: number | null;
    /** The next published hour, read ahead; null at the end of the run. */
    nextValidMs: number | null;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    onClose: () => void;
}

const km = (value: number) => formatDistanceMeters(value * 1000, getSettings(), 0);

function formatter(field: SectionField, tempUnit: 'C' | 'F', windSpeedUnit: WindSpeedUnit): (v: number) => string {
    switch (field.units) {
        case 'K': return (v) => formatTempC(v - 273.15, { tempUnit });
        case '%': return (v) => `${Math.round(v)}%`;
        default: return field.id === 'wind_speed' ? (v) => formatWindKnots(v * MS_TO_KNOTS, { windSpeedUnit }) : (v) => `${v.toFixed(2)} m/s`;
    }
}

/** What the read is doing, in words: which stage, how far through the level grids, and how much has come down. */
function loadingText(model: string, field: SectionField, step: SectionLoadStep): string {
    switch (step.stage) {
        case 'waiting': return `Waiting for a ${model} run to be picked`;
        case 'starting': return `Starting the ${model} section reader`;
        case 'run': return `Checking the ${model} run on Open-Meteo`;
        case 'levels': return `Reading ${field.label.toLowerCase()} on pressure levels: ${step.done} of ${step.total} grids · ${Math.round(step.bytes / 1024)} KB`;
        case 'terrain': return `Reading terrain along the line · ${Math.round(step.bytes / 1024)} KB`;
    }
}

/** Moves the map just enough to show both ends of the line, when the strip has pushed one out of view. */
function keepLineInView(map: MapLibreMap | null, line: SectionLine) {
    if (!map) return;
    map.resize();
    const bounds = map.getBounds();
    if (bounds.contains([line.a.lng, line.a.lat]) && bounds.contains([line.b.lng, line.b.lat])) return;
    map.fitBounds([[Math.min(line.a.lng, line.b.lng), Math.min(line.a.lat, line.b.lat)], [Math.max(line.a.lng, line.b.lng), Math.max(line.a.lat, line.b.lat)]],
        { padding: FIT_PADDING_REM * rootFontSizePx(), maxZoom: map.getZoom(), duration: 0 });
}

/** The section docked under the map: a grip to resize it, field picker, the plot, and what the pointer is over. */
export function CrossSectionPanel({ map, line, model, initMs, validMs, nextValidMs, colormaps, tempUnit, windSpeedUnit, onClose }: Props) {
    const [fieldId, setFieldId] = useState<SectionFieldId>('temperature');
    const state = useCrossSection({ line, model, initMs, validMs, nextValidMs, field: fieldId });
    const field = sectionField(fieldId);
    const plotRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const [readout, setReadout] = useState<string | null>(null);
    const format = formatter(field, tempUnit, windSpeedUnit);
    const colormap = findColormapByKey(colormaps, field.colormap);
    const grid = state.kind === 'ready' || state.kind === 'loading' ? state.grid : null;
    const sectionRef = useRef<HTMLElement>(null);
    const [height, setHeight] = useState<number | null>(null);
    const [dragging, setDragging] = useState(false);

    // A new line, or the strip finishing its opening, may leave an end under the strip: bring it back into view.
    const showLine = useCallback(() => keepLineInView(map, line), [map, line]);
    useEffect(() => {
        const frame = requestAnimationFrame(showLine);
        return () => cancelAnimationFrame(frame);
    }, [showLine]);

    // The step bar's legend card floats above the bar: lift it by the strip's height so it stays on the map.
    useEffect(() => {
        const section = sectionRef.current, column = section?.parentElement;
        if (!section || !column) return;
        const observer = new ResizeObserver(([entry]) => column.style.setProperty('--tl-legend-lift', `${entry.borderBoxSize[0].blockSize}px`));
        observer.observe(section);
        return () => { observer.disconnect(); column.style.removeProperty('--tl-legend-lift'); };
    }, []);

    const heightLimits = () => {
        const rem = rootFontSizePx();
        const column = sectionRef.current?.parentElement?.getBoundingClientRect().height ?? 0;
        return { low: MIN_SECTION_REM * rem, high: column - MIN_MAP_REM * rem };
    };
    const resizeTo = (next: number) => {
        const { low, high } = heightLimits();
        setHeight(clampToRange(next, low, high));
    };
    const currentHeight = () => sectionRef.current?.getBoundingClientRect().height ?? 0;

    const onGripDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const startY = event.clientY, startHeight = currentHeight();
        setDragging(true);
        const grip = event.currentTarget;
        const move = (e: PointerEvent) => resizeTo(startHeight + startY - e.clientY);
        const up = () => {
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', up);
            grip.removeEventListener('pointercancel', up);
            setDragging(false);
            showLine();
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', up);
    };
    const onGripKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const step = KEY_STEP_REM * rootFontSizePx() * (event.shiftKey ? 4 : 1);
        const { low, high } = heightLimits();
        const next = event.key === 'ArrowUp' ? currentHeight() + step : event.key === 'ArrowDown' ? currentHeight() - step
            : event.key === 'Home' ? high : event.key === 'End' ? low : null;
        if (next === null) return;
        event.preventDefault();
        resizeTo(next);
        requestAnimationFrame(showLine);
    };

    useEffect(() => {
        const element = plotRef.current;
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx || !size) return;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(size.width * dpr);
        canvas.height = Math.round(size.height * dpr);
        if (!grid) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
        const formatValue = formatter(sectionField(fieldId), tempUnit, windSpeedUnit);
        drawSection(ctx, grid, { width: size.width, height: size.height, dpr, colormap, formatKm: km, formatPressure: (p) => `${p} hPa`, formatValue });
    }, [grid, size, colormap, fieldId, tempUnit, windSpeedUnit]);

    const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (!grid || !size) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const area = plotArea(size.width, size.height);
        if (x < area.x0 || x > area.x1 || y < area.y0 || y > area.y1) { setReadout(null); return; }
        const k = sampleOfX(x, grid, area);
        const p = pressureOfY(y, grid, area);
        const v = valueAt(grid.values, grid.km.length, grid.levels.length, k, rowOfPressure(p, grid.levels));
        const distance = km(grid.km[Math.round(k)]);
        const reading = belowGround(grid, k, p) ? 'Below ground' : Number.isFinite(v) ? format(v) : 'No data';
        setReadout(`${reading} · ${Math.round(p)} hPa · ${distance} from A`);
    };

    const total = grid ? km(grid.km[grid.km.length - 1]) : null;
    const status = state.kind === 'loading' ? loadingText(state.model, field, state.step)
        : state.kind === 'ready' ? `${total} · ${state.kb} KB`
            : state.kind === 'error' || state.kind === 'unsupported' ? state.message : '';

    return (
        <section ref={sectionRef} className={styles.section} aria-label="Cross section" onAnimationEnd={showLine}
            style={height === null ? undefined : { '--mv-section-size': `${height}px` } as React.CSSProperties}>
            <div className={styles.sectionGrip} role="separator" aria-orientation="horizontal" aria-label="Resize cross section" tabIndex={0}
                aria-valuenow={height === null ? undefined : Math.round(height)} data-dragging={dragging}
                onPointerDown={onGripDown} onKeyDown={onGripKey} />
            <div className={styles.sectionHead}>
                <h2 className={styles.sectionTitle}>Cross section <span className={styles.sectionEnds}>A to B</span></h2>
                <span className={styles.sectionPicker}>
                    <select className={styles.sectionSelect} aria-label="Section field" value={fieldId} onChange={(event) => setFieldId(event.target.value as SectionFieldId)}>
                        {SECTION_FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                    </select>
                    <ChevronDown className={styles.sectionChevron} aria-hidden="true" />
                </span>
                <p className={styles.sectionStatus} data-kind={state.kind} role="status">{status}</p>
                <button type="button" className={styles.close} aria-label="Close cross section" onClick={onClose}><X aria-hidden="true" /></button>
            </div>
            <div ref={plotRef} className={styles.sectionPlot} data-loading={state.kind === 'loading'}>
                <canvas ref={canvasRef} className={styles.sectionCanvas} onPointerMove={onPointerMove} onPointerLeave={() => setReadout(null)} role="img"
                    aria-label={`${field.label} cross section${total ? `, ${total} from A to B` : ''}, with lines of constant potential temperature`} />
                {readout && <p className={styles.sectionReadout}>{readout}</p>}
            </div>
        </section>
    );
}
