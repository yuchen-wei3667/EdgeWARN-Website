/**
 * Geometry for small time series charts (the map popups, the dashboard's river chart). Places are 0..1 from
 * the left and the top, so HTML labels and a stretched SVG can share them. Imports nothing (see `format.ts`).
 */

export interface SeriesPoint {
    /** Epoch milliseconds. */
    t: number;
    v: number;
}

export interface SeriesScale {
    t0: number;
    t1: number;
    lo: number;
    hi: number;
}

/** The SVG's own units; it is stretched to the plot, and the line keeps its width. */
export const SERIES_VIEW_W = 1000;
export const SERIES_VIEW_H = 100;

/** Where a point sits in the plot, each 0..1 from the left and from the top. */
export function placeInSeries(scale: SeriesScale, point: SeriesPoint): [number, number] {
    const span = scale.t1 - scale.t0;
    return [span > 0 ? (point.t - scale.t0) / span : 1, 1 - (point.v - scale.lo) / (scale.hi - scale.lo)];
}

/** Runs of points with no gap longer than `gapMs`, so an outage breaks the line instead of being bridged. */
function seriesRuns(points: readonly SeriesPoint[], gapMs: number): SeriesPoint[][] {
    const runs: SeriesPoint[][] = [];
    let run: SeriesPoint[] = [];
    for (const point of points) {
        if (run.length > 0 && point.t - run[run.length - 1].t > gapMs) {
            runs.push(run);
            run = [];
        }
        run.push(point);
    }
    if (run.length > 0) runs.push(run);
    return runs;
}

/** SVG path data for the line and the area under it, in the `SERIES_VIEW_*` box. */
export function seriesPaths(points: readonly SeriesPoint[], scale: SeriesScale, gapMs: number): { line: string; area: string } {
    let line = '';
    let area = '';
    for (const run of seriesRuns(points, gapMs)) {
        const xy = run.map((point) => {
            const [x, y] = placeInSeries(scale, point);
            return `${(x * SERIES_VIEW_W).toFixed(1)} ${(y * SERIES_VIEW_H).toFixed(1)}`;
        });
        const first = xy[0].split(' ')[0];
        const last = xy[xy.length - 1].split(' ')[0];
        line += `M${xy.join('L')}`;
        area += `M${first} ${SERIES_VIEW_H}L${xy.join('L')}L${last} ${SERIES_VIEW_H}Z`;
    }
    return { line, area };
}

/** The point whose time is nearest `t`; `points` are oldest first and not empty. */
export function nearestInSeries(points: readonly SeriesPoint[], t: number): SeriesPoint {
    let low = 0;
    let high = points.length - 1;
    while (high - low > 1) {
        const mid = (low + high) >> 1;
        if (points[mid].t <= t) low = mid;
        else high = mid;
    }
    return Math.abs(points[high].t - t) < Math.abs(points[low].t - t) ? points[high] : points[low];
}
