import { verticalOf, getModelField, inputsFor, getDataset, projectionFor } from '@edgewarn/web-utils/models';
import type { PointSectionDone, PointSectionProgress, PointSectionRequest, PointSeriesDone, PointSeriesMessage, PointSeriesRequest, PointSeriesResponse } from '../../utils/models/pointSeriesProtocol.ts';
import type { ModelFrameRef } from '../Map/layers/models/ModelTilePipeline.ts';
import type { AnalysisPoint, PointResult } from './pointAnalysis.ts';

/**
 * The meteogram's whole-run reads from a dataset's point-series copy (Open-Meteo's `data_run/`), on the main
 * thread: which frames qualify, the worker client, and turning the worker's raw series into the same
 * `PointResult`s the GRIB2 tile path gives. The reader itself lives in the point worker.
 */

interface PointSeriesWorkerLike {
    postMessage(message: PointSeriesMessage): void;
    onmessage: ((event: MessageEvent<PointSeriesResponse | PointSectionProgress>) => void) | null;
    onerror: ((event: unknown) => void) | null;
}

export class PointSeriesFailed extends Error {
    readonly missing: boolean;
    constructor(message: string, missing: boolean) {
        super(message);
        this.missing = missing;
    }
}

/** Requests to the point worker, started on first use. A worker that fails to load fails every later read too, so the GRIB2 path takes over. */
export class PointSeriesClient {
    private worker: PointSeriesWorkerLike | null = null;
    private broken = false;
    private nextId = 1;
    private pending = new Map<number, { resolve: (done: PointSeriesDone | PointSectionDone) => void; reject: (error: Error) => void; progress?: (progress: PointSectionProgress) => void }>();
    private readonly createWorker: () => PointSeriesWorkerLike;
    constructor(createWorker: () => PointSeriesWorkerLike) { this.createWorker = createWorker; }

    read(request: Omit<PointSeriesRequest, 'type' | 'id'>, signal: AbortSignal): Promise<PointSeriesDone> {
        return this.send({ type: 'series', ...request }, signal) as Promise<PointSeriesDone>;
    }

    /** A vertical cross section along a line (see `utils/models/crossSection.ts`); `onProgress` hears each stage of the read. */
    section(request: Omit<PointSectionRequest, 'type' | 'id'>, signal: AbortSignal, onProgress?: (progress: PointSectionProgress) => void): Promise<PointSectionDone> {
        return this.send({ type: 'section', ...request }, signal, onProgress) as Promise<PointSectionDone>;
    }

    private send(request: Omit<PointSeriesRequest, 'id'> | Omit<PointSectionRequest, 'id'>, signal: AbortSignal, progress?: (progress: PointSectionProgress) => void): Promise<PointSeriesDone | PointSectionDone> {
        signal.throwIfAborted();
        if (this.broken) return Promise.reject(new PointSeriesFailed('The point worker did not start', false));
        const worker = this.worker ??= this.start();
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const abort = () => {
                this.pending.delete(id);
                worker.postMessage({ type: 'cancel', id });
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            };
            signal.addEventListener('abort', abort, { once: true });
            const settle = () => signal.removeEventListener('abort', abort);
            this.pending.set(id, { resolve: (done) => { settle(); resolve(done); }, reject: (error) => { settle(); reject(error); }, progress });
            worker.postMessage({ ...request, id } as PointSeriesMessage);
        });
    }

    private start(): PointSeriesWorkerLike {
        const worker = this.createWorker();
        worker.onmessage = (event) => {
            const message = event.data;
            const waiting = this.pending.get(message.id);
            if (!waiting) return;
            if (message.type === 'section-progress') { waiting.progress?.(message); return; }
            this.pending.delete(message.id);
            if (message.type === 'error') waiting.reject(new PointSeriesFailed(message.message, message.missing));
            else waiting.resolve(message);
        };
        worker.onerror = () => {
            this.broken = true;
            for (const waiting of this.pending.values()) waiting.reject(new PointSeriesFailed('The point worker failed', false));
            this.pending.clear();
        };
        return worker;
    }
}

let client: PointSeriesClient | null = null;

/** One point worker per page, or null where workers do not exist. */
export function getPointSeriesClient(): PointSeriesClient | null {
    if (typeof Worker === 'undefined') return null;
    client ??= new PointSeriesClient(() => new Worker(new URL('../../workers/modelPoints.worker.ts', import.meta.url)) as unknown as PointSeriesWorkerLike);
    return client;
}

/**
 * The copy and field mapping a frame can be read from, or null when it must come from GRIB2: a model or field the
 * copy lacks, a cycle neither layout keeps, or anything but the plain default product (members, thresholds,
 * comparisons). `inRunLayout` says whether `data_run/` keeps the cycle, so it is tried first.
 */
export function pointSeriesOf(frame: ModelFrameRef) {
    const dataset = getDataset(frame.model);
    const series = dataset.pointSeries;
    const field = series?.fields[frame.fieldId];
    if (!series || !field || dataset.ensemble || frame.product !== dataset.products[0].id) return null;
    if (frame.member != null || frame.threshold || frame.compare) return null;
    const inRunLayout = series.cycles.includes(new Date(frame.initMs).getUTCHours());
    if (!inRunLayout && !series.spatial) return null;
    return { series, field, inRunLayout };
}

/**
 * The worker's series as one `PointResult` per requested step it holds, values in the field's stored units and
 * winds earth-relative, exactly as a tile sample gives them. A step the copy lacks, or holds as missing, is left
 * out so the caller reads it from GRIB2.
 */
export function seriesResults(point: AnalysisPoint, frame: ModelFrameRef, minutes: readonly number[], done: PointSeriesDone): Map<number, PointResult> {
    const out = new Map<number, PointResult>();
    const applies = pointSeriesOf(frame);
    const def = getModelField(frame.fieldId);
    if (!applies || !def) return out;
    const { series, field } = applies;
    const inputs = field.variables.map((v) => done.series.find((s) => s.variable === v));
    if (inputs.some((s) => !s)) return out;
    const proj = projectionFor(series.grid);
    const angle = field.recipe === 'vector' && field.frame === 'grid' ? proj.rotation(point.lat, point.lng) : 0;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const scale = field.transform?.scale ?? 1, offset = field.transform?.offset ?? 0;
    const method = def.kind === 'categorical' ? 'nearest' as const : 'bilinear' as const;
    for (const m of minutes) {
        const validMs = frame.initMs + m * 60_000;
        const raw = inputs.map((s) => {
            const k = s!.times.indexOf(validMs);
            return k < 0 ? NaN : s!.values[k] * scale + offset;
        });
        if (raw.some((v) => !Number.isFinite(v))) continue;
        if (raw.length === 2 && angle) {
            const [gu, gv] = raw;
            raw[0] = gu * cos + gv * sin;
            raw[1] = -gu * sin + gv * cos;
        }
        out.set(m, {
            point, frame: { ...frame, minutes: m }, status: 'ready', raw, method,
            metadata: {
                model: frame.model, product: frame.product, fieldId: frame.fieldId, initMs: frame.initMs, validMs,
                grid: series.grid, projectionKey: proj.key, vertical: verticalOf(inputsFor(def, frame.model)[0].level),
                units: def.units, display: def.display, missing: 'nan',
                provenance: { source: 'om', reads: done.reads, derivedFrom: `Open-Meteo ${series.model} (${done.layout === 'run' ? 'data_run' : 'data_spatial'}), written ${done.version}` },
            },
        });
    }
    return out;
}
