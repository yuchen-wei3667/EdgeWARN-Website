import type { Map as MapLibreMap } from 'maplibre-gl';
import { STATION_PLOT_SLOTS, STATION_PLOT_WEATHER_OFFSET, barbGeometry, type StationPlotModel } from '@edgewarn/web-utils/met/plot';
import { STATION_PLOT_COLORS, STATION_PLOT_GEOMETRY } from '@/config/obsLayers';
import { stationsToDraw, type StationPlot } from './stationPlotMaplibre';
import styles from './StationPlotCanvas.module.css';

const FONT_FAMILY = 'system-ui, sans-serif';
const HALO_WIDTH = 3;
const INK_WIDTH = 1.25;
const TEXT_ALIGN = { start: 'left', middle: 'center', end: 'right' } as const;
const TEXT_COLOR: Partial<Record<StationPlotModel['texts'][number]['field'], string>> = {
    temperature: STATION_PLOT_COLORS.temperature,
    dewpoint: STATION_PLOT_COLORS.dewpoint,
};

/**
 * Surface station plots drawn on a canvas over the map: sky cover, wind barb, temperature, dewpoint,
 * coded pressure and present weather. Redrawn on every move, thinned to the plots that fit.
 */
export class StationPlotCanvasOverlay {
    private readonly map: MapLibreMap;
    private readonly canvas: HTMLCanvasElement;
    private readonly statusEl: HTMLElement;
    private plots: StationPlot[] = [];
    /** What the last draw put on screen, for finding the plot under a click. */
    private drawn: { plot: StationPlot; x: number; y: number }[] = [];
    private frame: number | null = null;
    private disposed = false;

    constructor(map: MapLibreMap) {
        this.map = map;
        this.canvas = document.createElement('canvas');
        this.canvas.className = styles.canvas;
        this.canvas.setAttribute('aria-hidden', 'true');
        this.statusEl = document.createElement('div');
        this.statusEl.className = styles.status;
        this.statusEl.setAttribute('role', 'status');
        this.statusEl.setAttribute('aria-live', 'polite');
        this.statusEl.hidden = true;
        map.getCanvasContainer().append(this.canvas, this.statusEl);
        map.on('move', this.scheduleDraw);
        map.on('resize', this.scheduleDraw);
    }

    setPlots(plots: StationPlot[]): void {
        this.plots = plots;
        this.scheduleDraw();
    }

    clear(): void {
        this.plots = [];
        this.scheduleDraw();
    }

    /** The loading note over the map: busy while an hour is read, an error line when it could not be, hidden for null. */
    setStatus(status: 'loading' | 'error' | null): void {
        this.statusEl.hidden = status === null;
        this.statusEl.dataset.phase = status ?? '';
        this.statusEl.textContent = status === 'loading' ? 'Loading METAR…' : status === 'error' ? 'METAR unavailable' : '';
    }

    /** The drawn plot nearest a screen point, within `radiusPx`, or null. */
    plotAt(point: { x: number; y: number }, radiusPx: number): StationPlot | null {
        let best: StationPlot | null = null;
        let bestDistance = radiusPx;
        for (const { plot, x, y } of this.drawn) {
            const distance = Math.hypot(x - point.x, y - point.y);
            if (distance <= bestDistance) {
                best = plot;
                bestDistance = distance;
            }
        }
        return best;
    }

    dispose(): void {
        this.disposed = true;
        this.map.off('move', this.scheduleDraw);
        this.map.off('resize', this.scheduleDraw);
        if (this.frame !== null) window.cancelAnimationFrame(this.frame);
        this.frame = null;
        this.canvas.remove();
        this.statusEl.remove();
    }

    private readonly scheduleDraw = (): void => {
        if (this.disposed || this.frame !== null) return;
        this.frame = window.requestAnimationFrame(() => {
            this.frame = null;
            this.draw();
        });
    };

    private draw(): void {
        if (this.disposed) return;
        const mapCanvas = this.map.getCanvas();
        const width = mapCanvas.clientWidth;
        const height = mapCanvas.clientHeight;
        if (width <= 0 || height <= 0) return;
        const pixelRatio = window.devicePixelRatio || 1;
        const renderWidth = Math.max(1, Math.round(width * pixelRatio));
        const renderHeight = Math.max(1, Math.round(height * pixelRatio));
        if (this.canvas.width !== renderWidth) this.canvas.width = renderWidth;
        if (this.canvas.height !== renderHeight) this.canvas.height = renderHeight;
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;
        const context = this.canvas.getContext('2d');
        if (!context) return;
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.clearRect(0, 0, width, height);
        this.drawn = [];
        if (this.plots.length === 0) return;

        const points = this.plots.map((plot) => this.map.project([plot.lon, plot.lat]));
        context.lineJoin = 'round';
        context.lineCap = 'round';
        context.textBaseline = 'middle';
        for (const index of stationsToDraw(points, { width, height })) {
            drawPlot(context, points[index].x, points[index].y, this.plots[index]);
            this.drawn.push({ plot: this.plots[index], x: points[index].x, y: points[index].y });
        }
    }
}

