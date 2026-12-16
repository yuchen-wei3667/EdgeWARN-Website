import {
    SOUNDING_LATEST_TTL_MS, SOUNDING_MIN_LEVELS, SOUNDING_READ_CONCURRENCY, SOUNDING_TERRAIN_NODATA_M,
} from '../../../config/sounding.ts';
import { ExpiringMap } from '../../helpers/expiringMap.ts';
import type { ModelFieldRead, RangeReadStats } from '@edgewarn/web-utils/models';
import { OmPointRunner, type RunMeta } from '../../models/om/pointRunner.ts';
import type { PointSeriesDone, PointSeriesMessage, PointWorkerResponse } from '../../models/pointSeriesProtocol.ts';
import { ModelHttpError, ModelMissing, OPEN_METEO_BUCKET, getDataset, isModelId, type ModelDataset, projectionFor, snapToCell, type GridProjection, type SnappedCell } from '@edgewarn/web-utils/models';
import type { Column, ColumnSeries } from '../types.ts';
import { buildColumn, type RawLevel } from '@edgewarn/web-utils/met';
import { ColumnError, nearestTime, type ColumnContext,type ColumnRequest, type ColumnSource } from './types.ts';

/**
 * The point column source for models whose profile config names the Open-Meteo copy (`profiles.column.kind: 'open-meteo'`),
 * read through the shipped GPL OM reader (`models/om/pointRunner.ts`, see THIRD_PARTY_NOTICES.md): browser-direct range
 * reads of Open-Meteo's S3 `data_spatial/` files, one file per valid time. This is the only transport for point products:
 * no point API, no native GRIB2 and no other model's run stands in for a profile that is missing.
 *
 * What is read for one valid time: temperature, relative humidity, geopotential height and the two wind components at
 * each configured level, 2 m temperature and humidity, 10 m wind, and the model terrain height (a static array). The
 * copy has no surface pressure, so the surface pressure is placed from the levels' heights and the terrain (`column.ts`).
 */

const SPATIAL = 'data_spatial';
const STATIC_TERRAIN = 'HSURF.om';
const SURFACE_VARIABLES = ['temperature_2m', 'relative_humidity_2m', 'wind_u_component_10m', 'wind_v_component_10m'] as const;
const LEVEL_FIELDS = ['temperature', 'relative_humidity', 'geopotential_height', 'wind_u_component', 'wind_v_component'] as const;
const MS_PER_MINUTE = 60_000;

const levelVariable = (field: string, p: number): string => `${field}_${p}hPa`;
const formatTime = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')}Z`;
const isMissingStatus = (error: unknown): boolean => error instanceof ModelHttpError && (error.status === 403 || error.status === 404);

/** Where a profile of a model is read: which dataset's config and grid, which cell. */
interface ProfileTarget {
    /** The dataset whose `profiles.column` is read (the lender, for a model that borrows). */
    dataset: ModelDataset;
    /** The model that was asked for. */
    requested: ModelDataset;
    /** The provider's model name. */
    slug: string;
    levels: readonly number[];
    projection: GridProjection;
    cell: SnappedCell;
    /** Minutes valid times are rounded to when the requested model borrows another's profiles; null otherwise. */
    roundMinutes: number | null;
}

/**
 * Resolves a model and a point to the dataset, provider model and cell a profile is read from. Pure: nothing is
 * fetched, so it also gives a cache key before any request. Throws `ColumnError('unsupported')`.
 */
export function profileTarget(model: string, lat: number, lon: number): ProfileTarget {
    if (!isModelId(model)) throw new ColumnError('unsupported', `Unknown model "${model}".`);
    const requested = getDataset(model);
    let dataset = requested;
    let roundMinutes: number | null = null;
    const borrow = requested.profiles?.borrowFrom;
    if (borrow) {
        if (!isModelId(borrow.dataset)) throw new ColumnError('unsupported', `${requested.label} borrows profiles from unknown model "${borrow.dataset}".`);
        dataset = getDataset(borrow.dataset);
        roundMinutes = borrow.roundMinutes;
    }
    const column = dataset.profiles?.column;
    if (!column) throw new ColumnError('unsupported', `${requested.label} has no pressure levels to build a sounding from.`);
    const projection = projectionFor(column.grid);
    const cell = snapToCell(projection, lat, lon);
    if (!cell) throw new ColumnError('unsupported', `${lat.toFixed(2)}, ${lon.toFixed(2)} is outside the ${dataset.label} domain.`);
    return { dataset, requested, slug: column.model, levels: column.levels, projection, cell, roundMinutes };
}

