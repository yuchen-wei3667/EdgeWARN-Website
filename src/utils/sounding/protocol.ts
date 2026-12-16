import type { ColumnSeries } from './types.ts';
import type { ColumnErrorKind } from './sources/types.ts';

/**
 * Messages between the sounding page and `workers/sounding.worker.ts`. A point profile is asked for by
 * point, model, run and the valid times wanted: the worker snaps the point to the model's own cell, so the page never
 * needs a grid. Columns are copied to the page, not transferred, because the worker keeps them in its cache.
 */

// page -> worker
export type SoundingRequest =
    | {
        type: 'column'; id: number; model: string; lat: number; lon: number;
        /** `latest`, or a run's init time in ms. */
        run: 'latest' | number;
        /** Valid times (ms) to read; null reads the run's first step only. */
        validTimes: number[] | null;
        vertical?: boolean;
        /** Answer a time the run does not list with its nearest step (`ColumnRequest.nearest`). */
        nearest?: boolean;
    }
    | { type: 'cancel'; id: number };

// worker -> page
export type SoundingResponse =
    | {
        type: 'column'; id: number;
        /** The columns asked for, from the cache or from Open-Meteo. */
        series: ColumnSeries;
        /** True when every column came from the worker's cache and nothing was requested. */
        cached: boolean;
    }
    | { type: 'progress'; id: number; phase: 'resolve' | 'fetch'; done: number; total: number }
    | { type: 'error'; id: number; message: string; kind: ColumnErrorKind };
