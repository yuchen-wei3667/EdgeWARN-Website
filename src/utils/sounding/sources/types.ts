import type { ColumnSeries } from '../types.ts';

/**
 * What a point column source takes and gives. A source is picked by a dataset's
 * `profiles.column.kind`; nothing here names a model. Points never fall back to another source: a profile that is
 * not there is an error with its reason.
 */

/**
 * `unavailable`: this run, valid time or variable is not in the provider's copy right now (retrying later may help).
 * `unsupported`: the model cannot give a profile at all (no profile config, a point off its grid, or a copy that lacks
 * the surface inputs).
 * `network`: a request failed for a reason that is neither of those.
 */
export type ColumnErrorKind = 'unavailable' | 'unsupported' | 'network';

export class ColumnError extends Error {
    readonly kind: ColumnErrorKind;
    constructor(kind: ColumnErrorKind, message: string) {
        super(message);
        this.kind = kind;
    }
}

export interface ColumnRequest {
    /** A registry id. */
    model: string;
    lat: number;
    lon: number;
    /** `latest`, or a run's init time in ms. */
    run: 'latest' | number;
    /** Valid times to read, ms. Null reads the run's first listed step only: a whole run is never loaded by default. */
    validTimes: readonly number[] | null;
    /** Also read vertical velocity, when the copy carries it at every level. */
    vertical?: boolean;
    /** Read the nearest listed step, with a note, for a valid time the run does not list. Otherwise that time is `unavailable`. */
    nearest?: boolean;
}

/** The listed time closest to `ms`; a tie goes to the earlier entry. `listed` must not be empty. */
export const nearestTime = (listed: readonly number[], ms: number): number =>
    listed.reduce((best, t) => (Math.abs(t - ms) < Math.abs(best - ms) ? t : best), listed[0]);

export interface ColumnProgress { phase: 'resolve' | 'fetch'; done: number; total: number }

export interface ColumnContext {
    signal: AbortSignal;
    progress?: (progress: ColumnProgress) => void;
}

export interface ColumnSource {
    readSeries(request: ColumnRequest, context: ColumnContext): Promise<ColumnSeries>;
}
