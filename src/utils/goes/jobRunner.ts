import { ExpiringMap } from '../helpers/expiringMap.ts';
import { GOES_BLOCK_BYTES, GOES_MERGE_GAP_BYTES, GOES_MERGE_RUN_BYTES, GOES_TILE_WRITE_QUEUE_BYTES, GOES_WHOLE_FILE_BYTES } from '../../config/goes.ts';
import { AbiFile } from '@edgewarn/web-utils/goes';
import type { AbiByteRange, AbiGridInfo, ByteSource } from '@edgewarn/web-utils/goes';
import { fetchRange, GoesHttpError } from '@edgewarn/web-utils/goes/feed';
import type { GoesBandCache } from '@edgewarn/web-utils/goes/feed';
import type { GoesDecodeRequest, GoesMetaRequest, GoesRequest, GoesResponse, GoesWireGrid } from './protocol.ts';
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
    /** Files at most this size are read whole (default `GOES_WHOLE_FILE_BYTES`). */
    wholeFileBytes?: number;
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

/** A piece of a file: bytes [start, end) and the key it is cached under, unique in the file. */
interface FilePart { key: string; start: number; end: number }

/** A request under way and the jobs waiting for it; it is aborted once none is left. */
interface Flight { run: readonly FilePart[]; bytes: Promise<Uint8Array>; abort: AbortController; jobs: Set<AbortSignal> }

/** For reads several jobs share: one cancelled job must not fail the others. */
const NEVER = new AbortController().signal;

/**
 * A file as the HDF5 reader sees it. The reader asks for hundreds of small slices of metadata; they are answered from
 * the file's head and small blocks past it, or from the whole file when its tiles need all of it anyway. The bytes come
 * from the job runner, so they share its memory cache and its requests.
 */
class FileSource implements ByteSource {
    readonly requests = 0;
    readonly bytesFetched = 0;
    /** Read the whole file at once, in the one request its tiles are cut from. */
    whole = false;
    private readonly size: number;
    /** The first bytes of the file, where metadata sits and image data may start. */
    readonly head: FilePart;
    private readonly load: (parts: FilePart[]) => Promise<Uint8Array[]>;

    constructor(size: number, headBytes: number, load: (parts: FilePart[]) => Promise<Uint8Array[]>) {
        this.size = size;
        this.head = { key: 'head', start: 0, end: Math.min(size, headBytes) };
        this.load = load;
    }

    private parts(offset: number, end: number): FilePart[] {
        if (this.whole) return [wholePart(this.size)];
        if (end <= this.head.end) return [this.head];
        const out: FilePart[] = [];
        for (let start = offset - (offset % GOES_BLOCK_BYTES); start < end; start += GOES_BLOCK_BYTES) {
            out.push({ key: `m${start}`, start, end: Math.min(this.size, start + GOES_BLOCK_BYTES) });
        }
        return out;
    }

    async read(offset: number, length: number): Promise<Uint8Array> {
        const end = offset + length;
        if (end > this.size) throw new RangeError(`Read past the end of the file: ${offset}+${length} of ${this.size}`);
        const parts = this.parts(offset, end);
        const pieces = await this.load(parts);
        if (parts.length === 1) return pieces[0].subarray(offset - parts[0].start, end - parts[0].start);
        const out = new Uint8Array(length);
        parts.forEach((part, i) => {
            const from = Math.max(offset, part.start);
            out.set(pieces[i].subarray(from - part.start, Math.min(end, part.end) - part.start), from - offset);
        });
        return out;
    }
}

const wholePart = (size: number): FilePart => ({ key: 'all', start: 0, end: size });

interface OpenFile {
    source: FileSource;
    file: AbiFile;
    info: Map<string, Promise<AbiGridInfo>>;
    /** Per variable: the read of its chunk index, shared by every job that waits for it. */
    index: Map<string, Promise<unknown>>;
}

/** The promise kept under `key`, made by `load` when there is none; a failed one is forgotten so the next caller tries again. */
function shared<T>(kept: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
    let p = kept.get(key);
    if (!p) {
        p = load();
        p.catch(() => kept.delete(key));
        kept.set(key, p);
    }
    return p;
}

