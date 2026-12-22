import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import type { GridInfo } from '@edgewarn/web-utils/grib2';
import { MrmsHttpError } from '@edgewarn/web-utils/mrms';
import type { OpenedSource } from '@edgewarn/web-utils/mrms';
import type { DecodeRequest, ExtendRequest, MrmsRequest, MrmsResponse, WindowRequest, WireGridInfo } from './protocol.ts';
import { fusePrecipTypeTile, PRECIP_TYPE_PACKING } from './precipType.ts';
import { TileSink } from './tiling/TileSink.ts';
import { dropBlankTexels, type EncodedTile } from './tiling/types.ts';
import type { VolumeGrid } from '@edgewarn/web-utils/mrms';
import { WindowSink } from './volume/WindowSink.ts';
import { isRetryableFetchError } from '../helpers/http.ts';
import { tileId } from '../helpers/tiles.ts';

interface RunnerDeps {
    post: (message: MrmsResponse, transfer?: Transferable[]) => void;
    open: (url: string, options: { signal: AbortSignal }) => Promise<OpenedSource>;
    now?: () => number;
    configure?: (gzCacheBytes: number, gzCacheMaxAgeMs: number) => void;
    /** Grid a window job's rows and columns were computed on (default: the CONUS 3D mosaic). Null skips the check. */
    windowGrid?: VolumeGrid | null;
}

/** A decoded PrecipFlag file, nearest-sampled for one job's tiles. */
interface FlagTiles {
    tiles: Map<string, EncodedTile>;
    grid: GridInfo;
}

/** S3 answers a missing key with 403 or 404. */
const isMissing = (error: unknown) => error instanceof MrmsHttpError && (error.status === 403 || error.status === 404);

interface RunningJob {
    abort: AbortController;
    /** Null for window jobs, which cannot take extra tiles. */
    sink: TileSink | null;
}

const toWire = (g: GridInfo): WireGridInfo => ({
    ni: g.ni, nj: g.nj, lat1: g.lat1, lon1: g.lon1, lat2: g.lat2, lon2: g.lon2, di: g.di, dj: g.dj,
    R: g.R, E: g.E, D: g.D, nbits: g.nbits, refTime: g.refTime,
});

/** Network hiccups and server errors are worth retrying; a missing file or corrupt data is not. */
export const isRetryable = (error: unknown): boolean => isRetryableFetchError(error, MrmsHttpError);

/**
 * Runs decode jobs. Kept free of Worker globals so it can be driven directly in tests; the worker
 * entry point is a thin shell around it.
 */
export class MrmsJobRunner {
    private deps: RunnerDeps;
    private jobs = new Map<number, RunningJob>();

    constructor(deps: RunnerDeps) {
        this.deps = deps;
    }

    get activeJobs(): number { return this.jobs.size; }

    handle(request: MrmsRequest): Promise<void> | void {
        switch (request.type) {
            case 'decode': return this.run(request);
            case 'cancel': this.jobs.get(request.jobId)?.abort.abort(); return;
            case 'extend': return this.extend(request);
            case 'window': return this.runWindow(request);
            case 'config': this.deps.configure?.(request.gzCacheBytes, request.gzCacheMaxAgeMs); return;
        }
    }

    private extend(request: ExtendRequest): void {
        const job = this.jobs.get(request.jobId);
        const { accepted, rejected } = job?.sink ? job.sink.addTiles(request.tiles) : { accepted: [], rejected: request.tiles };
        this.deps.post({ type: 'extended', jobId: request.jobId, seq: request.seq, accepted, rejected });
    }

