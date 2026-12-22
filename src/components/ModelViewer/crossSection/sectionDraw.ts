import { windFromComponents } from '@edgewarn/web-utils/met';
import { barbSymbol } from '@edgewarn/web-utils/met/plot';
import { contourTexels } from '@edgewarn/web-utils/models';
import { CROSS_SECTION_PLOT as PLOT } from '@/config/crossSection';
import type { SectionGrid } from '@/utils/models/crossSection';
import type { SectionColors, SectionField, SectionScale } from '@/utils/models/sectionFields';
import { barbGeometry } from '../../Sounding/soundingDraw';
import { niceStep } from '../layers/panelLayers';

/**
 * Drawing a cross section on a canvas: distance across, pressure up on a log scale (so the troposphere is not squashed
 * into the top), the field in colours that blend as the map's do with lines on a few key values, and the ground hatched. The geometry helpers
 * are pure so the hover readout and the tests use the same mapping as the picture.
 */

export interface PlotArea { x0: number; x1: number; y0: number; y1: number }
/** The part of the section on screen: distances at the left and right, pressures at the bottom and top. */
export interface SectionView { km0: number; km1: number; p0: number; p1: number }

export function plotArea(width: number, height: number): PlotArea {
    const m = PLOT.margin;
    return { x0: m.left, x1: Math.max(m.left + 1, width - m.right), y0: m.top, y1: Math.max(m.top + 1, height - m.bottom) };
}

/** Screen y of a pressure (log scale, highest pressure at the bottom). */
export function yOfPressure(p: number, view: SectionView, area: PlotArea): number {
    return area.y1 - (Math.log(view.p0 / p) / Math.log(view.p0 / view.p1)) * (area.y1 - area.y0);
}

export function pressureOfY(y: number, view: SectionView, area: PlotArea): number {
    return view.p0 * Math.pow(view.p1 / view.p0, (area.y1 - y) / (area.y1 - area.y0));
}

const xOfKm = (km: number, view: SectionView, area: PlotArea): number => area.x0 + ((km - view.km0) / (view.km1 - view.km0)) * (area.x1 - area.x0);
const kmOfX = (x: number, view: SectionView, area: PlotArea): number => view.km0 + ((x - area.x0) / (area.x1 - area.x0)) * (view.km1 - view.km0);

/** Fractional sample index under a screen x. */
export function sampleOfX(x: number, grid: SectionGrid, view: SectionView, area: PlotArea): number {
    const km = kmOfX(x, view, area);
    let k = 0;
    while (k < grid.km.length - 2 && grid.km[k + 1] < km) k++;
    const span = grid.km[k + 1] - grid.km[k] || 1;
    return Math.min(grid.km.length - 1, Math.max(0, k + (km - grid.km[k]) / span));
}

/** Fractional row of a pressure: between the two levels around it, linear in ln p. */
export function rowOfPressure(p: number, levels: readonly number[]): number {
    if (p >= levels[0]) return 0;
    for (let r = 0; r < levels.length - 1; r++) {
        if (p <= levels[r] && p >= levels[r + 1]) return r + Math.log(levels[r] / p) / Math.log(levels[r] / levels[r + 1]);
    }
    return levels.length - 1;
}

/**
 * A grid's value at a fractional sample and row, bilinear over the cells that have one. Cells under the ground are NaN;
 * leaving them out (and weighing the rest up) carries the field down to the ground line instead of stopping a whole
 * level spacing above it. NaN only when none of the four has a value.
 */
