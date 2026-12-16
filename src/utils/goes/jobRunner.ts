import { ExpiringMap } from '../helpers/expiringMap.ts';
import { GOES_TILE_SIZE, GOES_TILE_WRITE_QUEUE_BYTES, GOES_WHOLE_FILE_BYTES } from '../../config/goes.ts';
import { AbiFile } from '@edgewarn/web-utils/goes';
import type { AbiByteRange, AbiGridInfo } from '@edgewarn/web-utils/goes';
import { fetchRange, GoesHttpError } from '@edgewarn/web-utils/goes/feed';
import type { GoesBandCache } from '@edgewarn/web-utils/goes/feed';
import type { GoesDecodeRequest, GoesMetaRequest, GoesRequest, GoesResponse, GoesWireGrid } from './protocol.ts';
import { ReadAheadSource } from '@edgewarn/web-utils/goes/feed';
import { GoesTileSink } from './tiling/GoesTileSink.ts';
import { isRetryableFetchError } from '../helpers/http.ts';
import type { GoesTileCache, GoesTileFormat } from './tileCache.ts';

interface TileWrite { key: string; data: ArrayBuffer; format: GoesTileFormat; width: number; height: number; meta: unknown }

interface GoesRunnerDeps {
    post: (message: GoesResponse, transfer?: Transferable[]) => void;
    /** File bytes in memory only, so tile rows of one small file share one read. */
    cache: GoesBandCache;
    /** Decoded tiles on disk, for jobs that ask to persist. */
    tiles: GoesTileCache;
    fetcher?: typeof fetch;
    now?: () => number;
    metaCacheFiles?: number;
    fetchConcurrency?: number;
}

/** Network hiccups and server errors are worth retrying; a missing file or corrupt data is not. */
const isRetryable = (error: unknown): boolean => isRetryableFetchError(error, GoesHttpError);

function toWireGrid(info: AbiGridInfo): GoesWireGrid {
    return {
        x0: info.x.start, y0: info.y.start, dx: info.x.step, dy: info.y.step, width: info.width, height: info.height,
        perspectivePointHeight: info.projection.perspectivePointHeight, semiMajorAxis: info.projection.semiMajorAxis,
        semiMinorAxis: info.projection.semiMinorAxis, lon0: info.projection.longitudeOfProjectionOrigin,
        scale: info.scale, offset: info.offset, fill: info.fill ?? 65535,
    };
}

interface OpenFile { file: AbiFile; info: Map<string, Promise<AbiGridInfo>> }

/** A counting semaphore: at most `limit` band fetches in flight across all jobs. */
class Gate {
    private active = 0;
    private waiting: Array<() => void> = [];
    limit: number;
    constructor(limit: number) { this.limit = limit; }
    async run<T>(fn: () => Promise<T>): Promise<T> {
        if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
        this.active++;
        try { return await fn(); } finally {
            this.active--;
            this.waiting.shift()?.();
        }
    }
    get inFlight(): number { return this.active; }
}

/**
 * Decodes GOES tile rows. Kept free of Worker globals so tests drive it directly; the worker entry is
 * a thin shell. A job is one (file, variable, level, tile row): tiles kept on disk are sent from there;
 * for the rest it reads only the chunks covering that row plus its halo (the whole file when it is small),
 * from memory or the network, and cuts them in one inflate pass. Parsed metadata is kept per file; its
 * read buffers are released. Tiles to keep (its own, and composites' fused tiles sent by the page) are
 * written to disk only while no job runs, so deflating them never delays a decode.
 */
export class GoesJobRunner {
    private deps: GoesRunnerDeps;
    private jobs = new Map<number, AbortController>();
    private files = new ExpiringMap<string, Promise<OpenFile>>();
    private gate: Gate;
    private writes: TileWrite[] = [];
    private writeBytes = 0;
    private writing = false;
    stats = { fetches: 0, bytesFetched: 0, cacheHits: 0, tileHits: 0, maxInFlight: 0, writesDropped: 0 };

    constructor(deps: GoesRunnerDeps) {
        this.deps = deps;
        this.gate = new Gate(deps.fetchConcurrency ?? 4);
    }

