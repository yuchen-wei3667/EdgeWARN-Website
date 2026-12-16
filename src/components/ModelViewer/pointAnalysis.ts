import type { ModelFieldFrame } from '@edgewarn/web-utils/models';
import { modelFrameId, modelTileId, type ModelTileKey } from '../../utils/models/protocol.ts';
import { viewerSteps, type ViewerStep } from '../../utils/models/viewerFrames.ts';
import { speedAndDirection, MODEL_TILE_SIZE, fieldsForModel, getModelField, isVectorField, isPackedTypeField, describePtypeRate, PTYPE_CODES, getDataset, projectionFor, allTiles, levelLayout } from '@edgewarn/web-utils/models';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { modelDisplayUnits, modelDisplayValue } from '../Map/layers/models/modelColormap.ts';
import { MODEL_PRIORITY, type ModelFrameRef, type ModelTilePipeline } from '../Map/layers/models/ModelTilePipeline.ts';
import { readsNearest, sampleModelTiles } from '../Map/layers/models/modelSampling.ts';
import type { PointSeriesDone } from '../../utils/models/pointSeriesProtocol.ts';
import { pointSeriesOf, seriesResults, type PointSeriesClient } from './pointSeries.ts';
import { ExpiringMap } from '../../utils/helpers/expiringMap.ts';
import { SharedTask } from '@edgewarn/web-utils/net';

export interface AnalysisPoint { lat: number; lng: number }
export interface PointResult {
    point: AnalysisPoint;
    frame: ModelFrameRef;
    status: 'ready' | 'outside' | 'missing' | 'error' | 'unavailable';
    raw: number[] | null;
    method: 'bilinear' | 'nearest';
    metadata?: ModelFieldFrame;
    message?: string;
}

export const POINT_RESULT_LIMIT = 2048;
const ANALYSIS_CONCURRENCY = 2;

export function pointKey(point: AnalysisPoint, frame: ModelFrameRef): string {
    return `${point.lat},${point.lng}|${modelFrameId(frame)}`;
}

export function pointTile(point: AnalysisPoint, frame: ModelFrameRef) {
    const dataset = getDataset(frame.model);
    const proj = projectionFor(dataset.grid);
    const [i, j] = proj.forward(point.lat, point.lng);
    if (!Number.isFinite(i) || !Number.isFinite(j) || i < -0.5 || j < -0.5 || i > proj.nx - 0.5 || j > proj.ny - 0.5) return null;
    // Native resolution, independent of zoom and the map's render quality.
    const tx = Math.floor(Math.max(0, Math.min(proj.nx - 1, i)) / MODEL_TILE_SIZE);
    const ty = Math.floor(Math.max(0, Math.min(proj.ny - 1, j)) / MODEL_TILE_SIZE);
    return { level: 0, tx, ty };
}

/** Whole-run series kept per point, field and run. */
const SERIES_LIMIT = 32;

/** Analysis owns only sampled numbers; the shared pipeline owns and budgets tile arrays. */
export class PointAnalysisService {
    private cache = new Map<string, PointResult>();
    private series = new ExpiringMap<string, { task: SharedTask<PointSeriesDone>; times: Set<number> }>({ ttlMs: 10 * 60_000 });
    private active = 0;
    private queue: Array<{ current: boolean; signal: AbortSignal; start: () => void }> = [];
    private pipeline: ModelTilePipeline;
    private seriesClient: PointSeriesClient | null;
    constructor(pipeline: ModelTilePipeline, seriesClient: PointSeriesClient | null = null) {
        this.pipeline = pipeline;
        this.seriesClient = seriesClient;
    }

    /**
     * The steps of a run that the dataset's point-series copy holds, read in one go and keyed by minutes. Empty
     * when the frame has no copy or the copy fails: the caller samples every step it lacks from GRIB2.
     */
    async sampleSeries(point: AnalysisPoint, frame: ModelFrameRef, minutes: readonly number[], signal: AbortSignal): Promise<Map<number, PointResult>> {
        signal.throwIfAborted();
        const applies = pointSeriesOf(frame);
        if (!this.seriesClient || !applies || !minutes.length) return new Map();
        const proj = projectionFor(applies.series.grid);
        const [i, j] = proj.forward(point.lat, point.lng);
        if (!(i >= -0.5 && j >= -0.5 && i <= proj.nx - 0.5 && j <= proj.ny - 0.5)) return new Map();
        const prefix = `${point.lat},${point.lng}|${frame.model}|${frame.fieldId}|${frame.initMs}|`;
        const times = new Set(minutes.map(minute => frame.initMs + minute * 60_000));
        const key = prefix + [...times].sort((a, b) => a - b).join(',');
        let entry = [...this.series].find(([k, value]) => k.startsWith(prefix) && value.task.available && [...times].every(time => value.times.has(time)))?.[1];
        if (!entry) {
            // The last chart subscriber cancels the worker; another chart can keep the shared operation alive.
            const task = new SharedTask<PointSeriesDone>(sharedSignal => this.seriesClient!.read({
                model: applies.series.model,
                runUrl: applies.inRunLayout ? applies.series.runUrl(frame.initMs) : null,
                spatialUrl: applies.series.spatialUrl(frame.initMs),
                variables: applies.field.variables, validTimes: [...times], i, j,
                nearest: getModelField(frame.fieldId)?.kind === 'categorical',
            }, sharedSignal));
            entry = { task, times };
            const current = entry;
            const forget = () => { if (this.series.get(key) === current) this.series.delete(key); };
            // A run Open-Meteo is still writing gains steps: only a complete one is kept.
            void task.promise.then((done) => {
                if (!done.complete) forget();
                else if (done.layout === 'run') for (const series of done.series) for (const time of series.times) times.add(time);
            }, forget);
            this.series.set(key, entry);
            while (this.series.size > SERIES_LIMIT) this.series.delete(this.series.keys().next().value!);
        }
        try {
            const done = await entry.task.join(signal);
            signal.throwIfAborted();
            return seriesResults(point, frame, minutes, done);
        } catch (error) {
            if (signal.aborted) throw error;
            return new Map();
        }
    }