/** A valid time rounded to the nearest multiple of `minutes` (ties go later), as a borrowed profile needs. */
export const roundValidTime = (ms: number, minutes: number): number => Math.round(ms / (minutes * MS_PER_MINUTE)) * minutes * MS_PER_MINUTE;

/** The run's `data_spatial/` directory: `<bucket>/data_spatial/<slug>/YYYY/MM/DD/HH00Z`. */
export function spatialRunUrl(slug: string, initMs: number): string {
    const t = new Date(initMs).toISOString();
    return `${OPEN_METEO_BUCKET}/${SPATIAL}/${slug}/${t.slice(0, 4)}/${t.slice(5, 7)}/${t.slice(8, 10)}/${t.slice(11, 13)}00Z`;
}

interface Waiting {
    resolve: (message: PointSeriesDone | { type: 'static'; value: number; bytesFetched: number; requests: number }) => void;
    reject: (error: Error) => void;
    progress?: (done: number, total: number) => void;
}

export class OmColumnSource implements ColumnSource {
    private readonly runner: OmPointRunner;
    private readonly fetchImpl: typeof fetch;
    private readonly waiting = new Map<number, Waiting>();
    private readonly latestRuns = new ExpiringMap<string, Promise<{ initMs: number; complete: boolean }>>();
    private nextId = 1;

    constructor(options: { fetch?: typeof fetch; cacheBytes?: number } = {}) {
        this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
        this.runner = new OmPointRunner({ post: (message) => this.dispatch(message), fetch: this.fetchImpl, cacheBytes: options.cacheBytes });
    }

    private dispatch(message: PointWorkerResponse): void {
        const waiting = this.waiting.get(message.id);
        if (!waiting) return;
        if (message.type === 'progress') { waiting.progress?.(message.done, message.total); return; }
        this.waiting.delete(message.id);
        if (message.type === 'error') {
            waiting.reject(message.missing ? new ModelMissing(message.message) : new Error(message.message));
        } else if (message.type === 'static' || message.type === 'series') waiting.resolve(message);
    }

