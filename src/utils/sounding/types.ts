/**
 * Shared contracts of the sounding science core. The science types ship in
 * `@edgewarn/web-utils`; this file re-exports them for the
 * rest of the website and keeps the one website-only type, `ColumnSeries`, which the package does
 * not model.
 */

export type {
    Column,
    StormMotion,
    Vec2,
    ParcelKey,
    SoundingAnalysis,
} from '@edgewarn/web-utils/met';
import type { Column } from '@edgewarn/web-utils/met';

/** A run of columns at one snapped cell, by valid time.
 * @public */
export interface ColumnSeries {
    model: string; // registry id; owned by config
    initMs: number;
    cell: { i: number; j: number; lat: number; lon: number };
    type: string; // the source that built it, e.g. the Open-Meteo point reader
    derivedFrom?: string; // human attribution variant, e.g. "Open-Meteo copy of NOAA"
    columns: Column[]; // by valid time, ascending: only the times that were read
    /** Every valid time the run lists (ms), so a step bar can offer the ones not read yet. */
    validTimes: number[];
    /** False while the provider is still writing the run: later steps may appear. */
    complete: boolean;
    /** What was read to build the series (urls or byte ranges; `reads` is owned by the sources module). */
    provenance: { urls: string[]; bytes: number; reads?: unknown[]; units?: number };
    notes: string[];
}

