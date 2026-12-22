import type { ModelFieldRead } from '@edgewarn/web-utils/models';

/**
 * Messages between the meteogram and the point worker (`workers/modelPoints.worker.ts`), which reads a whole
 * run at one grid position out of Open-Meteo's `.om` files. Kept outside `om/` so the main thread can import it
 * without the GPL reader.
 */

// main -> worker
export interface PointSeriesRequest {
    type: 'series';
    id: number;
    /** The provider's model name, which keys what the worker learns about its files. */
    model: string;
    /** The run's `data_run/` directory, when that layout keeps this cycle; tried first (one file per variable). */
    runUrl: string | null;
    /** The run's `data_spatial/` directory (one file per valid time); read when `data_run/` lacks the run. */
    spatialUrl: string;
    variables: readonly string[];
    /** Restrict timestamp-oriented reads to the chart's requested UTC instants. Omit for the full run. */
    validTimes?: readonly number[];
    /** Fractional column and row on the copy's grid, rows south to north. */
    i: number;
    j: number;
    /** Nearest cell instead of bilinear. */
    nearest: boolean;
    /** Variables of one `data_spatial/` file read at once; 1 (in turn) when absent. Soundings read ~200 variables a file. */
    variableConcurrency?: number;
    /** Post a `progress` message as each variable of each step is read. Off for the meteogram, whose client takes none. */
    progress?: boolean;
}
/** One value of a static `.om` array (model terrain), at a cell. */
export interface PointStaticRequest {
    type: 'static';
    id: number;
    url: string;
    i: number;
    j: number;
}
/**
 * A vertical cross section at one valid time: the cells along a line, at every pressure level, out of one
 * `data_spatial/` file. Only the 32 x 32 chunks the line crosses are read, not whole fields.
 */
export interface PointSectionRequest {
    type: 'section';
    id: number;
    /** The provider's model name, which keys what the worker learns about its files. */
    model: string;
    /** The run's `data_spatial/` directory. */
    spatialUrl: string;
    validMs: number;
    /** Pressure levels, hPa; a variable is named `<family>_<level>hPa`. */
    levels: readonly number[];
    /**
     * One entry per quantity: sets of variable families to try in order (wind is u and v in one copy, a speed in
     * another). The first set whose families the file has at some level is read; a level a family lacks is NaN.
     */
    quantities: readonly (readonly (readonly string[])[])[];
    /** Fractional column and row of each sample along the line, rows south to north. */
    i: readonly number[];
    j: readonly number[];
    /** The model's static terrain height file, read along the same line; null to skip it. */
    terrainUrl: string | null;
}
export interface PointSeriesCancel { type: 'cancel'; id: number }
export type PointSeriesMessage = PointSeriesRequest | PointStaticRequest | PointSectionRequest | PointSeriesCancel;

// worker -> main
export interface PointSeriesVariable {
    variable: string;
    /** Valid times, ms since the epoch; each `data_run/` file has its own (precipitation starts an hour in). */
    times: number[];
    /** NaN where any cell used is missing. */
    values: number[];
}
export interface PointSeriesDone {
    type: 'series';
    id: number;
    layout: 'run' | 'spatial';
    /** Which write of the run was read: `created_at` or `last_modified_time` of its `meta.json`. */
    version: string;
    /** False while Open-Meteo is still writing the run: later steps may appear, so the answer is not kept. */
    complete: boolean;
    series: PointSeriesVariable[];
    reads: ModelFieldRead[];
    bytesFetched: number;
    requests: number;
    ms: number;
}
export interface PointSeriesError {
    type: 'error';
    id: number;
    message: string;
    /** The run or a variable is not in the copy: fall back without retrying. */
    missing: boolean;
}
export interface PointSectionDone {
    type: 'section';
    id: number;
    /** The family set chosen for each requested quantity, in order. */
    families: string[][];
    /** Bilinear values at each sample, keyed by variable name (`<family>_<level>hPa`); a variable the file lacks is absent. */
    values: Record<string, Float32Array>;
    /** Terrain height (m) at each sample, or null when none was asked for. */
    terrain: Float32Array | null;
    bytesFetched: number;
    requests: number;
    ms: number;
}
export type PointSeriesResponse = PointSeriesDone | PointSectionDone | PointSeriesError;

/**
 * Where a cross section's read has got to, posted as it goes: checking the run's `meta.json`, reading the level grids
 * (`done` of `total` variables), then the terrain. `bytes` is what has come down so far.
 */
export type SectionStage = 'run' | 'levels' | 'terrain';
export interface PointSectionProgress { type: 'section-progress'; id: number; stage: SectionStage; done: number; total: number; bytes: number }

// Worker -> main, for the callers that ask for them (the sounding source); the meteogram's client takes only `PointSeriesResponse`.
export interface PointStaticDone { type: 'static'; id: number; value: number; bytesFetched: number; requests: number }
export interface PointProgress { type: 'progress'; id: number; done: number; total: number }
export type PointWorkerResponse = PointSeriesResponse | PointStaticDone | PointProgress | PointSectionProgress;
