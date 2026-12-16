'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { VOLUME_KM_PER_KFT, VOLUME_TOP_KM } from '@/config/mrmsVolume';
import { milesOf } from '@edgewarn/web-utils/mrms';
import { profileColumns, sampleColumn, sampleProfile, verticalValue } from '@edgewarn/web-utils/mrms';
import { polarColumn, polarProfile, polarValueAt } from '@edgewarn/web-utils/nexrad';
import type { RadarVolumeApi } from '../../hooks/useRadarVolume';
import { formatValue, isHidden, rampIndex, type FieldScale } from './volumeColor';
import { polarStatus, volumeStatus } from './volumeStatus';
import { LiveAnnouncer } from '../../a11y/LiveAnnouncer';
import { lengthToken } from './volumeTokens';
import { useElementSize } from './useElementSize';
import styles from './radarVolume.module.css';

interface ProfileViewProps {
    volume: RadarVolumeApi;
    scale: FieldScale;
    onReadout: (text: string) => void;
}

interface Plot { left: number; top: number; width: number; height: number }

const GROUND_BAND_KM = 0.5;
const MIN_ROWS = 2;
/** One image row per this many plot pixels; the browser smooths the rest. */
const PIXELS_PER_ROW = 2;
const MI_STEPS = [1, 2, 5, 10];
/** One column per this much of the line when reading a station's sweeps (about the MRMS cell). */
const POLAR_COLUMN_M = 1112;

/** One distance–height section: how many columns, the lowest height drawn, and the value at a column and height. */
interface Section {
    n: number;
    floorKm: number;
    valueAt: (column: number, zKm: number) => number;
    /** Value above a map position, for the hover readout. */
    probe: (lat: number, lng: number, zKm: number) => number;
}

/** Pick a tick spacing (mi) that gives at most ~8 labels. */
function mileStep(length: number): number {
    return MI_STEPS.find((step) => length / step <= 8) ?? 10;
}

