import type { ModelFetcher } from '@edgewarn/web-utils/models';
import type { LevelGrid, ModelGrid } from '@edgewarn/web-utils/grib2';

export interface SourceContext {
    fetcher: ModelFetcher;
    /** Throws when the job was cancelled. */
    check: () => void;
    /** Aborts when the job is cancelled; pass it to reads so an aborted job stops downloading. */
    signal?: AbortSignal;
    /** The job's priority (lower is more urgent); pass it to reads so urgent jobs get fetch slots first. */
    priority?: number;
    onLoading?: (message: string) => void;
    /**
     * Decode one message at the request's level. `decode` decodes it at the levels it is given in one pass; the
     * runner adds the levels other jobs of the same frame want, keeps those for them, and serves this level from
     * what a sibling job already decoded. `key` names the message and every decode option. Unset: decode alone.
     */
    decodeLevel?: (key: string, decode: (levels: readonly number[]) => { grid: ModelGrid; levels: LevelGrid[] }) => { grid: ModelGrid; level: LevelGrid };
}