export function valueAt(values: Float32Array, n: number, rows: number, k: number, r: number): number {
    const k0 = Math.min(n - 2, Math.max(0, Math.floor(k))), r0 = Math.min(rows - 2, Math.max(0, Math.floor(r)));
    const fk = Math.min(1, Math.max(0, k - k0)), fr = Math.min(1, Math.max(0, r - r0));
    let sum = 0, weight = 0;
    const add = (kk: number, rr: number, w: number) => {
        const v = values[rr * n + kk];
        if (w > 0 && Number.isFinite(v)) { sum += v * w; weight += w; }
    };
    add(k0, r0, (1 - fk) * (1 - fr));
    add(k0 + 1, r0, fk * (1 - fr));
    add(k0, r0 + 1, (1 - fk) * fr);
    add(k0 + 1, r0 + 1, fk * fr);
    return weight > 0 ? sum / weight : Number.NaN;
}

/** Whether a point of the plot is under the ground (the surface pressure at the nearest sample). */
export function belowGround(grid: SectionGrid, k: number, p: number): boolean {
    return !!grid.surfaceP && p > grid.surfaceP[Math.round(k)];
}

/** A number as a scale writes it: whole, or with the decimals a small value needs. */
const formatNumber = (value: number, { decimals }: SectionScale): string => {
    const digits = value !== 0 && Math.abs(value) < 1 ? decimals : Math.min(decimals, 1);
    return String(Number(value.toFixed(digits)));
};

/** A display value with its unit; degrees and percent sit against the number. */
export const formatDisplay = (value: number, scale: SectionScale): string => `${formatNumber(value, scale)}${/^[°%]/.test(scale.unit) ? '' : ' '}${scale.unit}`;

/** A value for the readout: a field with two ways says which instead of showing a sign ("24 kt toward B"). */
export function formatReading(value: number, scale: SectionScale, ways?: readonly [string, string]): string {
    if (!ways) return formatDisplay(value, scale);
    const text = formatDisplay(Math.abs(value), scale);
    return Number.parseFloat(text) === 0 ? text : `${text} ${ways[value > 0 ? 0 : 1]}`;
}

/** Grids closer than this along the line are smoothed before they are coloured and lined, km. */
const SMOOTH_BELOW_KM = 10;
const SMOOTH_PASSES = 3;

/**
 * [1 2 1] along the line only. Open-Meteo rounds what it stores (HRRR temperature to 0.23 °C, humidity to 1.4%), which
 * turns a gently sloping line on a 3 km grid into steps; smoothing up the column would wear inversions away instead.
 */
export function smoothAlong(values: Float32Array, n: number, passes: number): Float32Array {
    let from = values;
    for (let pass = 0; pass < passes; pass++) {
        const to = new Float32Array(from.length);
        for (let at = 0; at < from.length; at++) {
            const k = at % n, v = from[at];
            const left = k > 0 && Number.isFinite(from[at - 1]) ? from[at - 1] : v;
            const right = k < n - 1 && Number.isFinite(from[at + 1]) ? from[at + 1] : v;
            to[at] = (left + 2 * v + right) / 4;
        }
        from = to;
    }
    return from;
}

/** A section worked out once for its scale and drawn from at any view. */
export interface PreparedSection {
    grid: SectionGrid;
    scale: SectionScale;
    colors: SectionColors;
    /** The field as places on the colour ramp (`SectionColors.positionOf`), [level][sample]. */
    positions: Float32Array;
    /** The scale's lines, in fractional [sample, row]. */
    lines: { value: number; points: [number, number][] }[];
    overlay: SectionField['overlay'];
}

/** A contour interval no field spans, so the only contour is at 0. */
const ZERO_ONLY = 1e6;

export function prepareSection(grid: SectionGrid, scale: SectionScale, colors: SectionColors, overlay?: SectionField['overlay']): PreparedSection {
    const n = grid.km.length;
    const display = Float32Array.from(grid.values, scale.toDisplay);
    const isFine = (grid.km[n - 1] || 0) / (n - 1) < SMOOTH_BELOW_KM;
    const values = scale.isSmoothed && isFine ? smoothAlong(display, n, SMOOTH_PASSES) : display;
    // The lines are not evenly spaced, so each is found as the zero of the field less its value.
    const lines = scale.lines.flatMap((value) => contourTexels({ nx: n, ny: grid.levels.length, factor: 1, values: values.map((v) => v - value) }, ZERO_ONLY)
        .map(({ points }) => ({ value, points })));
    return { grid, scale, colors, positions: values.map(colors.positionOf), lines, overlay };
}

