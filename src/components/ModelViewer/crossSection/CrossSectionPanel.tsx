'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { ChevronDown, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { rootFontSizePx } from '@/utils/helpers/dom';
import { compassPoint } from '@/utils/helpers/geo';
import { clampToRange } from '@/utils/helpers/math';
import { windFromComponents, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { getSettings } from '@/hooks/useSettings';
import { convertMeters, formatDistanceMeters, formatHeightFeet } from '@/utils/units/displayUnits';
import { standardHeight, type SectionLine } from '@/utils/models/crossSection';
import type { Colormap } from '@/types';
import { SECTION_FIELDS, sectionColors, sectionField, type SectionField, type SectionFieldId } from '@/utils/models/sectionFields';
import { belowGround, drawSection, formatReading, plotArea, prepareSection, pressureOfY, rowOfPressure, sampleOfX, valueAt, type PreparedSection, type SectionView } from './sectionDraw';
import { isClosest, isFull, viewOf } from './sectionZoom';
import { useCrossSection, type SectionLoadStep } from './useCrossSection';
import { useSectionZoom } from './useSectionZoom';
import styles from '../ModelViewer.module.css';

/** The strip's shortest height, and the map height it always leaves above it, in rem. */
const MIN_SECTION_REM = 10;
const MIN_MAP_REM = 12;
/** Arrow keys on the grip move the edge this far, in rem (Shift: four times). */
const KEY_STEP_REM = 2;
/** Room kept around the A to B line when the map is moved to show it, in rem. */
const FIT_PADDING_REM = 3;
/** The readout sits below the crosshair rather than above it within this much of the plot's top, in rem. */
const READOUT_CLEARANCE_REM = 3.5;
const FEET_PER_METER = 3.280839895;
/** The view is read out this long after it stops changing, ms. */
const ANNOUNCE_AFTER_MS = 500;
/** Set once the plot has been zoomed or moved, so the hint that says how is not needed again. */
const ZOOM_USED_KEY = 'ew-section-zoom-used';
const readZoomUsed = (): boolean => { try { return localStorage.getItem(ZOOM_USED_KEY) !== null; } catch { return false; } };

interface Props {
    map: MapLibreMap | null;
    line: SectionLine;
    model: string;
    initMs: number | null;
    validMs: number | null;
    /** The next published hour, read ahead; null at the end of the run. */
    nextValidMs: number | null;
    /** The bundled catalog, for the colours the map uses. */
    colormaps: readonly Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    onClose: () => void;
}

/** How to read the glyphs, beside the field's name. */
const OVERLAY_KEYS = { barbs: 'Barbs in knots, north up', arrows: 'Longer arrows, faster air' } as const;

const formatKm = (value: number) => formatDistanceMeters(value * 1000, getSettings(), 0);

/** What the crosshair is over: the field's value, then where that is. */
function readingAt(section: PreparedSection, field: SectionField, view: SectionView, size: { width: number; height: number }, at: { x: number; y: number }): { value: string; place: string } {
    const { grid, scale } = section;
    const area = plotArea(size.width, size.height);
    const k = sampleOfX(at.x, grid, view, area), p = pressureOfY(at.y, view, area);
    const value = scale.toDisplay(valueAt(grid.values, grid.km.length, grid.levels.length, k, rowOfPressure(p, grid.levels)));
    // The barbs give the whole wind's direction, so the plain speed says it too; the parts have their own two ways.
    const windAt = (part: Float32Array) => valueAt(part, grid.km.length, grid.levels.length, k, rowOfPressure(p, grid.levels));
    const from = grid.wind && !field.ways ? ` from ${compassPoint(windFromComponents(windAt(grid.wind.u), windAt(grid.wind.v)).dirDeg)}` : '';
    return {
        value: belowGround(grid, k, p) ? 'Below ground' : Number.isFinite(value) ? formatReading(value, scale, field.ways) + from : 'No data',
        place: `${Math.round(p)} hPa, about ${formatHeightFeet(standardHeight(p) * FEET_PER_METER, getSettings())} · ${formatKm(grid.km[Math.round(k)])} from A`,
    };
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
    /** The pointer over the plot, CSS px from the canvas's corner. */
    const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
    const scale = useMemo(() => field.scale({ tempUnit, windSpeedUnit }), [field, tempUnit, windSpeedUnit]);
    const grid = state.kind === 'ready' || state.kind === 'loading' ? state.grid : null;
    const colors = useMemo(() => sectionColors(field, scale, colormaps), [field, scale, colormaps]);
    const section = useMemo(() => grid && prepareSection(grid, scale, colors, field.overlay), [grid, scale, colors, field]);
    const [isZoomKnown, setZoomKnown] = useState(readZoomUsed);
    const onZoomUsed = useCallback(() => {
        setZoomKnown(true);
        try { localStorage.setItem(ZOOM_USED_KEY, '1'); } catch { /* storage unavailable */ }
    }, []);
    const zoom = useSectionZoom({ canvasRef, size, enabled: grid !== null, onUsed: onZoomUsed });
    const view = useMemo(() => grid && viewOf(zoom.view, grid), [grid, zoom.view]);
    // The view stays through hours and fields; another line or model is another section.
    const clearZoom = zoom.clear;
    useEffect(() => clearZoom(), [clearZoom, line, model]);
    const isCoarse = useMediaQuery('(pointer: coarse)');
    const [isKeyed, setKeyed] = useState(false);
    const [announcement, setAnnouncement] = useState('');
    const isWhole = isFull(zoom.view), isNearest = isClosest(zoom.view);
    const span = view && !isWhole ? `Showing ${Math.round(view.p0)} to ${Math.round(view.p1)} hPa, ${formatKm(view.km0)} to ${formatKm(view.km1)} from A` : 'Showing the full section';
    useEffect(() => {
        if (!isZoomKnown) return;
        const timer = setTimeout(() => setAnnouncement(span), ANNOUNCE_AFTER_MS);
        return () => clearTimeout(timer);
    }, [span, isZoomKnown]);
    const { distanceUnit } = getSettings();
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
        if (!section || !view) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
        drawSection(ctx, section, { width: size.width, height: size.height, dpr, view, distance: { unit: distanceUnit, perKm: convertMeters(1000, { distanceUnit }) } });
    }, [section, view, size, distanceUnit]);

    const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (!size) return;
        zoom.onPointerMove(event);
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const area = plotArea(size.width, size.height);
        setCursor(x < area.x0 || x > area.x1 || y < area.y0 || y > area.y1 ? null : { x, y });
    };

    const area = size && plotArea(size.width, size.height);
    const reading = section && view && size && cursor ? readingAt(section, field, view, size, cursor) : null;
    const total = grid ? formatKm(grid.km[grid.km.length - 1]) : null;
    const status = state.kind === 'loading' ? loadingText(state.model, field, state.step) : '';
    const failure = state.kind === 'error' || state.kind === 'unsupported' ? state.message : null;
    const hint = !grid || status ? '' : zoom.zone === 'pressure' ? 'Scroll here to zoom height only' : zoom.zone === 'distance' ? 'Scroll here to zoom distance only'
        : isKeyed ? '+ and - zoom, arrows move, 0 resets' : isZoomKnown ? '' : isCoarse ? 'Pinch to zoom, drag to move' : 'Scroll to zoom, drag to move';
    const zoomButtons = [
        { label: 'Zoom out', keys: '-', icon: <Minus aria-hidden="true" />, isOff: isWhole, onClick: zoom.zoomOut },
        { label: 'Zoom in', keys: '+', icon: <Plus aria-hidden="true" />, isOff: isNearest, onClick: zoom.zoomIn },
        { label: 'Reset view', keys: '0', icon: <RotateCcw aria-hidden="true" />, isOff: isWhole, onClick: zoom.reset },
    ];

    return (
        <section ref={sectionRef} className={styles.section} aria-label="Cross section" onAnimationEnd={showLine}
            style={height === null ? undefined : { '--mv-section-size': `${height}px` } as React.CSSProperties}>
            <div className={styles.sectionGrip} role="separator" aria-orientation="horizontal" aria-label="Resize cross section" tabIndex={0}
                aria-valuenow={height === null ? undefined : Math.round(height)} data-dragging={dragging}
                onPointerDown={onGripDown} onKeyDown={onGripKey} />
            <div className={styles.sectionHead}>
                <h2 className={styles.sectionTitle}>Cross section <span className={styles.sectionEnds}>A to B{total && `, ${total}`}</span></h2>
                <span className={styles.sectionPicker}>
                    <select className={styles.sectionSelect} aria-label="Section field" value={fieldId} onChange={(event) => setFieldId(event.target.value as SectionFieldId)}>
                        {[...new Set(SECTION_FIELDS.map((f) => f.group))].map((group) => (
                            <optgroup key={group} label={group}>
                                {SECTION_FIELDS.filter((f) => f.group === group).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                            </optgroup>
                        ))}
                    </select>
                    <ChevronDown className={styles.sectionChevron} aria-hidden="true" />
                </span>
                {field.overlay && grid && <p className={styles.sectionKey}>{OVERLAY_KEYS[field.overlay]}</p>}
                <p className={styles.sectionStatus} data-kind={state.kind} role="status">{status}</p>
                {hint && <p className={styles.sectionHint}>{hint}</p>}
                <p className="sr-only" role="status">{announcement}</p>
                <div className={styles.sectionZoom} role="group" aria-label="Zoom">
                    {/* Off, not disabled: a disabled button drops the focus of whoever just pressed it to its limit. */}
                    {zoomButtons.map(({ label, keys, icon, isOff, onClick }) => (
                        <button key={label} type="button" className={styles.close} aria-label={label} title={`${label} (${keys})`} aria-disabled={isOff || !grid}
                            onClick={() => { if (!isOff && grid) onClick(); }}>{icon}</button>
                    ))}
                </div>
                <button type="button" className={styles.close} aria-label="Close cross section" onClick={onClose}><X aria-hidden="true" /></button>
            </div>
            <div ref={plotRef} className={styles.sectionPlot} data-loading={state.kind === 'loading'} role="group" aria-label="Cross section plot" tabIndex={0}
                onKeyDown={zoom.onKeyDown} onFocus={(event) => setKeyed(event.currentTarget.matches(':focus-visible'))} onBlur={() => setKeyed(false)}>
                <canvas ref={canvasRef} className={styles.sectionCanvas} data-zone={zoom.zone} data-dragging={zoom.isDragging} {...zoom.canvasHandlers}
                    onPointerMove={onPointerMove} onPointerLeave={() => { setCursor(null); zoom.onPointerLeave(); }} role="img"
                    aria-label={`${field.label} cross section${total ? `, ${total} from A to B` : ''}`} />
                {failure && <p className={styles.sectionFailure} role="alert">{failure}</p>}
                {reading && cursor && area && (
                    <div className={styles.sectionCross} style={{
                        '--mv-plot-left': `${area.x0}px`, '--mv-plot-top': `${area.y0}px`, '--mv-plot-width': `${area.x1 - area.x0}px`, '--mv-plot-height': `${area.y1 - area.y0}px`,
                        '--mv-cross-x': `${cursor.x - area.x0}px`, '--mv-cross-y': `${cursor.y - area.y0}px`,
                    } as React.CSSProperties}>
                        <p className={styles.sectionReadout} data-side={cursor.x > (area.x0 + area.x1) / 2 ? 'left' : 'right'}
                            data-edge={cursor.y - area.y0 < READOUT_CLEARANCE_REM * rootFontSizePx() ? 'below' : 'above'}>
                            <strong>{reading.value}</strong> {reading.place}
                        </p>
                    </div>
                )}
            </div>
        </section>
    );
}
