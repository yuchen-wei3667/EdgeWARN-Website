import { OmDataType, OmFileReader } from '@openmeteo/file-reader';
import { SOUNDING_TERRAIN_NODATA_M } from '../../../config/sounding.ts';
import { ExpiringMap } from '../../helpers/expiringMap.ts';
import type { PointSectionDone, PointSectionRequest, PointSeriesDone, PointSeriesMessage, PointSeriesRequest, PointSeriesVariable, PointStaticRequest, PointWorkerResponse, SectionStage } from '../pointSeriesProtocol.ts';
import { ModelHttpError, ModelMissing, RangeSource, type RangeReadStats } from '@edgewarn/web-utils/models';
import { mergingBackend } from './mergingBackend.ts';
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
/**
 * A cross section reads all of its variables at once, so their index entries are asked for together and merge: across
 * this gap (index entries sit about 14 KB apart, chunk rows about 12 KB) into requests of at most this size.
 */
const SECTION_VARIABLE_CONCURRENCY = 256;
const SECTION_MERGE_GAP_BYTES = 16 * 1024;
const SECTION_MERGE_MAX_BYTES = 128 * 1024;
/** The end of a step file read when a section opens it: HRRR's root and all 263 variable headers sit in the last 40 KB. */
const SECTION_TAIL_BYTES = 48 * 1024;
/** Lines at one valid time whose sampled levels are kept, so going back to a field or an hour reads and decodes nothing. */
const SECTION_LINES_KEPT = 24;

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

/**
 * Bilinear (or nearest) values of a `[row, column]` array at fractional positions, reading only the chunks those cells fall in (one
 * read per chunk; the byte source merges a chunk row's neighbours into one request). A line across a 3 km grid touches
 * a dozen or two of the 32 x 32 chunks, a few KB, where the whole field is about a megabyte. A cell at or below
 * `nodata` counts as 0, before it is blended with its neighbours.
 */
export async function sampleAlong(reader: OmFileReader, is: readonly number[], js: readonly number[], signal: AbortSignal, nearest = false, nodata = -Infinity): Promise<Float32Array> {
    const dims = reader.getDimensions();
    if (dims.length !== 2) throw new Error('A cross section needs a [row, column] array');
    const [ny, nx] = dims;
    const [cy, cx] = reader.getChunkDimensions();
    const cells = is.map((i, k) => pointCells(i, js[k], nx, ny, nearest));
    const chunkOf = (x: number, y: number) => `${Math.floor(x / cx)},${Math.floor(y / cy)}`;
    const wanted = new Set<string>();
    for (const c of cells) for (let dy = 0; dy < c.height; dy++) for (let dx = 0; dx < c.width; dx++) wanted.add(chunkOf(c.x0 + dx, c.y0 + dy));
    const blocks = new Map<string, { x0: number; y0: number; width: number; data: Float32Array }>();
    await Promise.all([...wanted].map(async (key) => {
        const [bx, by] = key.split(',').map(Number);
        const x0 = bx * cx, y0 = by * cy, x1 = Math.min(nx, x0 + cx), y1 = Math.min(ny, y0 + cy);
        const data = await reader.read({ type: OmDataType.FloatArray, signal, ranges: [{ start: y0, end: y1 }, { start: x0, end: x1 }] });
        blocks.set(key, { x0, y0, width: x1 - x0, data });
    }));
    const at = (x: number, y: number): number => {
        const b = blocks.get(chunkOf(x, y))!;
        const value = b.data[(y - b.y0) * b.width + (x - b.x0)];
        return value <= nodata ? 0 : value;
    };
    return Float32Array.from(cells, (c) => {
        let sum = 0, k = 0;
        for (let dy = 0; dy < c.height; dy++) for (let dx = 0; dx < c.width; dx++) sum += at(c.x0 + dx, c.y0 + dy) * c.weights[k++];
        return sum;
    });
}

const weigh = (block: Float32Array, weights: readonly number[], stride: number, t: number): number => {
    let sum = 0;
    for (let c = 0; c < weights.length; c++) sum += block[c * stride + t] * weights[c];
    return sum;
};

/** The bucket answers 403 or 404 for a file it does not have. */
const isAbsent = (error: unknown): boolean => error instanceof ModelHttpError && (error.status === 403 || error.status === 404);