    get activeJobs(): number { return this.jobs.size; }

    handle(request: GoesRequest): Promise<void> | void {
        switch (request.type) {
            case 'decode': return this.run(request);
            case 'meta': return this.meta(request);
            case 'cancel': this.jobs.get(request.jobId)?.abort(); return;
            case 'keep': return this.keep({ key: request.key, data: request.data, format: 'rgba8', width: request.width, height: request.height, meta: null });
            case 'config':
                this.deps.cache.configure(0, 0, request.memoryCacheBytes);
                this.deps.tiles.configure(request.tileCacheBytes, request.tileCacheMaxAgeMs);
                this.deps.metaCacheFiles = request.metaCacheFiles;
                this.gate.limit = request.fetchConcurrency;
                return;
        }
    }

    /** Queue a tile for disk, dropping the oldest past the queue budget (a busy stretch keeps only its latest). */
    private keep(write: TileWrite): void {
        this.writes.push(write);
        this.writeBytes += write.data.byteLength;
        while (this.writeBytes > GOES_TILE_WRITE_QUEUE_BYTES && this.writes.length > 1) {
            this.writeBytes -= this.writes.shift()!.data.byteLength;
            this.stats.writesDropped++;
        }
        void this.drainWrites();
    }

    /** Write queued tiles one at a time while no job runs; a job starting mid-queue waits at most one write. */
    private async drainWrites(): Promise<void> {
        if (this.writing) return;
        this.writing = true;
        try {
            while (this.writes.length && this.jobs.size === 0) {
                const w = this.writes.shift()!;
                this.writeBytes -= w.data.byteLength;
                await this.deps.tiles.put(w.key, w.data, w.format, w.width, w.height, w.meta);
            }
        } finally {
            this.writing = false;
        }
    }

    /** Open (or reuse) a file's metadata. The first open per file is shared by every job that wants it. */
    private open(url: string, headBytes: number): Promise<OpenFile> {
        let p = this.files.get(url);
        if (p) {
            this.files.touch(url);
            return p;
        }
        const source = new ReadAheadSource(url, { headBytes, fetcher: this.deps.fetcher });
        // No abort signal: the open is shared, and one cancelled job must not fail the others.
        p = AbiFile.open(source).then((file) => ({ file, info: new Map() }));
        p.catch(() => this.files.delete(url));
        this.files.set(url, p);
        const max = this.deps.metaCacheFiles ?? 8;
        while (this.files.size > max) this.files.delete(this.files.keys().next().value!);
        return p;
    }

    private async gridInfo(open: OpenFile, variable: string): Promise<AbiGridInfo> {
        let p = open.info.get(variable);
        if (!p) {
            p = open.file.gridInfo(variable);
            p.catch(() => open.info.delete(variable));
            open.info.set(variable, p);
        }
        return p;
    }

    private async meta(request: GoesMetaRequest): Promise<void> {
        try {
            const open = await this.open(request.url, request.headBytes);
            const info = await this.gridInfo(open, request.variable);
            this.deps.post({ type: 'meta', reqId: request.reqId, grid: toWireGrid(info), error: null });
        } catch (error) {
            this.deps.post({ type: 'meta', reqId: request.reqId, grid: null, error: error instanceof Error ? error.message : String(error) });
        }
    }

    /** Bytes for `key` covering file [start, end): memory first, else one ranged GET (kept in memory for next time). */
    private async bytes(key: string, url: string, start: number, end: number, signal: AbortSignal): Promise<{ bytes: Uint8Array; cached: boolean }> {
        const hit = await this.deps.cache.get(key);
        if (hit && hit.byteLength === end - start) { this.stats.cacheHits++; return { bytes: hit, cached: true }; }
        const bytes = await this.gate.run(() => {
            this.stats.maxInFlight = Math.max(this.stats.maxInFlight, this.gate.inFlight);
            return fetchRange(url, start, end, this.deps.fetcher ?? globalThis.fetch, signal);
        });
        this.stats.fetches++;
        this.stats.bytesFetched += bytes.byteLength;
        void this.deps.cache.put(key, bytes, start);
        return { bytes, cached: false };
    }