/** Pressure labels that fit a view: the standard levels claim room first, then finer ones, down to every 10 hPa when zoomed in. */
export function pressureTicks(view: SectionView, area: PlotArea): { p: number; y: number }[] {
    const placed: { p: number; y: number }[] = [];
    const every = (step: number) => Array.from({ length: Math.floor(view.p0 / step) }, (_, k) => (k + 1) * step);
    for (const tier of [...PLOT.pressureTicks, every(50), every(25), every(10)]) {
        for (const p of tier) {
            if (p > view.p0 + 1e-6 || p < view.p1 - 1e-6) continue;
            const y = yOfPressure(p, view, area);
            if (placed.every((tick) => Math.abs(tick.y - y) >= PLOT.pressureLabelGap)) placed.push({ p, y });
        }
    }
    return placed.sort((a, b) => b.p - a.p);
}

/** Which ends of the line the view reaches. */
const endsIn = (view: SectionView, totalKm: number) => ({ a: view.km0 <= 1e-6, b: view.km1 >= totalKm - 1e-6 });

/** Round distances in the display unit, clear of the A and B badges where the view shows them. */
export function distanceTicks(view: SectionView, area: PlotArea, perKm: number, totalKm: number): { value: number; x: number }[] {
    const ends = endsIn(view, totalKm);
    const left = ends.a ? PLOT.end.clearance : 0, right = ends.b ? PLOT.end.clearance : 0;
    const from = view.km0 * perKm, to = view.km1 * perKm;
    const step = niceStep(((to - from) * PLOT.distanceLabelGap) / (area.x1 - area.x0));
    const ticks: { value: number; x: number }[] = [];
    for (let k = Math.ceil(from / step); k * step <= to; k++) {
        const x = xOfKm((k * step) / perKm, view, area);
        if (x - area.x0 >= left && area.x1 - x >= right) ticks.push({ value: Number((k * step).toPrecision(6)), x });
    }
    return ticks;
}

/** Which marks the colour bar labels: the strong line's, then the other lines', then any others with room. */
export function barLabels({ ticks, lines, strong }: SectionScale, positionOf: SectionColors['positionOf'], barHeight: number): number[] {
    const rank = (tick: number) => (tick === strong ? 0 : lines.includes(tick) ? 1 : 2);
    const placed: number[] = [];
    for (const tick of [...ticks].sort((a, b) => rank(a) - rank(b))) {
        if (placed.every((other) => Math.abs(positionOf(other) - positionOf(tick)) * barHeight >= PLOT.colorBarLabelGap)) placed.push(tick);
    }
    return placed.sort((a, b) => a - b);
}

/** The ramp's entry at a position, held at its ends. */
const rampIndex = (position: number, last: number): number => Math.min(last, Math.max(0, Math.round(position * last)));