    /** Sends one runner message and settles with its answer; an abort cancels it in the runner and rejects. */
    private request<T>(build: (id: number) => PointSeriesMessage, signal: AbortSignal, progress?: Waiting['progress']): Promise<T> {
        signal.throwIfAborted();
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            const abort = () => {
                this.waiting.delete(id);
                void this.runner.handle({ type: 'cancel', id });
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            };
            signal.addEventListener('abort', abort, { once: true });
            this.waiting.set(id, {
                resolve: (m) => { signal.removeEventListener('abort', abort); resolve(m as T); },
                reject: (e) => { signal.removeEventListener('abort', abort); reject(e); },
                progress,
            });
            void this.runner.handle(build(id));
        });
    }

    /** The provider's newest run of a model (`latest.json` sits beside the run directories). */
    private latestRun(slug: string, stats: RangeReadStats, signal: AbortSignal): Promise<{ initMs: number; complete: boolean }> {
        let latest = this.latestRuns.get(slug);
        if (latest) return latest;
        const url = `${OPEN_METEO_BUCKET}/${SPATIAL}/${slug}/latest.json`;
        latest = (async () => {
            const res = await this.fetchImpl(url, { cache: 'no-cache', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
            if (!res.ok) throw new ModelHttpError(res.status, url);
            const text = await res.text();
            stats.bytesFetched += new TextEncoder().encode(text).byteLength;
            stats.requests++;
            const json = JSON.parse(text) as { reference_time?: unknown; completed?: unknown };
            const initMs = typeof json.reference_time === 'string' ? Date.parse(json.reference_time) : Number.NaN;
            if (!Number.isFinite(initMs)) throw new Error(`${url} has no reference_time`);
            return { initMs, complete: json.completed !== false };
        })();
        this.latestRuns.set(slug, latest, SOUNDING_LATEST_TTL_MS);
        latest.catch(() => this.latestRuns.delete(slug));
        return latest;
    }

    async readSeries(req: ColumnRequest, ctx: ColumnContext): Promise<ColumnSeries> {
        const { signal } = ctx;
        const target = profileTarget(req.model, req.lat, req.lon);
        const { dataset, slug, cell, levels, projection } = target;
        const notes: string[] = [];
        const resolveStats: RangeReadStats = { bytesFetched: 0, requests: 0, reads: [] };
        ctx.progress?.({ phase: 'resolve', done: 0, total: 1 });

        let initMs: number;
        let meta: RunMeta;
        try {
            if (req.run === 'latest') {
                initMs = (await this.latestRun(slug, resolveStats, signal)).initMs;
                meta = await this.runner.describeRun(spatialRunUrl(slug, initMs), resolveStats);
            } else {
                initMs = req.run;
                try {
                    meta = await this.runner.describeRun(spatialRunUrl(slug, initMs), resolveStats);
                } catch (error) {
                    if (!isMissingStatus(error)) throw error;
                    // The asked-for run is not in the copy: its newest one is shown, with the reason, never silently.
                    const latest = await this.latestRun(slug, resolveStats, signal);
                    if (latest.initMs === initMs) throw error;
                    notes.push(`Open-Meteo has no ${formatTime(initMs)} run of ${dataset.label}; showing its ${formatTime(latest.initMs)} run.`);
                    initMs = latest.initMs;
                    meta = await this.runner.describeRun(spatialRunUrl(slug, initMs), resolveStats);
                }
            }
        } catch (error) {
            if (isMissingStatus(error)) throw new ColumnError('unavailable', `Open-Meteo has no ${dataset.label} run${req.run === 'latest' ? '' : ` at ${formatTime(req.run)}`} to build a sounding from.`);
            throw this.asColumnError(error, signal);
        }
        const runUrl = spatialRunUrl(slug, initMs);
        if (!meta.validTimes.length) throw new ColumnError('unavailable', `Open-Meteo's ${formatTime(initMs)} ${dataset.label} run lists no valid times yet.`);
        if (!meta.complete) notes.push(`Open-Meteo is still writing the ${formatTime(initMs)} ${dataset.label} run; later steps will appear.`);

        // Valid times: exact. A borrowed (sub-hourly) time is rounded to its parent's cadence, and says so.
        const asked = req.validTimes ?? [meta.validTimes[0]];
        const wanted = [...new Set(asked.map((t) => {
            const rounded = target.roundMinutes === null ? t : roundValidTime(t, target.roundMinutes);
            if (rounded !== t) notes.push(`${target.requested.label} has no pressure levels; the ${formatTime(t)} sounding is ${dataset.label} at ${formatTime(rounded)}.`);
            if (!req.nearest || meta.validTimes.includes(rounded)) return rounded;
            const near = nearestTime(meta.validTimes, rounded);
            notes.push(`Open-Meteo's ${formatTime(initMs)} ${dataset.label} run does not list ${formatTime(rounded)}; showing ${formatTime(near)}.`);
            return near;
        }))].sort((a, b) => a - b);
        const absent = wanted.filter((t) => !meta.validTimes.includes(t));
        if (absent.length) {
            const first = meta.validTimes[0];
            const last = meta.validTimes[meta.validTimes.length - 1];
            throw new ColumnError('unavailable', `Open-Meteo's ${formatTime(initMs)} ${dataset.label} run does not list ${absent.map(formatTime).join(', ')} (it has ${formatTime(first)} to ${formatTime(last)}).`);
        }

        const plan = this.variablePlan(dataset, meta, levels, req.vertical === true, notes);
        const rotation = projection.rotation(cell.lat, cell.lon);
        ctx.progress?.({ phase: 'resolve', done: 1, total: 1 });

        const terrainUrl = `${OPEN_METEO_BUCKET}/data/${slug}/static/${STATIC_TERRAIN}`;
        let seriesDone: PointSeriesDone;
        let terrain: { value: number; bytesFetched: number; requests: number };
        try {
            [seriesDone, terrain] = await Promise.all([
                this.request<PointSeriesDone>((id) => ({
                    type: 'series', id, model: slug, runUrl: null, spatialUrl: runUrl, variables: plan.variables, validTimes: wanted,
                    i: cell.i, j: cell.j, nearest: true, variableConcurrency: SOUNDING_READ_CONCURRENCY, progress: true,
                }), signal, (done, total) => ctx.progress?.({ phase: 'fetch', done, total })),
                this.request<{ value: number; bytesFetched: number; requests: number }>((id) => ({
                    type: 'static', id, url: terrainUrl, i: cell.i, j: cell.j,
                }), signal),
            ]);
        } catch (error) {
            if (error instanceof ModelMissing) throw new ColumnError('unavailable', error.message);
            throw this.asColumnError(error, signal);
        }
        let hsurf = terrain.value;
        if (!Number.isFinite(hsurf)) throw new ColumnError('unavailable', `Open-Meteo's ${dataset.label} terrain height is missing at ${cell.lat.toFixed(2)}, ${cell.lon.toFixed(2)}.`);
        if (hsurf <= SOUNDING_TERRAIN_NODATA_M) { hsurf = 0; notes.push('Open-Meteo marks this cell as open water; the surface is taken as sea level.'); }

        const values = new Map(seriesDone.series.map((s) => [s.variable, s]));
        const columns: Column[] = [];
        const skipped: number[] = [];
        for (const validMs of wanted) {
            const at = (variable: string): number => {
                const s = values.get(variable);
                const k = s ? s.times.indexOf(validMs) : -1;
                return k < 0 ? Number.NaN : s!.values[k];
            };
            const raw: RawLevel[] = plan.levels.map((p) => ({
                p, z: at(levelVariable('geopotential_height', p)), t: at(levelVariable('temperature', p)),
                rh: at(levelVariable('relative_humidity', p)), gu: at(levelVariable('wind_u_component', p)), gv: at(levelVariable('wind_v_component', p)),
                ...(plan.vertical ? { w: at(levelVariable('vertical_velocity', p)) } : {}),
            }));
            const built = buildColumn(validMs, raw, {
                t: at('temperature_2m'), rh: at('relative_humidity_2m'), gu: at('wind_u_component_10m'), gv: at('wind_v_component_10m'), hsurf,
            }, rotation, plan.vertical);
            if (built) columns.push(built.column); else skipped.push(validMs);
        }
        if (!columns.length) throw new ColumnError('unavailable', `Open-Meteo's ${dataset.label} step${skipped.length > 1 ? 's' : ''} ${skipped.map(formatTime).join(', ')} could not be read (the file is not there yet, or has no usable values at this cell).`);
        if (skipped.length) notes.push(`No sounding at ${skipped.map(formatTime).join(', ')}: Open-Meteo's file for it could not be read.`);

        const reads: ModelFieldRead[] = [...resolveStats.reads, ...seriesDone.reads];
        return {
            model: dataset.id, initMs, cell,
            type: 'open-meteo',
            derivedFrom: `Open-Meteo copy of ${dataset.about.provider} ${dataset.label}`,
            columns,
            validTimes: [...meta.validTimes],
            complete: meta.complete,
            provenance: {
                urls: [...new Set([`${runUrl}/meta.json`, terrainUrl, ...reads.map((r) => r.url)])],
                bytes: resolveStats.bytesFetched + seriesDone.bytesFetched + terrain.bytesFetched,
                reads,
            },
            notes,
        };
    }

    /**
     * The variables to read and the levels they cover. A level the copy lacks any of the five fields for is left out and
     * named; a copy without the surface inputs, or with too few levels, cannot give a profile at all.
     */
    private variablePlan(dataset: ModelDataset, meta: RunMeta, levels: readonly number[], withVertical: boolean, notes: string[]) {
        const has = (v: string) => meta.variables.has(v);
        const lackingSurface = SURFACE_VARIABLES.filter((v) => !has(v));
        if (lackingSurface.length) {
            throw new ColumnError('unsupported', `${dataset.label}: Open-Meteo's copy has no ${lackingSurface.join(', ')}, so there is no surface to start a profile from.`);
        }
        const usable = levels.filter((p) => LEVEL_FIELDS.every((f) => has(levelVariable(f, p))));
        if (usable.length < SOUNDING_MIN_LEVELS) {
            const absentFields = LEVEL_FIELDS.filter((f) => !levels.some((p) => has(levelVariable(f, p))));
            throw new ColumnError('unsupported', `${dataset.label}: Open-Meteo's copy has ${usable.length} usable pressure levels${absentFields.length ? ` (it lacks ${absentFields.join(', ')} on pressure levels)` : ''}; a sounding needs at least ${SOUNDING_MIN_LEVELS}.`);
        }
        const dropped = levels.filter((p) => !usable.includes(p));
        if (dropped.length) notes.push(`Open-Meteo's ${dataset.label} copy lacks fields at ${dropped.join(', ')} hPa; those levels are left out.`);
        const vertical = withVertical && usable.every((p) => has(levelVariable('vertical_velocity', p)));
        const variables = [
            ...usable.flatMap((p) => [...LEVEL_FIELDS.map((f) => levelVariable(f, p)), ...(vertical ? [levelVariable('vertical_velocity', p)] : [])]),
            ...SURFACE_VARIABLES,
        ];
        return { levels: usable, variables, vertical };
    }

    private asColumnError(error: unknown, signal: AbortSignal): Error {
        if (signal.aborted || error instanceof ColumnError) return error as Error;
        return new ColumnError('network', error instanceof Error ? error.message : String(error));
    }
}