/** The distance–height section along the profile line, drawn on one canvas. */
export function ProfileView({ volume, scale, onReadout }: ProfileViewProps) {
    const { line, lineRegion, dataVersion, setHover, polar, lineRange } = volume;
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const baseRef = useRef<HTMLCanvasElement | null>(null);
    const imageRef = useRef<HTMLCanvasElement | null>(null);
    const plotRef = useRef<Plot>({ left: 0, top: 0, width: 0, height: 0 });
    const size = useElementSize(stageRef);
    const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
    const [baseVersion, setBaseVersion] = useState(0);

    // The section reads either the MRMS levels or, in radar mode, the station's sweeps gate by gate.
    const section = useMemo<Section | null>(() => {
        if (!line) return null;
        if (volume.station) {
            if (!polar || lineRange?.verdict === 'outside') return null;
            const columns = polarProfile(polar.field, polar.site, line.a, line.b, profileColumns(line.lengthM, POLAR_COLUMN_M));
            return {
                n: columns.length,
                floorKm: (polar.site.elevationMeters ?? 0) / 1000,
                valueAt: (column, zKm) => polarValueAt(columns[column], zKm),
                probe: (lat, lng, zKm) => polarValueAt(polarColumn(polar.field, polar.site, lat, lng), zKm),
            };
        }
        if (!lineRegion) return null;
        const source = { rect: lineRegion.rect, data: lineRegion.data };
        const samples = sampleProfile(source, line.a, line.b);
        const heights = lineRegion.levels.map((l) => l.levelKm);
        const usable = lineRegion.data.map((d, i) => d !== null && !lineRegion.missing[i]);
        return {
            n: samples.n,
            floorKm: heights[0],
            valueAt: (column, zKm) => verticalValue(samples.values.subarray(column * samples.nLevels, (column + 1) * samples.nLevels), usable, heights, zKm),
            probe: (lat, lng, zKm) => verticalValue(sampleColumn(source, lat, lng), usable, heights, zKm),
        };
        // dataVersion changes as levels or elevations arrive; the region object is mutated in place
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lineRegion, line, polar, lineRange, volume.station, dataVersion]);

    // The section itself: redrawn only when data, field, size or the line changes.
    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        const stage = stageRef.current;
        if (!canvas || !stage || size.width === 0 || size.height === 0) return;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.round(size.width * dpr), h = Math.round(size.height * dpr);
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const base = (baseRef.current ??= document.createElement('canvas'));
        base.width = w; base.height = h;
        const ctx = base.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size.width, size.height);
        const style = getComputedStyle(stage);
        const padL = lengthToken(style, '--rv-plot-pad-left'), padR = lengthToken(style, '--rv-plot-pad-right');
        const padT = lengthToken(style, '--rv-plot-pad-top'), padB = lengthToken(style, '--rv-plot-pad-bottom');
        const plot: Plot = { left: padL, top: padT, width: Math.max(1, size.width - padL - padR), height: Math.max(1, size.height - padT - padB) };
        plotRef.current = plot;
        const color = (name: string) => style.getPropertyValue(name).trim();
        const fontSize = lengthToken(style, '--rv-text-3xs');
        const tick = lengthToken(style, '--rv-tick');
        const gap = tick + lengthToken(style, '--rv-hairline');

        if (section) {
            const rows = Math.max(MIN_ROWS, Math.round(plot.height / PIXELS_PER_ROW));
            const image = (imageRef.current ??= document.createElement('canvas'));
            if (image.width !== section.n || image.height !== rows) { image.width = section.n; image.height = rows; }
            const ictx = image.getContext('2d')!;
            const pixels = ictx.createImageData(section.n, rows);
            const { ramp } = scale;
            for (let r = 0; r < rows; r++) {
                const z = VOLUME_TOP_KM * (1 - (r + 0.5) / rows);
                if (z < section.floorKm - GROUND_BAND_KM / 4) continue;
                for (let c = 0; c < section.n; c++) {
                    const v = section.valueAt(c, z);
                    if (isHidden(scale, v)) continue;
                    const o = (r * section.n + c) * 4, i = rampIndex(scale, v) * 4;
                    pixels.data[o] = ramp[i]; pixels.data[o + 1] = ramp[i + 1]; pixels.data[o + 2] = ramp[i + 2]; pixels.data[o + 3] = ramp[i + 3];
                }
            }
            ictx.putImageData(pixels, 0, 0);
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(image, plot.left, plot.top, plot.width, plot.height);
        }

        // Ground band under the lowest level.
        const groundY = plot.top + plot.height * (1 - (section?.floorKm ?? 0.5) / VOLUME_TOP_KM);
        ctx.fillStyle = color('--rv-ground');
        ctx.fillRect(plot.left, groundY, plot.width, plot.top + plot.height - groundY);

        // Axes: km on the left, kft on the right, miles along the bottom.
        const lengthMi = line ? milesOf(line.lengthM) : 0;
        ctx.font = `${fontSize}px ${color('--rv-mono')}`;
        ctx.strokeStyle = color('--rv-grid');
        ctx.lineWidth = lengthToken(style, '--rv-hairline') || 1;
        ctx.fillStyle = color('--rv-faint');
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';
        for (let km = 0; km <= VOLUME_TOP_KM; km += 4) {
            const y = plot.top + plot.height * (1 - km / VOLUME_TOP_KM);
            ctx.beginPath(); ctx.moveTo(plot.left, y); ctx.lineTo(plot.left + plot.width, y); ctx.stroke();
            ctx.fillText(`${km}`, plot.left - gap, y);
        }
        ctx.textAlign = 'left';
        for (let kft = 0; kft <= 60; kft += 10) {
            const y = plot.top + plot.height * (1 - (kft * VOLUME_KM_PER_KFT) / VOLUME_TOP_KM);
            ctx.fillText(`${kft}`, plot.left + plot.width + gap, y);
        }
        for (const [label, x, rotation] of [['km MSL', fontSize, -Math.PI / 2], ['kft', size.width - fontSize, Math.PI / 2]] as const) {
            ctx.save();
            ctx.translate(x, plot.top + plot.height / 2);
            ctx.rotate(rotation);
            ctx.textAlign = 'center';
            ctx.fillText(label, 0, 0);
            ctx.restore();
        }
        if (lengthMi > 0) {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            const step = mileStep(lengthMi);
            for (let mi = 0; mi <= lengthMi + 1e-6; mi += step) {
                const x = plot.left + (plot.width * mi) / lengthMi;
                ctx.beginPath(); ctx.moveTo(x, plot.top + plot.height); ctx.lineTo(x, plot.top + plot.height + tick); ctx.stroke();
                ctx.fillText(`${mi} mi`, x, plot.top + plot.height + gap);
            }
        }
        ctx.fillStyle = color('--rv-draw');
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillText('A', plot.left + tick, plot.top + tick);
        ctx.textAlign = 'right';
        ctx.fillText('B', plot.left + plot.width - tick, plot.top + tick);
        setBaseVersion((n) => n + 1);
    }, [section, line, scale, size.width, size.height]);

    // The crosshair is drawn over a copy of the section, so moving the mouse never redraws the data.
    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        const base = baseRef.current;
        const stage = stageRef.current;
        if (!canvas || !base || !stage || canvas.width === 0) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(base, 0, 0);
        if (!cursor) return;
        const style = getComputedStyle(stage);
        const plot = plotRef.current;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.strokeStyle = style.getPropertyValue('--rv-hover').trim();
        ctx.lineWidth = lengthToken(style, '--rv-hairline') || 1;
        ctx.setLineDash([lengthToken(style, '--rv-dash-on'), lengthToken(style, '--rv-dash-off')]);
        ctx.beginPath();
        ctx.moveTo(cursor.x, plot.top); ctx.lineTo(cursor.x, plot.top + plot.height);
        ctx.moveTo(plot.left, cursor.y); ctx.lineTo(plot.left + plot.width, cursor.y);
        ctx.stroke();
    }, [cursor, baseVersion]);

    const point = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const plot = plotRef.current;
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        if (!line || !section || x < plot.left || x > plot.left + plot.width || y < plot.top || y > plot.top + plot.height) return null;
        return { x, y, t: (x - plot.left) / plot.width, z: VOLUME_TOP_KM * (1 - (y - plot.top) / plot.height) };
    }, [line, section]);

    const onMove = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
        const p = point(event);
        if (!p || !line || !section) {
            setCursor(null); setHover(null); onReadout('');
            return;
        }
        const lat = line.a.lat + (line.b.lat - line.a.lat) * p.t, lng = line.a.lng + (line.b.lng - line.a.lng) * p.t;
        const value = p.z < section.floorKm - GROUND_BAND_KM / 4 ? NaN : section.probe(lat, lng, p.z);
        setCursor({ x: p.x, y: p.y });
        setHover({ lat, lng });
        onReadout(`${milesOf(line.lengthM * p.t).toFixed(1)} mi · ${p.z.toFixed(1)} km (${(p.z / VOLUME_KM_PER_KFT).toFixed(0)} kft) · ${formatValue(scale, value)} · ${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lng).toFixed(2)}°${lng >= 0 ? 'E' : 'W'}`);
    }, [point, line, section, scale, setHover, onReadout]);

    const onLeave = useCallback(() => {
        setCursor(null); setHover(null); onReadout('');
    }, [setHover, onReadout]);

    useEffect(() => () => setHover(null), [setHover]);

    const scanKnown = volume.scans[volume.field] !== undefined;
    const status = volume.station ? polarStatus(volume, lineRange, scanKnown, 'line') : volumeStatus(lineRegion, scanKnown, volume.timeNote);
    return (
        <div ref={stageRef} className={styles.stage}>
            <canvas ref={canvasRef} className={styles.canvas} onPointerMove={onMove} onPointerLeave={onLeave} aria-label="Vertical profile along the line" role="img" />
            <span className={styles.chip} data-busy={status.busy} data-warn={status.warn}>{status.text}</span>
            <LiveAnnouncer text={status.announce ?? ''} />
        </div>
    );
}