/** The field one device pixel at a time. Each pixel row is blended from its two levels first, so the inner loop is one lerp and a lookup. */
function paintField(ctx: CanvasRenderingContext2D, section: PreparedSection, view: SectionView, area: PlotArea, dpr: number): void {
    const { grid, colors, positions } = section;
    const n = grid.km.length, rows = grid.levels.length;
    const px0 = Math.round(area.x0 * dpr), py0 = Math.round(area.y0 * dpr);
    const w = Math.round(area.x1 * dpr) - px0, h = Math.round(area.y1 * dpr) - py0;
    if (w <= 0 || h <= 0) return;
    const image = ctx.createImageData(w, h);
    const pixels = new Uint32Array(image.data.buffer);
    // Whole RGBA pixels at a time, the way an ImageData holds them.
    const ramp = new Uint32Array(colors.ramp.buffer);
    const samples = Float32Array.from({ length: w }, (_, x) => sampleOfX((px0 + x + 0.5) / dpr, grid, view, area));
    const sums = new Float32Array(n), weights = new Float32Array(n);
    const last = ramp.length - 1;
    for (let y = 0; y < h; y++) {
        const r = rowOfPressure(pressureOfY((py0 + y + 0.5) / dpr, view, area), grid.levels);
        const r0 = Math.min(rows - 2, Math.floor(r)), fr = r - r0;
        for (let k = 0; k < n; k++) {
            const low = positions[r0 * n + k], high = positions[(r0 + 1) * n + k];
            const lowWeight = low === low ? 1 - fr : 0, highWeight = high === high ? fr : 0;
            sums[k] = (lowWeight ? low * lowWeight : 0) + (highWeight ? high * highWeight : 0);
            weights[k] = lowWeight + highWeight;
        }
        for (let x = 0; x < w; x++) {
            const k0 = Math.min(n - 2, Math.floor(samples[x])), f = samples[x] - k0;
            const weight = weights[k0] * (1 - f) + weights[k0 + 1] * f;
            if (weight <= 0) continue;
            const position = (sums[k0] * (1 - f) + sums[k0 + 1] * f) / weight;
            pixels[y * w + x] = ramp[rampIndex(position, last)];
        }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(image, px0, py0);
}

type ScreenPoint = readonly [number, number];

/** Where labels go along a line: spread out, inside the plot and clear of the labels already placed. */
function labelSpots(points: readonly ScreenPoint[], area: PlotArea, placed: readonly { x: number; y: number }[]): { x: number; y: number; angle: number }[] {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    const length = lengths[lengths.length - 1];
    const spots: { x: number; y: number; angle: number }[] = [];
    if (length < PLOT.lineLabelMargin * 1.5) return spots;
    for (let target = Math.min(length / 2, PLOT.lineLabelSpacing * 0.5); target < length; target += PLOT.lineLabelSpacing) {
        let i = 1;
        while (i < lengths.length - 1 && lengths[i] < target) i++;
        const f = (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
        const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f;
        const y = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f;
        if (x < area.x0 + PLOT.lineLabelMargin || x > area.x1 - PLOT.lineLabelMargin || y < area.y0 + 10 || y > area.y1 - 10) continue;
        if ([...placed, ...spots].some((other) => Math.hypot(other.x - x, other.y - y) < PLOT.lineLabelClearance)) continue;
        // The slope over a few points either side: between two neighbours it is mostly the grid's.
        const before = points[Math.max(0, i - 4)], after = points[Math.min(points.length - 1, i + 3)];
        let angle = Math.atan2(after[1] - before[1], after[0] - before[0]);
        if (angle > Math.PI / 2) angle -= Math.PI;
        else if (angle < -Math.PI / 2) angle += Math.PI;
        spots.push({ x, y, angle });
    }
    return spots;
}

/** Strokes the lines with their values along them; returns where the values sit, for glyphs to keep clear of. */
function drawLines(ctx: CanvasRenderingContext2D, section: PreparedSection, view: SectionView, area: PlotArea): readonly { x: number; y: number }[] {
    const { grid, scale } = section;
    const n = grid.km.length, rows = grid.levels.length;
    const logs = grid.levels.map(Math.log);
    const place = ([c, r]: [number, number]): ScreenPoint => {
        const k0 = Math.min(n - 2, Math.floor(c)), r0 = Math.min(rows - 2, Math.floor(r));
        return [xOfKm(grid.km[k0] + (c - k0) * (grid.km[k0 + 1] - grid.km[k0]), view, area), yOfPressure(Math.exp(logs[r0] + (r - r0) * (logs[r0 + 1] - logs[r0])), view, area)];
    };
    const labels: { x: number; y: number; angle: number; text: string }[] = [];
    ctx.lineJoin = 'round';
    const stroke = (points: readonly ScreenPoint[], color: string, width: number) => {
        ctx.beginPath();
        points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    };
    // The strong line last, so no other crosses it.
    for (const line of [...section.lines].sort((a, b) => Number(a.value === scale.strong) - Number(b.value === scale.strong))) {
        const points = line.points.map(place);
        const width = line.value === scale.strong ? PLOT.lineStrongWidth : PLOT.lineWidth;
        stroke(points, PLOT.halo, width + PLOT.haloWidth);
        stroke(points, PLOT.ink, width);
        for (const spot of labelSpots(points, area, labels)) labels.push({ ...spot, text: formatNumber(line.value, scale) });
    }
    ctx.font = PLOT.lineLabelFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of labels) {
        ctx.save();
        ctx.translate(label.x, label.y);
        ctx.rotate(label.angle);
        ctx.strokeStyle = PLOT.halo;
        ctx.lineWidth = 4;
        ctx.strokeText(label.text, 0, 0);
        ctx.fillStyle = PLOT.ink;
        ctx.fillText(label.text, 0, 0);
        ctx.restore();
    }
    return labels;
}

/** Calls `draw` at every point of the glyph grid that is above ground and clear of the lines' labels, with its fractional sample and row. */
function eachGlyph(grid: SectionGrid, view: SectionView, area: PlotArea, labels: readonly { x: number; y: number }[], draw: (x: number, y: number, k: number, r: number) => void): void {
    const { x: dx, y: dy } = PLOT.glyphPitch, clear = PLOT.glyphLabelClearance;
    for (let y = area.y0 + dy / 2; y < area.y1; y += dy) {
        const p = pressureOfY(y, view, area), r = rowOfPressure(p, grid.levels);
        for (let x = area.x0 + dx / 2; x < area.x1; x += dx) {
            if (labels.some((label) => Math.abs(label.x - x) < clear.x && Math.abs(label.y - y) < clear.y)) continue;
            const k = sampleOfX(x, grid, view, area);
            if (!belowGround(grid, k, p)) draw(x, y, k, r);
        }
    }
}

/** Strokes (and fills) a glyph in white over a dark halo, so it shows on every colour. */
function strokeGlyph(ctx: CanvasRenderingContext2D, path: Path2D, fill?: Path2D): void {
    for (const [color, width] of [[PLOT.halo, PLOT.glyphWidth + PLOT.glyphHaloWidth], [PLOT.ink, PLOT.glyphWidth]] as const) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = width;
        ctx.stroke(path);
        if (fill) { ctx.stroke(fill); ctx.fill(fill); }
    }
}

