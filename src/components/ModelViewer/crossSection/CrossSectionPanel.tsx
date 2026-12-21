'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { findColormapByKey, type Colormap } from '@edgewarn/web-utils/colormap';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { getSettings } from '@/hooks/useSettings';
import { formatDistanceMeters, formatTempC, formatWindKnots } from '@/utils/units/displayUnits';
import { SECTION_FIELDS, sectionField, type SectionField, type SectionFieldId, type SectionLine } from '@/utils/models/crossSection';
import { belowGround, drawSection, plotArea, pressureOfY, rowOfPressure, sampleOfX, valueAt } from './sectionDraw';
import { useCrossSection } from './useCrossSection';
import styles from '../ModelViewer.module.css';

const MS_TO_KNOTS = 1.943844;

interface Props {
    line: SectionLine;
    model: string;
    initMs: number | null;
    validMs: number | null;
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

/** The section under the map: field picker, the plot, and what the pointer is over. */
export function CrossSectionPanel({ line, model, initMs, validMs, colormaps, tempUnit, windSpeedUnit, onClose }: Props) {
    const [fieldId, setFieldId] = useState<SectionFieldId>('temperature');
    const state = useCrossSection({ line, model, initMs, validMs, field: fieldId });
    const field = sectionField(fieldId);
    const plotRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const [readout, setReadout] = useState<string | null>(null);
    const format = formatter(field, tempUnit, windSpeedUnit);
    const colormap = findColormapByKey(colormaps, field.colormap);
    const grid = state.kind === 'ready' ? state.grid : null;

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
        drawSection(ctx, grid, { width: size.width, height: size.height, dpr, colormap, formatKm: km, formatPressure: (p) => String(p), formatValue });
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
    const status = state.kind === 'loading' ? 'Loading'
        : state.kind === 'ready' ? `${total} · ${state.kb} KB`
            : state.kind === 'error' || state.kind === 'unsupported' ? state.message : '';

    return (
        <section className={styles.section} aria-label="Cross section">
            <div className={styles.sectionHead}>
                <h2 className={styles.sectionTitle}>Cross section <span className={styles.sectionEnds}>A to B</span></h2>
                <div className={styles.sectionFields} role="group" aria-label="Section field">
                    {SECTION_FIELDS.map((f) => (
                        <button key={f.id} type="button" className={styles.sectionField} aria-pressed={f.id === fieldId} onClick={() => setFieldId(f.id)}>{f.label}</button>
                    ))}
                </div>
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