/** Stroke the current path twice: a dark halo, then the ink, so it reads over any basemap or radar. */
function strokeWithHalo(context: CanvasRenderingContext2D, color: string): void {
    context.strokeStyle = STATION_PLOT_COLORS.halo;
    context.lineWidth = HALO_WIDTH;
    context.stroke();
    context.strokeStyle = color;
    context.lineWidth = INK_WIDTH;
    context.stroke();
}

function drawText(context: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, sizePx: number): void {
    context.font = `600 ${sizePx}px ${FONT_FAMILY}`;
    context.strokeStyle = STATION_PLOT_COLORS.halo;
    context.lineWidth = HALO_WIDTH;
    context.strokeText(text, x, y);
    context.fillStyle = color;
    context.fillText(text, x, y);
}

/** The sky circle filled by oktas: a quarter per two eighths, a cross when obscured, M when not reported. */
function drawSky(context: CanvasRenderingContext2D, x: number, y: number, oktas: number | null): void {
    const r = STATION_PLOT_GEOMETRY.radius;
    const ink = STATION_PLOT_COLORS.ink;
    context.beginPath();
    context.arc(x, y, r, 0, Math.PI * 2);
    strokeWithHalo(context, ink);
    if (oktas === null) {
        context.textAlign = 'center';
        drawText(context, 'M', x, y, ink, STATION_PLOT_GEOMETRY.weatherFontPx);
        return;
    }
    if (oktas === 9) {
        const d = r * Math.SQRT1_2;
        context.beginPath();
        context.moveTo(x - d, y - d);
        context.lineTo(x + d, y + d);
        context.moveTo(x + d, y - d);
        context.lineTo(x - d, y + d);
        context.strokeStyle = ink;
        context.lineWidth = INK_WIDTH;
        context.stroke();
        return;
    }
    if (oktas <= 0) return;
    const start = -Math.PI / 2;
    context.beginPath();
    context.moveTo(x, y);
    context.arc(x, y, r, start, start + (Math.min(oktas, 8) / 8) * Math.PI * 2);
    context.closePath();
    context.fillStyle = ink;
    context.fill();
}

function drawWind(context: CanvasRenderingContext2D, x: number, y: number, wind: StationPlotModel['wind']): void {
    const g = STATION_PLOT_GEOMETRY;
    if (wind === null) return;
    if (wind === 'calm') {
        context.beginPath();
        context.arc(x, y, g.radius * 1.6, 0, Math.PI * 2);
        strokeWithHalo(context, STATION_PLOT_COLORS.ink);
        return;
    }
    const barb = barbGeometry(wind.dirDeg, wind.symbol, {
        radius: g.radius, length: g.barbLength, featherLength: g.featherLength, spacing: g.featherSpacing,
    });
    context.beginPath();
    for (const [x0, y0, x1, y1] of [barb.staff, ...barb.feathers]) {
        context.moveTo(x + x0, y + y0);
        context.lineTo(x + x1, y + y1);
    }
    strokeWithHalo(context, STATION_PLOT_COLORS.ink);
    for (const pennant of barb.pennants) {
        context.beginPath();
        pennant.forEach(([px, py], i) => (i === 0 ? context.moveTo(x + px, y + py) : context.lineTo(x + px, y + py)));
        context.closePath();
        context.fillStyle = STATION_PLOT_COLORS.ink;
        context.fill();
    }
}

function drawPlot(context: CanvasRenderingContext2D, x: number, y: number, plot: StationPlot): void {
    const r = STATION_PLOT_GEOMETRY.radius;
    drawWind(context, x, y, plot.model.wind);
    drawSky(context, x, y, plot.model.skyOktas);
    for (const text of plot.model.texts) {
        const slot = STATION_PLOT_SLOTS[text.slot];
        context.textAlign = TEXT_ALIGN[slot.anchor];
        drawText(context, text.text, x + slot.dx * r, y + slot.dy * r, TEXT_COLOR[text.field] ?? STATION_PLOT_COLORS.ink, STATION_PLOT_GEOMETRY.fontPx);
    }
    // No weather-symbol font is loaded, so the METAR groups themselves stand where the symbol goes.
    if (plot.model.weatherCode !== null && plot.weather) {
        context.textAlign = 'right';
        drawText(context, plot.weather, x + (STATION_PLOT_WEATHER_OFFSET.dx + 1) * r, y, STATION_PLOT_COLORS.weather, STATION_PLOT_GEOMETRY.weatherFontPx);
    }
}
