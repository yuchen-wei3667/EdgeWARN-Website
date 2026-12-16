import { OmDataType, OmFileReader } from '@openmeteo/file-reader';
import { ExpiringMap } from '../../helpers/expiringMap.ts';
import type { PointSeriesDone, PointSeriesMessage, PointSeriesRequest, PointSeriesVariable, PointStaticRequest, PointWorkerResponse } from '../pointSeriesProtocol.ts';
import { ModelHttpError, ModelMissing, RangeSource, type RangeReadStats } from '@edgewarn/web-utils/models';
import { OmSpatialChildren, pool } from './spatialChildren.ts';

/**
 * Reads one grid position of a whole run out of Open-Meteo's copy, in the point worker (or in Node for tests). Two
 * layouts, both pinned to one run:
 * - `data_run/`: one `.om` per variable of `[row, column, time]`, every step in one small chunk per cell. About 2 KB
 *   and three requests a variable. Open-Meteo keeps only some cycles there (HRRR: every third), about 90 min late.
 * - `data_spatial/`: one `.om` per valid time with every variable as a `[row, column]` child in 32 x 32 chunks. About
 *   three small requests a variable a step; every cycle, and steps appear while the run is still being written.
 * Either is far cheaper than the GRIB2 path's whole-domain message per step. The OM adapters in this directory
 * are the only users of Open-Meteo's GPL-2.0 reader (`@openmeteo/file-reader`); see THIRD_PARTY_NOTICES.md.
 */

/** A `meta.json` answer is reused this long; a run still being written, or missing, is asked again sooner. */
const META_TTL_MS = 10 * 60_000;
const OPEN_META_TTL_MS = 60_000;
const MISSING_META_TTL_MS = 2 * 60_000;
/** Step files read at once. */
const STEP_CONCURRENCY = 6;
/**
 * The end of a `data_spatial/` step file read when it is opened. Its root and a child's header and name sit up to ~7 KB
 * from the end (HRRR, measured), so 4 KB left two more round trips per file.
 */
const SPATIAL_TAIL_BYTES = 8192;

/** What a run's `meta.json` says: the write it is at, whether the run is finished, its variables and its listed valid times (ms). */
export interface RunMeta { version: string; complete: boolean; variables: ReadonlySet<string>; validTimes: readonly number[] }

/** The cells under a fractional position, clamped to the grid, and each one's weight. */
export function pointCells(i: number, j: number, nx: number, ny: number, nearest: boolean) {
    if (nearest) {
        const x = Math.min(nx - 1, Math.max(0, Math.round(i)));
        const y = Math.min(ny - 1, Math.max(0, Math.round(j)));
        return { x0: x, y0: y, width: 1, height: 1, weights: [1] };
    }
    const x0 = Math.min(nx - 2, Math.max(0, Math.floor(i)));
    const y0 = Math.min(ny - 2, Math.max(0, Math.floor(j)));
    const fx = Math.min(1, Math.max(0, i - x0));
    const fy = Math.min(1, Math.max(0, j - y0));
    // Row-major [row][column]: (x0, y0), (x0 + 1, y0), (x0, y0 + 1), (x0 + 1, y0 + 1).
    return { x0, y0, width: 2, height: 2, weights: [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy] };
}

