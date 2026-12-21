import { mapValueToRgba, type Colormap } from '@edgewarn/web-utils/colormap';
import { contourTexels } from '@edgewarn/web-utils/models';
import { CROSS_SECTION_PLOT as PLOT } from '@/config/crossSection';
import type { SectionGrid } from '@/utils/models/crossSection';

/**
 * Drawing a cross section on a canvas: distance across, pressure up on a log scale (so the troposphere is not squashed
 * into the top), the field as colour, isentropes as lines and the ground in navy. The geometry helpers are pure so the
 * hover readout and the tests use the same mapping as the picture.
 */

interface PlotArea { x0: number; x1: number; y0: number; y1: number }

export function plotArea(width: number, height: number): PlotArea {
    const m = PLOT.margin;
    return { x0: m.left, x1: Math.max(m.left + 1, width - m.right), y0: m.top, y1: Math.max(m.top + 1, height - m.bottom) };
}

const bottomOf = (grid: SectionGrid) => grid.levels[0];
const topOf = (grid: SectionGrid) => grid.levels[grid.levels.length - 1];

/** Screen y of a pressure (log scale, highest pressure at the bottom). */
export function yOfPressure(p: number, grid: SectionGrid, area: PlotArea): number {
    const f = Math.log(bottomOf(grid) / p) / Math.log(bottomOf(grid) / topOf(grid));
    return area.y1 - f * (area.y1 - area.y0);
}

export function pressureOfY(y: number, grid: SectionGrid, area: PlotArea): number {
    const f = (area.y1 - y) / (area.y1 - area.y0);
    return bottomOf(grid) * Math.pow(topOf(grid) / bottomOf(grid), f);
}