    private async run(request: GoesDecodeRequest): Promise<void> {
        const now = this.deps.now ?? (() => performance.now());
        const started = now();
        const abort = new AbortController();
        this.jobs.set(request.jobId, abort);
        const signal = abort.signal;
        try {
            const tileKey = (tx: number) => `${request.url}|${request.variable}|${request.level}/${tx}/${request.ty}`;
            let txs = request.txs;
            if (request.persist) {
                // A kept tile carries its grid, so a row served wholly from disk opens no file.
                const kept = await Promise.all(txs.map((tx) => this.deps.tiles.get(tileKey(tx))));
                signal.throwIfAborted();
                txs.forEach((tx, i) => {
                    const tile = kept[i];
                    if (!tile) return;
                    this.stats.tileHits++;
                    this.deps.post({
                        type: 'tile', jobId: request.jobId, key: { level: request.level, tx, ty: request.ty }, grid: tile.meta as GoesWireGrid,
                        width: tile.width, height: tile.height, data: tile.data,
                    }, [tile.data]);
                });
                txs = txs.filter((_, i) => !kept[i]);
                if (!txs.length) {
                    this.deps.post({ type: 'done', jobId: request.jobId, bytesRead: 0, fromCache: true, ms: now() - started });
                    return;
                }
            }
            const open = await this.open(request.url, request.headBytes);
            const info = await this.gridInfo(open, request.variable);
            const grid = toWireGrid(info);
            const sink = new GoesTileSink({
                width: info.width, height: info.height, level: request.level, ty: request.ty, txs, fill: grid.fill,
                onTile: (tile) => {
                    // A copy: the tile itself is transferred to the page below.
                    if (request.persist) this.keep({ key: tileKey(tile.key.tx), data: tile.data.slice(0), format: 'u16', width: tile.width, height: tile.height, meta: grid });
                    this.deps.post({
                        type: 'tile', jobId: request.jobId, key: tile.key, grid, width: tile.width, height: tile.height, data: tile.data,
                    }, [tile.data]);
                },
            });
            const ranges = await open.file.bandRange(request.variable, sink.rowRange, { bandRows: GOES_TILE_SIZE });
            // The chunk index is parsed now; the head and read-ahead blocks are no longer needed.
            open.file.release();

            let bytesRead = 0, allCached = true;
            const pieces = new Map<AbiByteRange, Uint8Array>();
            if (request.size > 0 && request.size <= GOES_WHOLE_FILE_BYTES) {
                // Small files: one request for everything, one cache entry, every tile row served from it.
                const whole = await this.bytes(`${request.url}#all`, request.url, 0, request.size, signal);
                allCached = whole.cached;
                bytesRead = whole.bytes.byteLength;
                for (const r of ranges) pieces.set(r, whole.bytes.subarray(r.start, r.end));
            } else {
                // Fetch every range of this row at once (bounded by the gate), decode in row order.
                const got = await Promise.all(ranges.map((r) => this.bytes(`${request.url}#${r.key}`, request.url, r.start, r.end, signal)));
                ranges.forEach((r, i) => { pieces.set(r, got[i].bytes); bytesRead += got[i].bytes.byteLength; allCached &&= got[i].cached; });
            }
            signal.throwIfAborted();
            await open.file.readRows(request.variable, sink.rowRange, sink, (r) => (async function* () { yield pieces.get(r)!; })(), { signal, ranges });
            sink.finish();
            this.deps.post({ type: 'done', jobId: request.jobId, bytesRead, fromCache: allCached, ms: now() - started });
        } catch (error) {
            // A cancelled job is already forgotten by the main thread, so it gets no reply.
            if (signal.aborted) return;
            this.deps.post({
                type: 'error', jobId: request.jobId,
                message: error instanceof Error ? error.message : String(error),
                retryable: isRetryable(error),
            });
        } finally {
            this.jobs.delete(request.jobId);
            void this.drainWrites();
        }
    }
}