/** Wind barbs, north up and in knots as on the map: the staff points to where the wind comes from, its middle on the point it is for. */
function drawBarbs(ctx: CanvasRenderingContext2D, grid: SectionGrid, view: SectionView, area: PlotArea, labels: readonly { x: number; y: number }[]): void {
    const { wind } = grid;
    if (!wind) return;
    const n = grid.km.length, rows = grid.levels.length;
    ctx.lineCap = 'round';
    eachGlyph(grid, view, area, labels, (x, y, k, r) => {
        const { speedMs, dirDeg } = windFromComponents(valueAt(wind.u, n, rows, k, r), valueAt(wind.v, n, rows, k, r));
        if (!Number.isFinite(speedMs)) return;
        const angle = (dirDeg * Math.PI) / 180, half = PLOT.barb.staff / 2;
        const { lines, pennants, calm } = barbGeometry(x - Math.sin(angle) * half, y + Math.cos(angle) * half, dirDeg, barbSymbol(speedMs), PLOT.barb);
        const path = new Path2D(lines);
        if (calm) path.arc(x, y, PLOT.barb.calmRadius, 0, Math.PI * 2);
        strokeGlyph(ctx, path, pennants ? new Path2D(pennants) : undefined);
    });
}

/**
 * Arrows straight up where air rises and down where it sinks, longer with each mark of the scale passed; none where it is calm. Not
 * slanted with the wind: drawn to scale that would be all but level, and exaggerated it would show slopes that are not there.
 */