/** Parts sorted by file position and grouped into requests: neighbours share one, up to a size that still leaves work for parallel connections. */
function mergeParts(parts: readonly FilePart[]): FilePart[][] {
    const runs: FilePart[][] = [];
    for (const part of [...parts].sort((a, b) => a.start - b.start)) {
        const run = runs.at(-1);
        if (run && part.start - run[run.length - 1].end <= GOES_MERGE_GAP_BYTES && part.end - run[0].start <= GOES_MERGE_RUN_BYTES) run.push(part);
        else runs.push([part]);
    }
    return runs;
}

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
 * from memory or the network, and cuts them in one inflate pass. Parsed metadata is kept per file. Tiles to keep (its own, and composites' fused tiles sent by the page) are
 * written to disk only while no job runs, so deflating them never delays a decode.
 */
export class GoesJobRunner {
    private deps: GoesRunnerDeps;
    private jobs = new Map<number, AbortController>();
    private files = new ExpiringMap<string, Promise<OpenFile>>();
    private gate: Gate;
    /** Requests under way, by the URL and key of every part they carry. */
    private flights = new Map<string, Flight>();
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
    private open({ url, size, headBytes }: { url: string; size: number; headBytes: number }, whole: boolean): Promise<OpenFile> {
        let p = this.files.get(url);
        if (p) {
            this.files.touch(url);
            return p;
        }
        const source = new FileSource(size, headBytes, async (parts) => (await this.read(url, parts, NEVER, false)).pieces);
        source.whole = whole && this.isSmall(size);
        p = AbiFile.open(source).then((file) => ({ source, file, info: new Map(), index: new Map() }));
        p.catch(() => this.files.delete(url));
        this.files.set(url, p);
        const max = this.deps.metaCacheFiles ?? 8;
        while (this.files.size > max) this.files.delete(this.files.keys().next().value!);
        return p;
    }

    private isSmall(size: number): boolean {
        return size <= (this.deps.wholeFileBytes ?? GOES_WHOLE_FILE_BYTES);
    }

    private gridInfo(open: OpenFile, variable: string): Promise<AbiGridInfo> {
        return shared(open.info, variable, () => open.file.gridInfo(variable));
    }

    /** Reads a variable's chunk index into the file's metadata; the first job's read serves the rest. */
    private loadIndex(open: OpenFile, variable: string): Promise<unknown> {
        return shared(open.index, variable, () => open.file.bandRange(variable, [0, 1]));
    }

    private async meta(request: GoesMetaRequest): Promise<void> {
        try {
            const open = await this.open(request, request.whole);
            const info = await this.gridInfo(open, request.variable);
            this.deps.post({ type: 'meta', reqId: request.reqId, grid: toWireGrid(info), error: null });
        } catch (error) {
            this.deps.post({ type: 'meta', reqId: request.reqId, grid: null, error: error instanceof Error ? error.message : String(error) });
        }
    }

    /**
     * The bytes of each part: from memory, else from a request already under way for another job, else from the
     * network, with parts that lie next to each other in the file sharing one request. `gated` requests count against
     * the fetch limit; metadata does not wait behind image data.
     */
    private async read(url: string, parts: readonly FilePart[], signal: AbortSignal, gated: boolean): Promise<{ pieces: Uint8Array[]; cached: boolean }> {
        const held = await Promise.all(parts.map((part) => this.deps.cache.get(`${url}#${part.key}`)));
        signal.throwIfAborted();
        const missing = parts.filter((_, i) => !held[i]);
        this.stats.cacheHits += parts.length - missing.length;
        for (const run of mergeParts(missing.filter((part) => !this.flights.has(`${url}#${part.key}`)))) this.fetchRun(url, run, gated);
        const flights = new Map(missing.map((part) => [part, this.flights.get(`${url}#${part.key}`)!]));
        const leave = () => {
            for (const flight of flights.values()) if (flight.jobs.delete(signal) && flight.jobs.size === 0) { this.land(url, flight); flight.abort.abort(); }
        };
        for (const flight of flights.values()) flight.jobs.add(signal);
        signal.addEventListener('abort', leave, { once: true });
        try {
            const pieces = await Promise.all(parts.map(async (part, i) => {
                const flight = flights.get(part);
                if (!flight) return held[i]!;
                const start = flight.run[0].start;
                return (await flight.bytes).subarray(part.start - start, part.end - start);
            }));
            return { pieces, cached: missing.length === 0 };
        } finally {
            signal.removeEventListener('abort', leave);
        }
    }

    /** One ranged GET for parts in file order. Each is kept in memory by itself, so a later job can ask for any of them. */
    private fetchRun(url: string, run: readonly FilePart[], gated: boolean): void {
        const start = run[0].start, end = run[run.length - 1].end;
        const abort = new AbortController();
        const fetchBytes = () => fetchRange(url, start, end, this.deps.fetcher ?? globalThis.fetch, abort.signal);
        const bytes = (gated ? this.gate.run(() => {
            this.stats.maxInFlight = Math.max(this.stats.maxInFlight, this.gate.inFlight);
            return fetchBytes();
        }) : fetchBytes()).then((got) => {
            this.stats.fetches++;
            this.stats.bytesFetched += got.byteLength;
            for (const part of run) {
                const piece = got.subarray(part.start - start, part.end - start);
                // A copy when shared: a kept view would hold the whole request's buffer.
                void this.deps.cache.put(`${url}#${part.key}`, run.length > 1 ? piece.slice() : piece, part.start);
            }
            return got;
        }).finally(() => this.land(url, flight));
        bytes.catch(() => {}); // every job waiting on it handles the failure
        const flight: Flight = { run, bytes, abort, jobs: new Set() };
        for (const part of run) this.flights.set(`${url}#${part.key}`, flight);
    }

    /** No job can join this request any more: it is done, or about to be aborted. */
    private land(url: string, flight: Flight): void {
        for (const part of flight.run) {
            const id = `${url}#${part.key}`;
            if (this.flights.get(id) === flight) this.flights.delete(id);
        }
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
            // Small files: one request for everything, one cache entry, every tile row served from it. It is read before the
            // file is opened, so the download counts against the fetch limit and stops with its jobs; the metadata then
            // comes from memory.
            const whole = this.isSmall(request.size) ? wholePart(request.size) : null;
            const file = whole ? await this.read(request.url, [whole], signal, true) : null;
            const open = await this.open(request, true);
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
            await this.loadIndex(open, request.variable);
            // One range per chunk, in row order: a chunk row on the edge between two tile rows is then the same piece to both.
            const ranges = (await open.file.bandRange(request.variable, sink.rowRange)).flatMap((range) => range.chunks.map(
                (chunk): AbiByteRange => ({ start: chunk.address, end: chunk.address + chunk.size, chunks: [chunk], key: `c${chunk.address}` })));

            // In a large file, the chunks inside the head (2.8 MB of an MCMIP file's first band) came with the metadata.
            const { head } = open.source;
            const partOf = (r: AbiByteRange): FilePart => whole ?? (r.end <= head.end ? head : r);
            const parts = whole ? [whole] : [...new Set(ranges.map(partOf))];
            const { pieces: got, cached } = file ?? await this.read(request.url, parts, signal, true);
            const bytesOf = new Map(parts.map((part, i) => [part, got[i]]));
            const bytesRead = got.reduce((n, piece) => n + piece.byteLength, 0);
            const pieces = new Map(ranges.map((r) => { const part = partOf(r); return [r, bytesOf.get(part)!.subarray(r.start - part.start, r.end - part.start)]; }));
            signal.throwIfAborted();
            await open.file.readRows(request.variable, sink.rowRange, sink, (r) => (async function* () { yield pieces.get(r)!; })(), { signal, ranges });
            sink.finish();
            this.deps.post({ type: 'done', jobId: request.jobId, bytesRead, fromCache: cached, ms: now() - started });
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
