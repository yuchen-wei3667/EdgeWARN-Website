/**
 * A time series chart for map popups (styles in popup.css): `popSeries` builds the HTML like the
 * builders in popupHtml.ts, and `attachSeriesScrub` lets a pointer read any point off it. The readout
 * follows the pointer from pointer-down, so a touch reads the chart before it moves.
 */
import { escapeHtml } from '@/utils/helpers/html';
import { clampToRange } from '@/utils/helpers/math';

export interface SeriesPoint {
    /** Epoch milliseconds. */
    t: number;
    v: number;
}

/** The SVG's own units; it is stretched to the plot, and the line keeps its width. */
const VIEW_W = 1000;
const VIEW_H = 100;
/** Room above the highest point so the peak does not touch the edge. */
const HEADROOM = 0.1;
/** A gap longer than this breaks the line instead of bridging an outage. */
const GAP_MS = 2 * 60 * 60 * 1000;

interface SeriesScale {
    t0: number;
    t1: number;
    lo: number;
    hi: number;
}

function scaleOf(points: readonly SeriesPoint[]): SeriesScale {
    let lo = Infinity;
    let hi = -Infinity;
    for (const { v } of points) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
    }
    // A flat series sits in the middle.
    if (hi === lo) return { t0: points[0].t, t1: points[points.length - 1].t, lo: lo - 1, hi: hi + 1 };
    return { t0: points[0].t, t1: points[points.length - 1].t, lo, hi: hi + (hi - lo) * HEADROOM };
}

/** Where a point sits in the plot, each 0..1 from the left and from the top. */
function place(scale: SeriesScale, point: SeriesPoint): [number, number] {
    const span = scale.t1 - scale.t0;
    return [span > 0 ? (point.t - scale.t0) / span : 1, 1 - (point.v - scale.lo) / (scale.hi - scale.lo)];
}

/** Runs of points with no gap longer than `GAP_MS`. */
function segments(points: readonly SeriesPoint[]): SeriesPoint[][] {
    const runs: SeriesPoint[][] = [];
    let run: SeriesPoint[] = [];
    for (const point of points) {
        if (run.length > 0 && point.t - run[run.length - 1].t > GAP_MS) {
            runs.push(run);
            run = [];
        }
        run.push(point);
    }
    if (run.length > 0) runs.push(run);
    return runs;
}

function paths(points: readonly SeriesPoint[]): { line: string; area: string } {
    const scale = scaleOf(points);
    let line = '';
    let area = '';
    for (const run of segments(points)) {
        const xy = run.map((point) => {
            const [x, y] = place(scale, point);
            return `${(x * VIEW_W).toFixed(1)} ${(y * VIEW_H).toFixed(1)}`;
        });
        const first = xy[0].split(' ')[0];
        const last = xy[xy.length - 1].split(' ')[0];
        line += `M${xy.join('L')}`;
        area += `M${first} ${VIEW_H}L${xy.join('L')}L${last} ${VIEW_H}Z`;
    }
    return { line, area };
}

interface PopupSeries {
    points: readonly SeriesPoint[];
    /** Above the plot, left ("Past 7 days"). */
    label: string;
    /** Above the plot, right, while nothing is being read ("Peak 412 ft³/s"). */
    summary: string;
    /** Under the plot's left and right ends. */
    start: string;
    end: string;
    /** What a screen reader hears for the plot. */
    description: string;
}

/** Needs at least two points; build something else when there are fewer. */
export function popSeries({ points, label, summary, start, end, description }: PopupSeries): string {
    const { line, area } = paths(points);
    return '<div class="ew-pop__chart">'
        + `<div class="ew-pop__chart-head"><span>${escapeHtml(label)}</span><span data-pop-readout>${escapeHtml(summary)}</span></div>`
        + `<div class="ew-pop__plot" data-pop-scrub role="img" aria-label="${escapeHtml(description)}">`
        + `<svg viewBox="0 0 ${VIEW_W} ${VIEW_H}" preserveAspectRatio="none" aria-hidden="true">`
        + `<path class="ew-pop__area" d="${area}"/><path class="ew-pop__line" d="${line}"/></svg>`
        + '<i class="ew-pop__cursor" aria-hidden="true"></i><i class="ew-pop__mark" aria-hidden="true"></i>'
        + '</div>'
        + `<div class="ew-pop__axis"><span>${escapeHtml(start)}</span><span>${escapeHtml(end)}</span></div>`
        + '</div>';
}