function drawArrows(ctx: CanvasRenderingContext2D, { grid, scale }: PreparedSection, view: SectionView, area: PlotArea, labels: readonly { x: number; y: number }[]): void {
    const { length, perMark, head } = PLOT.arrow;
    ctx.lineCap = 'round';
    eachGlyph(grid, view, area, labels, (x, y, k, r) => {
        const value = scale.toDisplay(valueAt(grid.values, grid.km.length, grid.levels.length, k, r));
        const passed = scale.ticks.filter((tick) => tick > 0 && Math.abs(value) >= tick).length;
        if (!passed) return;
        const way = value > 0 ? -1 : 1;
        const half = ((length + perMark * (passed - 1)) / 2) * way;
        strokeGlyph(ctx, new Path2D(`M${x} ${y - half}L${x} ${y + half}M${x - head} ${y + half - head * way}L${x} ${y + half}L${x + head} ${y + half - head * way}`));
    });
}

/** The ground from the surface pressure down, hatched. */
function drawGround(ctx: CanvasRenderingContext2D, grid: SectionGrid, view: SectionView, area: PlotArea): void {
    const { surfaceP } = grid;
    if (!surfaceP) return;
    const surface = grid.km.map((km, k): ScreenPoint => [xOfKm(km, view, area), Math.min(area.y1, yOfPressure(surfaceP[k], view, area))]);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(surface[0][0], area.y1);
    for (const [x, y] of surface) ctx.lineTo(x, y);
    ctx.lineTo(surface[surface.length - 1][0], area.y1);
    ctx.closePath();
    ctx.fillStyle = PLOT.terrain;
    ctx.fill();
    ctx.clip();
    ctx.beginPath();
    const top = Math.min(...surface.map(([, y]) => y)), depth = area.y1 - top;
    for (let x = area.x0 - depth; x < area.x1; x += PLOT.terrainHatchGap) {
        ctx.moveTo(x, area.y1);
        ctx.lineTo(x + depth, top);
    }
    ctx.strokeStyle = PLOT.terrainHatch;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    surface.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = PLOT.terrainEdge;
    ctx.lineWidth = PLOT.terrainEdgeWidth;
    ctx.stroke();
}

function drawAxes(ctx: CanvasRenderingContext2D, view: SectionView, area: PlotArea, distance: DrawOptions['distance'], totalKm: number): void {
    const text = (label: string, x: number, y: number, align: CanvasTextAlign, color: string = PLOT.text) => {
        ctx.textAlign = align;
        ctx.fillStyle = color;
        ctx.fillText(label, x, y);
    };
    ctx.strokeStyle = PLOT.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
    ctx.font = PLOT.font;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = PLOT.tick;
    for (const { p, y } of pressureTicks(view, area)) {
        ctx.fillStyle = PLOT.tick;
        ctx.fillRect(area.x0 - PLOT.tickLength, Math.round(y), PLOT.tickLength, 1);
        text(String(p), area.x0 - 8, y, 'right');
    }
    text('hPa', area.x0 - 8, area.y0 / 2 - 2, 'right', PLOT.unit);
    const labelY = area.y1 + PLOT.margin.bottom / 2 + 1;
    const ticks = distanceTicks(view, area, distance.perKm, totalKm);
    ticks.forEach(({ value, x }, k) => {
        ctx.fillStyle = PLOT.tick;
        ctx.fillRect(Math.round(x), area.y1, 1, PLOT.tickLength);
        text(k === ticks.length - 1 ? `${value} ${distance.unit}` : String(value), x, labelY, 'center');
    });
}