export class OmPointRunner {
    private readonly post: (message: PointWorkerResponse) => void;
    private readonly fetchImpl: typeof fetch;
    private readonly source: RangeSource;
    private meta = new ExpiringMap<string, Promise<RunMeta>>();
    private children = new OmSpatialChildren();
    private active = new Map<number, AbortController>();
    private sections = new ExpiringMap<string, Map<string, Float32Array>>();
    private terrain: { key: string; values: Float32Array | null } | null = null;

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
            if (message.type === 'section') {
                const read = await this.readSection(message, stats, controller.signal);
                if (controller.signal.aborted) return;
                this.post({ type: 'section', id: message.id, ...read, bytesFetched: stats.bytesFetched, requests: stats.requests, ms: Date.now() - t0 });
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
     * A cross section: each quantity's variables at every level, sampled along the line from the valid time's
     * `data_spatial/` file, and the terrain along the same line. `meta.json` says which variables the copy has, so a
     * quantity can fall back to another family (a wind speed where the copy has no u and v) without a failed read. The
     * step file and the terrain open while `meta.json` is still on its way, since nearly every read needs all three.
     */
    private async readSection(req: PointSectionRequest, stats: RangeReadStats, signal: AbortSignal): Promise<Pick<PointSectionDone, 'families' | 'values' | 'terrain'>> {
        const report = (stage: SectionStage, done: number, total: number) => {
            if (!signal.aborted) this.post({ type: 'section-progress', id: req.id, stage, done, total, bytes: stats.bytesFetched });
        };
        report('run', 0, 1);
        const url = `${req.spatialUrl}/${spatialFileName(req.validMs)}`;
        const line = `${req.i.join()}|${req.j.join()}`;
        const sampled = this.sampledLine(`${url}|${line}`);
        const terrainRead = req.terrainUrl ? this.readTerrain(req.terrainUrl, line, req, stats, signal) : Promise.resolve(null);
        const step = OmFileReader.create(mergingBackend(this.source.backend(url, 'listed', stats, signal, SECTION_TAIL_BYTES), SECTION_MERGE_GAP_BYTES, SECTION_MERGE_MAX_BYTES));
        // Both are awaited below, but a run without this step fails on `meta.json` first, and they must not go unhandled then.
        terrainRead.catch(() => {});
        step.catch(() => {});
        try {
            const meta = await this.describeRun(req.spatialUrl, stats).catch((error) => {
                throw isAbsent(error) ? new ModelMissing('Open-Meteo has not copied this run yet. Pick an earlier run.') : error;
            });
            if (!meta.validTimes.includes(req.validMs)) throw new ModelMissing(`Open-Meteo has no ${new Date(req.validMs).toISOString().slice(0, 16)}Z step in this run yet`);
            const name = (family: string, p: number) => `${family}_${p}hPa`;
            const families = req.quantities.map((sets) => sets.find((set) => set.every((f) => req.levels.some((p) => meta.variables.has(name(f, p))))));
            const lacking = families.findIndex((set) => !set);
            if (lacking >= 0) throw new ModelMissing(`Open-Meteo's copy of this model has no ${req.quantities[lacking][0].join(' and ').replaceAll('_', ' ')} on pressure levels.`);
            const chosen = families as string[][];
            const names = [...new Set(chosen.flat().flatMap((f) => req.levels.map((p) => name(f, p))))].filter((v) => meta.variables.has(v));
            const missing = names.filter((variable) => !sampled.has(variable));
            let read = names.length - missing.length;
            report('levels', read, names.length);
            if (missing.length) {
                const reader = await step;
                await pool(missing, SECTION_VARIABLE_CONCURRENCY, async (variable) => {
                    const child = await this.children.find(reader, req.model, variable);
                    if (child) {
                        // A direction cannot be blended: halfway between 350 and 10 degrees is not 180.
                        try { sampled.set(variable, await sampleAlong(child, req.i, req.j, signal, variable.startsWith('wind_direction'))); } finally { child.dispose(); }
                    }
                    report('levels', ++read, names.length);
                });
            }
            report('terrain', 0, 1);
            // The levels are worth drawing without their ground. The failure is not kept, so the next section reads it again.
            const terrain = await terrainRead.catch(() => null);
            const values = Object.fromEntries(names.flatMap((variable) => (sampled.has(variable) ? [[variable, sampled.get(variable)!]] : [])));
            return { families: chosen, values, terrain };
        } finally {
            void step.then((reader) => reader.dispose(), () => {});
        }
    }

    /** What has been sampled along a line from one step file, by variable; the least recently used line goes first. */
    private sampledLine(key: string): Map<string, Float32Array> {
        const kept = this.sections.get(key);
        if (kept) { this.sections.touch(key); return kept; }
        const fresh = new Map<string, Float32Array>();
        this.sections.set(key, fresh);
        for (const old of this.sections.keys()) {
            if (this.sections.size <= SECTION_LINES_KEPT) break;
            this.sections.delete(old);
        }
        return fresh;
    }

    /**
     * Terrain height along a section's line, or null for a copy without a terrain file (AIGFS), whose section draws
     * without its ground. It never changes, so the last line's is kept while the hour and field do.
     */
    private async readTerrain(url: string, line: string, req: PointSectionRequest, stats: RangeReadStats, signal: AbortSignal): Promise<Float32Array | null> {
        const key = `${url}|${line}`;
        if (this.terrain?.key === key) return this.terrain.values;
        let reader: OmFileReader;
        try {
            reader = await OmFileReader.create(mergingBackend(this.source.backend(url, 'static', stats, signal, SPATIAL_TAIL_BYTES), SECTION_MERGE_GAP_BYTES, SECTION_MERGE_MAX_BYTES));
        } catch (error) {
            if (!isAbsent(error)) throw error;
            this.terrain = { key, values: null };
            return null;
        }
        try {
            const values = await sampleAlong(reader, req.i, req.j, signal, false, SOUNDING_TERRAIN_NODATA_M);
            this.terrain = { key, values };
            return values;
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