/** Fractional sample index under a screen x. */
export function sampleOfX(x: number, grid: SectionGrid, area: PlotArea): number {
    const total = grid.km[grid.km.length - 1] || 1;
    const km = ((x - area.x0) / (area.x1 - area.x0)) * total;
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

interface DrawOptions {
    width: number;
    height: number;
    dpr: number;
    colormap: Colormap | null;
    /** Distance and pressure labels in the person's units. */
    formatKm: (km: number) => string;
    formatPressure: (hpa: number) => string;
    formatValue: (value: number) => string;
}

export function drawSection(ctx: CanvasRenderingContext2D, grid: SectionGrid, opts: DrawOptions): void {
    const { width, height, dpr } = opts;
    const area = plotArea(width, height);
    const n = grid.km.length, rows = grid.levels.length;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    // The field, one device pixel at a time inside the plot area.
    const px0 = Math.round(area.x0 * dpr), px1 = Math.round(area.x1 * dpr), py0 = Math.round(area.y0 * dpr), py1 = Math.round(area.y1 * dpr);
    const w = px1 - px0, h = py1 - py0;
    if (w > 0 && h > 0 && opts.colormap) {
        const image = ctx.createImageData(w, h);
        const ks = Float32Array.from({ length: w }, (_, x) => sampleOfX((px0 + x + 0.5) / dpr, grid, area));
        const range = opts.colormap.range;
        for (let y = 0; y < h; y++) {
            const r = rowOfPressure(pressureOfY((py0 + y + 0.5) / dpr, grid, area), grid.levels);
            for (let x = 0; x < w; x++) {
                const v = valueAt(grid.values, n, rows, ks[x], r);
                if (!Number.isFinite(v)) continue;
                // Opaque: a map colour scale fades its low end out to show the basemap, which a section does not have.
                const [cr, cg, cb] = mapValueToRgba(v, opts.colormap, range);
                const o = (y * w + x) * 4;
                image.data[o] = cr; image.data[o + 1] = cg; image.data[o + 2] = cb; image.data[o + 3] = 255;
            }
        }
        ctx.putImageData(image, px0, py0);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const xOfKm = (km: number) => area.x0 + (km / (grid.km[n - 1] || 1)) * (area.x1 - area.x0);
    const xOfSample = (k: number) => {
        const k0 = Math.min(n - 2, Math.max(0, Math.floor(k)));
        return xOfKm(grid.km[k0] + (k - k0) * (grid.km[k0 + 1] - grid.km[k0]));
    };
    const yOfRow = (r: number) => {
        const r0 = Math.min(rows - 2, Math.floor(r));
        const p = Math.exp(Math.log(grid.levels[r0]) + (r - r0) * (Math.log(grid.levels[r0 + 1]) - Math.log(grid.levels[r0])));
        return yOfPressure(p, grid, area);
    };

    // Isentropes.
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
    ctx.clip();
    const lines = contourTexels({ nx: n, ny: rows, factor: 1, values: grid.theta }, PLOT.thetaInterval);
    for (const line of lines) {
        if (line.level > PLOT.thetaMax) continue;
        const major = Math.round(line.level / PLOT.thetaInterval) % PLOT.thetaMajorEvery === 0;
        const width = major ? PLOT.thetaMajorWidth : PLOT.thetaWidth;
        ctx.beginPath();
        line.points.forEach(([c, r], i) => (i ? ctx.lineTo(xOfSample(c), yOfRow(r)) : ctx.moveTo(xOfSample(c), yOfRow(r))));
        // A dark halo under the light line keeps it readable over the pale ends of a colour scale.
        ctx.strokeStyle = PLOT.thetaHalo;
        ctx.lineWidth = width + PLOT.thetaHaloWidth;
        ctx.stroke();
        ctx.strokeStyle = PLOT.theta;
        ctx.lineWidth = width;
        ctx.stroke();
    }

    // The ground, from the surface pressure down.
    if (grid.surfaceP) {
        ctx.beginPath();
        ctx.moveTo(area.x0, area.y1);
        grid.km.forEach((km, k) => ctx.lineTo(xOfKm(km), Math.min(area.y1, yOfPressure(Math.min(grid.surfaceP![k], bottomOf(grid)), grid, area))));
        ctx.lineTo(area.x1, area.y1);
        ctx.closePath();
        ctx.fillStyle = PLOT.terrain;
        ctx.fill();
        ctx.strokeStyle = PLOT.terrainEdge;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
    ctx.restore();

    // Axes: pressure on the left, distance below.
    ctx.font = PLOT.font;
    ctx.fillStyle = PLOT.text;
    ctx.strokeStyle = PLOT.grid;
    ctx.lineWidth = 1;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (const p of PLOT.pressureTicks) {
        if (p > bottomOf(grid) || p < topOf(grid)) continue;
        const y = yOfPressure(p, grid, area);
        ctx.beginPath();
        ctx.moveTo(area.x0, y);
        ctx.lineTo(area.x1, y);
        ctx.stroke();
        ctx.fillText(opts.formatPressure(p), area.x0 - 6, y);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const total = grid.km[n - 1] || 0;
    const ticks = 5;
    for (let t = 0; t <= ticks; t++) {
        const km = (total * t) / ticks;
        ctx.fillText(opts.formatKm(km), xOfKm(km), area.y1 + 6);
    }

    // Colour bar on the right.
    if (opts.colormap) {
        const [lo, hi] = opts.colormap.range;
        const bx = area.x1 + PLOT.colorBarGap;
        const bh = area.y1 - area.y0;
        for (let y = 0; y < bh; y++) {
            const [cr, cg, cb] = mapValueToRgba(hi - ((hi - lo) * y) / bh, opts.colormap, [lo, hi]);
            ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
            ctx.fillRect(bx, area.y0 + y, PLOT.colorBarWidth, 1);
        }
        ctx.fillStyle = PLOT.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(opts.formatValue(hi), bx + PLOT.colorBarWidth + 4, area.y0);
        ctx.textBaseline = 'bottom';
        ctx.fillText(opts.formatValue(lo), bx + PLOT.colorBarWidth + 4, area.y1);
    }
}