/** `2026-10-29T13:00Z` (a `meta.json` valid time) as ms, and the `data_spatial/` file name of a valid time. */
const parseValidTime = (text: string): number => Date.parse(text.endsWith('Z') ? text.replace(/Z$/, ':00Z') : text);
export const spatialFileName = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace(':', '')}.om`;

const weigh = (block: Float32Array, weights: readonly number[], stride: number, t: number): number => {
    let sum = 0;
    for (let c = 0; c < weights.length; c++) sum += block[c * stride + t] * weights[c];
    return sum;
};

export class OmPointRunner {
    private readonly post: (message: PointWorkerResponse) => void;
    private readonly fetchImpl: typeof fetch;
    private readonly source: RangeSource;
    private meta = new ExpiringMap<string, Promise<RunMeta>>();
    private children = new OmSpatialChildren();
    private active = new Map<number, AbortController>();

    constructor(options: { post: (message: PointWorkerResponse) => void; fetch?: typeof fetch; cacheBytes?: number }) {
        this.post = options.post;
        this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
        this.source = new RangeSource({ fetch: this.fetchImpl, maxBytes: options.cacheBytes ?? 8 * 1024 * 1024 });
    }

    async handle(message: PointSeriesMessage): Promise<void> {
        if (message.type === 'cancel') { this.active.get(message.id)?.abort(); return; }
        const controller = new AbortController();
        this.active.set(message.id, controller);
        const t0 = Date.now();
        const stats: RangeReadStats = { bytesFetched: 0, requests: 0, reads: [] };
        try {
            if (message.type === 'static') {
                const value = await this.readStatic(message, stats, controller.signal);
                if (controller.signal.aborted) return;
                this.post({ type: 'static', id: message.id, value, bytesFetched: stats.bytesFetched, requests: stats.requests });
                return;
            }
            const read = (message.runUrl ? await this.readRun(message, message.runUrl, stats, controller.signal) : null)
                ?? await this.readSpatial(message, stats, controller.signal);
            if (controller.signal.aborted) return;
            this.post({ type: 'series', id: message.id, ...read, reads: stats.reads, bytesFetched: stats.bytesFetched, requests: stats.requests, ms: Date.now() - t0 });
        } catch (error) {
            if (controller.signal.aborted) return;
            const status = error instanceof ModelHttpError ? error.status : 0;
            this.post({
                type: 'error', id: message.id, message: (error as Error)?.message ?? String(error),
                missing: error instanceof ModelMissing || status === 403 || status === 404,
            });
        } finally {
            this.active.delete(message.id);
        }
    }

    /**
     * One cell of a static 2-D array (`[row, column]`, e.g. a model's terrain height). Its bytes never change, so they
     * are cached under one version.
     */
    private async readStatic(req: PointStaticRequest, stats: RangeReadStats, signal: AbortSignal): Promise<number> {
        const reader = await OmFileReader.create(this.source.backend(req.url, 'static', stats, signal, SPATIAL_TAIL_BYTES));
        try {
            const dims = reader.getDimensions();
            if (dims.length !== 2) throw new Error(`${req.url} is not a [row, column] array`);
            const cells = pointCells(req.i, req.j, dims[1], dims[0], true);
            const block = await reader.read({
                type: OmDataType.FloatArray, signal,
                ranges: [{ start: cells.y0, end: cells.y0 + 1 }, { start: cells.x0, end: cells.x0 + 1 }],
            });
            return block[0];
        } finally {
            reader.dispose();
        }
    }

    /**
     * A run's `meta.json`. Not tied to one request's signal: the answer is shared by every request for the run, so a
     * caller that wants the listed times (the sounding source) reads them here without a second fetch.
     */
    describeRun(dir: string, stats: RangeReadStats): Promise<RunMeta> {
        let meta = this.meta.get(dir);
        if (meta) return meta;
        const url = `${dir}/meta.json`;
        meta = (async () => {
            // Revalidate: a run's copy grows while it is written, and can be rewritten under the same name.
            const res = await this.fetchImpl(url, { cache: 'no-cache', signal: AbortSignal.timeout(15_000) });
            if (!res.ok) throw new ModelHttpError(res.status, url);
            const text = await res.text();
            stats.bytesFetched += new TextEncoder().encode(text).byteLength;
            stats.requests++;
            const json = JSON.parse(text) as { created_at?: unknown; last_modified_time?: unknown; completed?: unknown; variables?: unknown; valid_times?: unknown };
            const version = json.created_at ?? json.last_modified_time;
            if (typeof version !== 'string' || !Array.isArray(json.variables) || !Array.isArray(json.valid_times)) throw new Error(`${url} has no version, variables or valid_times`);
            return {
                version,
                // `data_run/` is written once the run is done; `data_spatial/` says.
                complete: json.completed !== false,
                variables: new Set(json.variables.filter((v): v is string => typeof v === 'string')),
                validTimes: json.valid_times.filter((v): v is string => typeof v === 'string').map(parseValidTime).filter(Number.isFinite),
            };
        })();
        meta.then((m) => { if (!m.complete) this.meta.set(dir, meta!, OPEN_META_TTL_MS); }, (error) => {
            const missing = error instanceof ModelHttpError && (error.status === 403 || error.status === 404);
            if (missing) this.meta.set(dir, meta!, MISSING_META_TTL_MS); else this.meta.delete(dir);
        });
        this.meta.set(dir, meta, META_TTL_MS);
        return meta;
    }

    /** The `data_run/` read, or null when that layout lacks the run or a variable (the spatial one may have it). */
    private async readRun(req: PointSeriesRequest, dir: string, stats: RangeReadStats, signal: AbortSignal) {
        let meta: RunMeta;
        try { meta = await this.describeRun(dir, stats); } catch (error) {
            if (error instanceof ModelHttpError && (error.status === 403 || error.status === 404)) return null;
            throw error;
        }
        if (req.variables.some((v) => !meta.variables.has(v))) return null;
        const series = await Promise.all(req.variables.map((v) => this.readRunVariable(req, `${dir}/${v}.om`, v, meta.version, stats, signal)));
        return { layout: 'run' as const, version: meta.version, complete: meta.complete, series };
    }

    private async readRunVariable(req: PointSeriesRequest, url: string, variable: string, version: string, stats: RangeReadStats, signal: AbortSignal): Promise<PointSeriesVariable> {
        const reader = await OmFileReader.create(this.source.backend(url, version, stats, signal));
        const time = await reader.getChildByName('time');
        try {
            const dims = reader.getDimensions();
            if (dims.length !== 3 || !time) throw new Error(`${url} is not a [row, column, time] series`);
            const [ny, nx, nt] = dims;
            const raw = await time.read({ type: OmDataType.Int64Array, ranges: [{ start: 0, end: nt }], signal });
            const times = Array.from(raw, (s) => Number(s) * 1000);
            const cells = pointCells(req.i, req.j, nx, ny, req.nearest);
            const block = await reader.read({
                type: OmDataType.FloatArray, signal,
                ranges: [{ start: cells.y0, end: cells.y0 + cells.height }, { start: cells.x0, end: cells.x0 + cells.width }, { start: 0, end: nt }],
            });
            return { variable, times, values: times.map((_, t) => weigh(block, cells.weights, nt, t)) };
        } finally {
            time?.dispose();
            reader.dispose();
        }
    }

    private async readSpatial(req: PointSeriesRequest, stats: RangeReadStats, signal: AbortSignal): Promise<Omit<PointSeriesDone, 'type' | 'id' | 'reads' | 'bytesFetched' | 'requests' | 'ms'>> {
        const meta = await this.describeRun(req.spatialUrl, stats);
        const absent = req.variables.filter((v) => !meta.variables.has(v));
        if (absent.length) throw new ModelMissing(`${absent.join(', ')} not in ${req.spatialUrl}`);
        const requestedTimes = req.validTimes ? new Set(req.validTimes) : null;
        const times = meta.validTimes.filter(time => !requestedTimes || requestedTimes.has(time));
        const values = req.variables.map(() => times.map(() => Number.NaN));
        const total = req.variables.length * times.length;
        let finished = 0;
        const readStep = async (k: number) => {
            const url = `${req.spatialUrl}/${spatialFileName(times[k])}`;
            let reader: OmFileReader;
            // A step file is written once before `meta.json` lists it, so its bytes outlive the run's (moving) version.
            try { reader = await OmFileReader.create(this.source.backend(url, 'listed', stats, signal, SPATIAL_TAIL_BYTES)); } catch (error) {
                // Listed but not there (yet): that step stays missing and comes from GRIB2.
                if (error instanceof ModelHttpError && (error.status === 403 || error.status === 404)) return;
                throw error;
            }
            try {
                const readVariable = async (v: number) => {
                    const child = await this.children.find(reader, req.model, req.variables[v]);
                    if (child) {
                        try {
                            const dims = child.getDimensions();
                            if (dims.length !== 2) throw new Error(`${url} ${req.variables[v]} is not a [row, column] field`);
                            const cells = pointCells(req.i, req.j, dims[1], dims[0], req.nearest);
                            const block = await child.read({
                                type: OmDataType.FloatArray, signal,
                                ranges: [{ start: cells.y0, end: cells.y0 + cells.height }, { start: cells.x0, end: cells.x0 + cells.width }],
                            });
                            values[v][k] = weigh(block, cells.weights, 1, 0);
                        } finally {
                            child.dispose();
                        }
                    }
                    if (req.progress && !signal.aborted) this.post({ type: 'progress', id: req.id, done: ++finished, total });
                };
                await pool(req.variables.map((_, v) => v), req.variableConcurrency ?? 1, readVariable);
            } finally {
                reader.dispose();
            }
        };
        // One file teaches the child order and the rest then open their variables directly. A forecast step, not the
        // analysis (fewer children), so the order it teaches fits the most files.
        const first = Math.min(1, times.length - 1);
        const learned = this.children.learned(req.model);
        if (!learned && first >= 0) await readStep(first);
        await pool(times.map((_, k) => k).filter((k) => learned || k !== first), STEP_CONCURRENCY, readStep);
        return {
            layout: 'spatial', version: meta.version, complete: meta.complete,
            series: req.variables.map((variable, v) => ({ variable, times: [...times], values: values[v] })),
        };
    }
}