/** The chart's frame with the plot shimmering, the same height as the chart that replaces it. */
export function popSeriesLoading(label: string): string {
    return '<div class="ew-pop__chart" aria-busy="true">'
        + `<div class="ew-pop__chart-head"><span>${escapeHtml(label)}</span></div>`
        + '<span class="ew-pop__skel" data-w="plot" aria-hidden="true"></span>'
        + '<div class="ew-pop__axis" aria-hidden="true"><span>&nbsp;</span></div>'
        + '</div>';
}

/** The point whose time is nearest `t`; `points` are oldest first. */
function nearest(points: readonly SeriesPoint[], t: number): SeriesPoint {
    let low = 0;
    let high = points.length - 1;
    while (high - low > 1) {
        const mid = (low + high) >> 1;
        if (points[mid].t <= t) low = mid;
        else high = mid;
    }
    return Math.abs(points[high].t - t) < Math.abs(points[low].t - t) ? points[high] : points[low];
}

/**
 * Read `points` off the chart `popSeries` built inside `root`: a cursor and dot follow the pointer and
 * the summary shows `describe` of the nearest point, back to the summary when the pointer leaves or
 * the touch lifts. Listens on `root`, so the chart can be redrawn under it.
 */
export function attachSeriesScrub(root: HTMLElement, points: readonly SeriesPoint[], describe: (point: SeriesPoint) => string): void {
    if (points.length === 0) return;
    const scale = scaleOf(points);
    const plotOf = (event: Event): HTMLElement | null => (event.target as Element | null)?.closest?.<HTMLElement>('[data-pop-scrub]') ?? null;
    const readoutOf = (plot: HTMLElement) => plot.closest('.ew-pop__chart')?.querySelector<HTMLElement>('[data-pop-readout]') ?? null;

    const show = (plot: HTMLElement, clientX: number): void => {
        const rect = plot.getBoundingClientRect();
        if (rect.width <= 0) return;
        const fraction = clampToRange((clientX - rect.left) / rect.width, 0, 1);
        const point = nearest(points, scale.t0 + fraction * (scale.t1 - scale.t0));
        const [x, y] = place(scale, point);
        plot.style.setProperty('--pp-x', `${(x * 100).toFixed(2)}%`);
        plot.style.setProperty('--pp-y', `${(y * 100).toFixed(2)}%`);
        plot.dataset.scrub = '';
        const readout = readoutOf(plot);
        if (!readout) return;
        readout.dataset.rest ??= readout.textContent ?? '';
        readout.textContent = describe(point);
    };

    const hide = (plot: HTMLElement): void => {
        delete plot.dataset.scrub;
        const readout = readoutOf(plot);
        if (readout?.dataset.rest !== undefined) {
            readout.textContent = readout.dataset.rest;
            delete readout.dataset.rest;
        }
    };

    root.addEventListener('pointerdown', (event) => {
        const plot = plotOf(event);
        if (!plot) return;
        // A touch keeps reading after it slides off the plot.
        plot.setPointerCapture?.(event.pointerId);
        show(plot, event.clientX);
    });
    root.addEventListener('pointermove', (event) => {
        const plot = plotOf(event);
        if (plot) show(plot, event.clientX);
    });
    const lift = (event: PointerEvent) => {
        const plot = plotOf(event);
        if (plot && event.pointerType !== 'mouse') hide(plot);
    };
    root.addEventListener('pointerup', lift);
    root.addEventListener('pointercancel', lift);
    root.addEventListener('pointerout', (event) => {
        const plot = plotOf(event);
        if (plot && !plot.hasPointerCapture?.(event.pointerId) && !plot.contains(event.relatedTarget as Node | null)) hide(plot);
    });
}