/** The line's ends under the plot's corners, as the map letters them, while the view reaches them. */
function drawEnds(ctx: CanvasRenderingContext2D, view: SectionView, area: PlotArea, totalKm: number): void {
    const ends = endsIn(view, totalKm);
    ctx.font = PLOT.end.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [letter, x, isShown] of [['A', area.x0, ends.a], ['B', area.x1, ends.b]] as const) {
        if (!isShown) continue;
        const y = area.y1 + PLOT.margin.bottom / 2 + 1;
        ctx.beginPath();
        ctx.arc(x, y, PLOT.end.radius, 0, Math.PI * 2);
        ctx.fillStyle = PLOT.end.fill;
        ctx.fill();
        ctx.fillStyle = PLOT.end.ink;
        ctx.fillText(letter, x, y + 0.5);
    }
}

/** The ramp from bottom to top, the scale's marks ticked and as many labelled as fit, the unit once on top. */
function drawColorBar(ctx: CanvasRenderingContext2D, scale: SectionScale, { ramp, positionOf }: SectionColors, area: PlotArea): void {
    const x = area.x1 + PLOT.colorBarGap, right = x + PLOT.colorBarWidth;
    const height = area.y1 - area.y0, last = ramp.length / 4 - 1;
    const gradient = ctx.createLinearGradient(0, area.y1, 0, area.y0);
    for (let k = 0; k <= PLOT.colorBarStops; k++) {
        const at = rampIndex(k / PLOT.colorBarStops, last) * 4;
        gradient.addColorStop(k / PLOT.colorBarStops, `rgba(${ramp[at]}, ${ramp[at + 1]}, ${ramp[at + 2]}, ${ramp[at + 3] / 255})`);
    }
    ctx.fillStyle = PLOT.background;
    ctx.fillRect(x, area.y0, PLOT.colorBarWidth, height);
    ctx.fillStyle = gradient;
    ctx.fillRect(x, area.y0, PLOT.colorBarWidth, height);
    ctx.strokeStyle = PLOT.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, area.y0, PLOT.colorBarWidth, height);
    ctx.font = PLOT.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const labelled = new Set(barLabels(scale, positionOf, height));
    for (const tick of scale.ticks) {
        const y = area.y1 - positionOf(tick) * height;
        ctx.fillStyle = PLOT.tick;
        ctx.fillRect(right, Math.round(y), labelled.has(tick) ? PLOT.tickLength : PLOT.tickLength / 2, 1);
        if (!labelled.has(tick)) continue;
        ctx.fillStyle = PLOT.text;
        ctx.fillText(formatNumber(tick, scale), right + 7, y);
    }
    ctx.fillStyle = PLOT.unit;
    ctx.fillText(scale.unit, x, area.y0 / 2 - 2);
}

interface DrawOptions {
    width: number;
    height: number;
    dpr: number;
    view: SectionView;
    /** The person's distance unit, and how many of it a kilometre is. */
    distance: { unit: string; perKm: number };
}

export function drawSection(ctx: CanvasRenderingContext2D, section: PreparedSection, { width, height, dpr, view, distance }: DrawOptions): void {
    const area = plotArea(width, height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    paintField(ctx, section, view, area, dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The ground of the plot goes behind the field, where the copy lacks a value.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = PLOT.background;
    ctx.fillRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
    ctx.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
    ctx.clip();
    const labels = drawLines(ctx, section, view, area);
    drawGround(ctx, section.grid, view, area);
    // Over the ground: a glyph just above it reaches below its point, and half a barb misreads.
    if (section.overlay === 'barbs') drawBarbs(ctx, section.grid, view, area, labels);
    if (section.overlay === 'arrows') drawArrows(ctx, section, view, area, labels);
    ctx.restore();

    const totalKm = section.grid.km[section.grid.km.length - 1];
    drawAxes(ctx, view, area, distance, totalKm);
    drawEnds(ctx, view, area, totalKm);
    drawColorBar(ctx, section.scale, section.colors, area);
}