    async sample(point: AnalysisPoint, frame: ModelFrameRef, signal: AbortSignal, current = false): Promise<PointResult> {
        signal.throwIfAborted();
        return new Promise<PointResult>((resolve, reject) => {
            const entry = { current, signal, start: () => {
                signal.removeEventListener('abort', abort);
                this.active++;
                void this.sampleNow(point, frame, signal, current).then(resolve, reject).finally(() => { this.active--; this.pump(); });
            } };
            const abort = () => {
                this.queue = this.queue.filter(item => item !== entry);
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            };
            signal.addEventListener('abort', abort, { once: true });
            this.queue.push(entry);
            this.queue.sort((a, b) => Number(b.current) - Number(a.current));
            this.pump();
        });
    }

    private pump() {
        while (this.active < ANALYSIS_CONCURRENCY && this.queue.length) this.queue.shift()!.start();
    }

    private async sampleNow(point: AnalysisPoint, frame: ModelFrameRef, signal: AbortSignal, current: boolean): Promise<PointResult> {
        signal.throwIfAborted();
        const key = pointKey(point, frame);
        const cached = this.cache.get(key);
        if (cached) { this.cache.delete(key); this.cache.set(key, cached); return cached; }
        const def = getModelField(frame.fieldId)!;
        const base = { point, frame, method: readsNearest(def) ? 'nearest' as const : 'bilinear' as const };
        const dataset = getDataset(frame.model);
        // A moving grid's cells are placed by each frame's own tiles, so which tile holds the point is known only once they
        // arrive: read the whole of level 0 (one decode serves every tile) and let the tile that holds the point answer.
        const moving = !!dataset.movingGrid;
        const found = moving ? null : pointTile(point, frame);
        if (!moving && !found) return { ...base, status: 'outside', raw: null };
        const wanted: ModelTileKey[] = moving ? allTiles(levelLayout(0, dataset.grid.nx, dataset.grid.ny, dataset.factors)) : [found!];
        const proj = projectionFor(dataset.grid);
        const id = modelFrameId(frame);
        return new Promise<PointResult>((resolve, reject) => {
            let raw: number[] | null = null;
            let hasSample = false;
            let settled = false;
            const handles: { subscription?: ReturnType<ModelTilePipeline['request']>; unsubscribe?: () => void } = {};
            const finish = (result: PointResult) => {
                if (settled) return;
                settled = true;
                signal.removeEventListener('abort', abort);
                handles.unsubscribe?.();
                if (result.status === 'ready') {
                    this.cache.set(key, result);
                    while (this.cache.size > POINT_RESULT_LIMIT) this.cache.delete(this.cache.keys().next().value!);
                }
                resolve(result);
            };
            const abort = () => {
                if (settled) return;
                settled = true;
                handles.unsubscribe?.();
                handles.subscription?.cancel();
                signal.removeEventListener('abort', abort);
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            };
            /** Moving grid: the tiles read so far, and whether any of the frame's grid holds the point. */
            const seen = new Set<string>();
            let onGrid = false;
            const complete = (metadata: ModelFieldFrame) => {
                if (hasSample) finish({ ...base, raw, metadata, status: raw ? 'ready' : moving && !onGrid ? 'outside' : 'missing' });
            };
            handles.unsubscribe = this.pipeline.onFrameInfo((frameId, metadata) => { if (frameId === id) complete(metadata); });
            signal.addEventListener('abort', abort, { once: true });
            const read = (tile: NonNullable<ReturnType<ModelTilePipeline['get']>>) => {
                if (!moving) {
                    raw = sampleModelTiles(proj, [tile], point.lng, point.lat, base.method === 'nearest', dataset.factors);
                    if (raw?.some(v => !Number.isFinite(v))) raw = null;
                    hasSample = true;
                } else {
                    // The tile carries the grid of its own frame, which is where the point falls in it.
                    const tileProj = projectionFor(tile.grid);
                    const [i, j] = tileProj.forward(point.lat, point.lng);
                    if (i >= -0.5 && j >= -0.5 && i <= tileProj.nx - 0.5 && j <= tileProj.ny - 0.5) onGrid = true;
                    const got = sampleModelTiles(tileProj, [tile], point.lng, point.lat, base.method === 'nearest', dataset.factors);
                    if (got && !got.some(v => !Number.isFinite(v))) raw = got;
                    seen.add(modelTileId(tile.key));
                    hasSample = seen.size >= wanted.length;
                }
                const metadata = this.pipeline.frameInfo(id);
                if (metadata) complete(metadata);
            };
            if (!moving) {
                const resident = this.pipeline.get(id, wanted[0]);
                if (resident?.data) read(resident);
                if (settled) return;
            }
            handles.subscription = this.pipeline.request({ frame, tiles: wanted, needData: true, needFrameInfo: true, priority: current ? MODEL_PRIORITY.ring : MODEL_PRIORITY.background }, {
                onTile: read,
                onError: (_keys, message, missing) => finish({ ...base, status: missing ? 'missing' : 'error', raw: null, message }),
            });
        });
    }
}