    private async run(request: DecodeRequest): Promise<void> {
        const now = this.deps.now ?? (() => performance.now());
        const started = now();
        const abort = new AbortController();
        const fused = request.precipFlagUrls !== undefined;
        let flag: FlagTiles | null = null;
        /** Reflectivity tiles decoded before the flag file was. */
        const held: EncodedTile[] = [];
        const sink: TileSink = new TileSink({
            tiles: request.tiles,
            pool: request.pool,
            sentinels: request.sentinels,
            onTile: (decoded) => { if (fused && !flag) held.push(decoded); else post(decoded); },
        });
        const post = (decoded: EncodedTile): void => {
            const tile = dropBlankTexels(fused ? fusePrecipTypeTile(decoded, sink.currentGrid, flag?.tiles.get(tileId(decoded.key)), flag?.grid ?? null) : decoded);
            const grid = fused ? { ...toWire(sink.currentGrid), ...PRECIP_TYPE_PACKING, nbits: 16 } : toWire(sink.currentGrid);
            this.deps.post({
                type: 'tile', jobId: request.jobId, key: tile.key, grid,
                width: tile.width, height: tile.height, codeBits: tile.codeBits, base: tile.base, data: tile.data,
            }, [tile.data]);
        };
        // A fused job's flag tiles are fixed when it starts, so it cannot take extra tiles mid-pass.
        this.jobs.set(request.jobId, { abort, sink: fused ? null : sink });
        try {
            // Both files of a fused job download at once; whichever finishes last posts the tiles.
            const flagRead = request.precipFlagUrls && this.decodeFlag(request.precipFlagUrls, request, abort.signal).then((tiles) => {
                flag = tiles;
                for (const decoded of held.splice(0)) post(decoded);
            });
            const [{ source, result }] = await Promise.all([this.decode(request.url, sink, abort.signal), flagRead]);
            this.deps.post({
                type: 'done', jobId: request.jobId, rowsRead: result.rowsRead, bytesRead: result.bytesRead,
                ms: now() - started, fromCache: source.fromCache,
            });
        } catch (error) {
            // A cancelled job is already forgotten by the main thread, so it gets no reply.
            if (abort.signal.aborted) return;
            abort.abort(); // one input of a fused job failed: stop reading the other
            this.deps.post({
                type: 'error', jobId: request.jobId,
                message: error instanceof Error ? error.message : String(error),
                retryable: isRetryable(error),
            });
        } finally {
            this.jobs.delete(request.jobId);
        }
    }

    private async decode(url: string, sink: TileSink, signal: AbortSignal) {
        const source = await this.deps.open(url, { signal });
        return { source, result: await decodeGrib2(source.body, { mode: 'mrms', sink, signal }) };
    }

    /** Decodes the first PrecipFlag file that exists, nearest-sampled for the job's tiles. */
    private async decodeFlag(urls: readonly string[], request: DecodeRequest, signal: AbortSignal): Promise<FlagTiles> {
        for (const [index, url] of urls.entries()) {
            let source: OpenedSource;
            try {
                source = await this.deps.open(url, { signal });
            } catch (error) {
                if (isMissing(error) && index < urls.length - 1) continue;
                throw error;
            }
            const tiles = new Map<string, EncodedTile>();
            const sink = new TileSink({ tiles: request.tiles, pool: 'nearest', sentinels: request.sentinels, onTile: (tile) => tiles.set(tileId(tile.key), tile) });
            await decodeGrib2(source.body, { mode: 'mrms', sink, signal });
            return { tiles, grid: sink.currentGrid };
        }
        throw new Error('No PrecipFlag file to pair with this scan');
    }

    /** Streams one level and keeps only the requested rectangle; the download is cancelled after its last row. */
    private async runWindow(request: WindowRequest): Promise<void> {
        const now = this.deps.now ?? (() => performance.now());
        const started = now();
        const abort = new AbortController();
        this.jobs.set(request.jobId, { abort, sink: null });
        try {
            const sink = new WindowSink({ rows: request.rows, cols: request.cols, sentinels: request.sentinels, expected: this.deps.windowGrid });
            const source = await this.deps.open(request.url, { signal: abort.signal });
            const result = await decodeGrib2(source.body, { mode: 'mrms', sink, signal: abort.signal });
            if (abort.signal.aborted) return;
            if (sink.rowsKept !== sink.rowsN) throw new Error('Level ended before the end of the window');
            this.deps.post({
                type: 'window', jobId: request.jobId, grid: toWire(sink.grid!), rows: request.rows, cols: request.cols,
                data: sink.data.buffer as ArrayBuffer,
            }, [sink.data.buffer as ArrayBuffer]);
            this.deps.post({
                type: 'done', jobId: request.jobId, rowsRead: result.rowsRead, bytesRead: result.bytesRead,
                ms: now() - started, fromCache: source.fromCache,
            });
        } catch (error) {
            if (abort.signal.aborted) return;
            this.deps.post({
                type: 'error', jobId: request.jobId,
                message: error instanceof Error ? error.message : String(error),
                retryable: isRetryable(error),
            });
        } finally {
            this.jobs.delete(request.jobId);
        }
    }
}
