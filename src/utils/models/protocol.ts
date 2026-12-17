import { comparisonHash, thresholdKey, type ExceedThreshold } from '@edgewarn/web-utils/models';
import type { ComparisonJob } from './compare/types.ts';
import type { ModelGrid } from '@edgewarn/web-utils/grib2';
import type { ModelFieldFrame, EnsembleProduct, ModelId } from '@edgewarn/web-utils/models';
import type { ModelLevelTask, ModelTaskResult } from './levelTasks.ts';

/** A tile of one level of the CONUS grid: level L holds one texel per factor(L) x factor(L) cells. */
export interface ModelTileKey { level: number; tx: number; ty: number }

// main -> worker
export interface ModelDecodeRequest {
    type: 'decode';
    compare?: ComparisonJob;
    jobId: number;
    /** Which dataset's objects and levels to read. */
    model: ModelId;
    /** Which ensemble product, for the datasets that have more than one. */
    product: EnsembleProduct;
    fieldId: string;
    initMs: number;
    /**
     * Minutes since the cycle. Hourly models step in 60s; the 15-minute products step in 15s, which
     * is what lets one field come from `315 min fcst` rather than `6 hour fcst`.
     */
    minutes: number;
    level: number;
    /** One ensemble member (0 = control), for the `member` product. */
    member?: number;
    /** Exceedance threshold in stored units, for the `exceed` product. */
    threshold?: ExceedThreshold;
    /** The storm a hurricane model reads (`22e`); the worker has its own module state, so the id travels with the job. */
    storm?: string;
    /** Tiles wanted from this decode; all at `level`. */
    tiles: Array<{ tx: number; ty: number }>;
    /** Contour the field at `level` in the worker instead: the job posts one `contours` message and no tiles. */
    contour?: boolean;
    /** With `contour`: lines every this many display units, in place of the field's own interval (or the isobars and their Highs and Lows). */
    contourInterval?: number;
    /** Run this task on the field at `level` (always 0, full resolution) instead: the job posts one `task` message and no tiles. */
    task?: ModelLevelTask;
    /** The pipeline's priority for the job (lower is more urgent); orders the worker's fetch slot. */
    priority: number;
}
export interface ModelCancelRequest { type: 'cancel'; jobId: number }
export interface ModelConfigRequest {
    type: 'config';
    idxEntries: number;
    idxBytes: number;
    memoryCacheBytes: number;
    levelCacheBytes: number;
    messageCacheBytes: number;
    messageCacheMaxAgeMs: number;
    fetchConcurrency: number;
}
export type ModelRequest = ModelDecodeRequest | ModelCancelRequest | ModelConfigRequest;

// worker -> main
export interface ModelTileMessage {
    type: 'tile';
    jobId: number;
    key: ModelTileKey;
    grid: ModelGrid;
    /** Width and height include the 1-texel halo. */
    width: number;
    height: number;
    /** 1 for scalar fields, 2 for vectors (earth-relative u, v interleaved). */
    channels: 1 | 2;
    /** float16 bits, transferred. */
    data: ArrayBuffer;
}
export interface ModelJobDone {
    type: 'done';
    jobId: number;
    bytesFetched: number;
    messages: number;
    ms: number;
    /** What the job decoded: the same description for every source format. */
    frame: ModelFieldFrame;
}
export interface ModelJobError {
    type: 'error';
    jobId: number;
    message: string;
    retryable: boolean;
    /** The run, hour or field is not published (yet). */
    missing: boolean;
}
/** Labelled contour lines of one frame, in lng/lat, with the Highs and Lows of a pressure field. */
export interface ModelContourSet {
    lines: Array<{ value: number; major: boolean; coordinates: [number, number][] }>;
    centers: Array<{ kind: 'H' | 'L'; hpa: number; lng: number; lat: number }>;
}
/** A `contour` job's result. */
export interface ModelContoursMessage extends ModelContourSet { type: 'contours'; jobId: number }
/** A `task` job's result. */
export interface ModelTaskMessage { type: 'task'; jobId: number; result: ModelTaskResult }
/** Advisory: members read so far by a computed ensemble product. A lost message changes nothing. */
export interface ModelJobProgress { type: 'progress'; jobId: number; done: number; total: number }
/** Loading work before tiles are available, separate from ensemble member progress. */
export interface ModelLoadingProgress { type: 'loading'; jobId: number; message: string }
export type ModelResponse = ModelTileMessage | ModelContoursMessage | ModelTaskMessage | ModelJobProgress | ModelLoadingProgress | ModelJobDone | ModelJobError;

export { tileId as modelTileId } from '../helpers/tiles.ts';

/**
 * `model|fieldId|initMs|minutes|product`: tiles of different datasets, fields, runs, valid times or
 * ensemble products never mix. The dataset is in the key as well as the field ID because one field ID can
 * be offered by more than one model, and their components come from different objects; the product is
 * there because REFS offers the same field ID under Mean and Spread. The `model|fieldId|` prefix is what
 * the layer drops a field's frames by, so the product goes last. A member and a threshold are appended only
 * when set, so every id of a non-ensemble frame is unchanged. A storm is appended the same way, so two storms of one
 * hurricane model never share a frame.
 */
export const modelFrameId = (ref: {
    model: ModelId; product: EnsembleProduct; fieldId: string; initMs: number; minutes: number; member?: number; threshold?: ExceedThreshold; storm?: string; compare?: ComparisonJob;
}): string =>
    `${ref.model}|${ref.fieldId}|${ref.initMs}|${ref.minutes}|${ref.product}`
    + (ref.member != null ? `|m${ref.member}` : '')
    + (ref.threshold ? `|t${thresholdKey(ref.threshold)}` : '')
    + (ref.storm ? `|s${ref.storm}` : '')
    + (ref.compare ? `|x${comparisonHash(ref.compare)}` : '');