/** Stable window anchored to the time at which the user requested the chart. */
export function meteogramSteps(steps: readonly ViewerStep[], start: number, full: boolean): ViewerStep[] {
    return steps.filter(s => full ? s.published : (s.minutes >= start && s.minutes <= start + 48 * 60));
}

export function pointFields(frame: ModelFrameRef, published: number) {
    return fieldsForModel(frame.model, frame.product).map(def => {
        const steps = viewerSteps(getDataset(frame.model), { initMs: frame.initMs, published }, def.id);
        return { def, available: steps.some(s => s.minutes === frame.minutes && s.published) };
    });
}

const CATEGORY_NAMES: Record<number, string> = {
    [PTYPE_CODES.none]: 'None', [PTYPE_CODES.rain]: 'Rain', [PTYPE_CODES.snow]: 'Snow',
    [PTYPE_CODES.sleet]: 'Sleet', [PTYPE_CODES.freezingRain]: 'Freezing rain',
};

export function displayPoint(result: PointResult, units: { tempUnit: 'C' | 'F'; windSpeedUnit: WindSpeedUnit }) {
    const def = getModelField(result.frame.fieldId)!;
    if (!result.raw || result.status !== 'ready') return null;
    if (isPackedTypeField(def)) {
        // Type and rate: the value shown and charted is the rate alone.
        const packed = describePtypeRate(result.raw[0]);
        const unit = modelDisplayUnits(def, units, result.frame.product);
        return packed
            ? { value: packed.rate, unit, direction: undefined, text: `${packed.type} ${packed.rate.toFixed(1)} ${unit}` }
            : { value: 0, unit, direction: undefined, text: 'None' };
    }
    const vector = isVectorField(def, result.frame.model);
    const wind = vector ? speedAndDirection(result.raw[0], result.raw[1]) : null;
    const value = modelDisplayValue(def, units, result.frame.product)(wind ? wind.speed : result.raw[0]);
    const unit = modelDisplayUnits(def, units, result.frame.product);
    const category = def.kind === 'categorical' ? CATEGORY_NAMES[Math.round(result.raw[0])] ?? String(result.raw[0]) : null;
    return { value, unit, direction: wind?.direction, text: category ?? `${value.toFixed(1)} ${unit}${wind ? ` · ${wind.direction.toFixed(0)}°` : ''}` };
}

export function pointCsv(results: readonly PointResult[], units: Parameters<typeof displayPoint>[1]): string {
    const quote = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const header = ['latitude', 'longitude', 'model', 'product', 'member', 'ensemble_product', 'members_used', 'members_expected', 'initialization_utc', 'valid_utc', 'lead_minutes', 'field', 'value', 'units', 'direction_degrees', 'status', 'sampling', 'sources', 'grid', 'vertical', 'raw_components', 'stored_units'];
    const rows = results.map(r => {
        const display = displayPoint(r, units);
        const f = r.frame;
        return [r.point.lat, r.point.lng, f.model, f.product, f.member, getDataset(f.model).ensemble ? f.product : '', r.metadata?.ensemble?.membersUsed, r.metadata?.ensemble?.membersExpected, new Date(f.initMs).toISOString(), new Date(f.initMs + f.minutes * 60_000).toISOString(), f.minutes,
            f.fieldId, display?.value, display?.unit, display?.direction, r.status, r.method,
            JSON.stringify(r.metadata?.provenance), JSON.stringify(r.metadata?.grid), JSON.stringify(r.metadata?.vertical), JSON.stringify(r.raw), r.metadata?.units];
    });
    return [header, ...rows].map(row => row.map(quote).join(',')).join('\r\n');
}
