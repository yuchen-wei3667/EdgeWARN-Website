import { setHafsStorm, verticalOf, type ModelFieldFrame, type ModelFieldRead, describeGrid, gridMismatch, ModelCancelled, ModelHttpError, ModelMissing, runComparison, fieldReducer, getModelField, inputsFor, recipeFor, getDataset, type EnsembleProduct, type ModelDataset, EnsembleReducer, memberIds, offeredProducts, type ComputedStat, projectionFor, type GridProjection, combineInputs, combinesBeforeDecimation, decimateMean, DIAGNOSTIC_RECIPES, ModelFetcher, loadDatasetAdapter, cutTile, levelLayout, buildLevelContours } from '@edgewarn/web-utils/models';
import { HALF_NAN, toHalf, type LevelGrid, type ModelGrid } from '@edgewarn/web-utils/grib2';
import { HALF_TO_FLOAT } from './half.ts';
import type { ModelMessageCache } from './messageCache.ts';
import type { ModelDecodeRequest, ModelRequest, ModelResponse } from './protocol.ts';
import type { SourceContext } from './sources/types.ts';
import type { ComparisonFrameInfo } from './compare/types.ts';
import { runLevelTask } from './levelTasks.ts';
import webUtilsPackage from '@edgewarn/web-utils/package.json' with { type: 'json' };

/** The OM reader stays in the site (it is built on Open-Meteo's file reader) and loads in its own chunk, only for a model that needs it. */
const loadOmGridAdapter = async () => (await import('./om/gridReader.ts')).omGridAdapter;

/** Members read at once when the dataset does not say. */
const DEFAULT_MEMBER_BATCH = 6;
const NORMALIZATION_REFERENCE_RUNS = 30;
/** Full-resolution combined grids kept so a frame's other levels of detail skip the decode and combine. */
const FULL_FRAME_ENTRIES = 4;
/** Bytes of level grids decoded for a sibling job and not yet taken by it; past this the oldest go (that job then decodes them itself). */
const SHARED_LEVEL_BYTES = 64 * 1024 * 1024;
/** Finished levels kept in memory when the page sends no budget (tests and tools). */
const DEFAULT_LEVEL_CACHE_BYTES = 48 * 1024 * 1024;
/**
 * Disk key prefix of finished levels. They are written by this package's decoder and recipes, so its version is part
 * of the key: an upgrade that changes a recipe never serves a level the old one made.
 */
const LEVEL_KEY_PREFIX = `level|${webUtilsPackage.version}|`;
/** Coarsest-but-one level and coarser go to disk: L1/L2 are smaller than their GRIB2 messages, L0 is 2-8x larger. */
const LEVEL_DISK_MIN = 1;

/** The live decode jobs of one frame in this worker: how many want each level, and the messages each level was already served from. */
interface FrameShare { levels: Map<number, number>; served: Set<string> }
interface SharedLevel { frame: string; grid: ModelGrid; level: LevelGrid; bytes: number }

/** A frame without its level: the jobs of one frame's levels of detail read the same messages. */
const shareKeyOf = (req: ModelDecodeRequest) => [
    req.model, req.product, req.fieldId, req.initMs, req.minutes, req.member ?? '', req.storm ?? '', req.threshold ? `${req.threshold.op}${req.threshold.value}` : '',
].join('|');

interface CombinedField { combined: { data: Uint16Array; channels: 1 | 2 }; grid: ModelGrid; proj: GridProjection; reads: ModelFieldRead[]; fetched: number }

/** A frame's finished level: what a job needs to cut tiles, contour or run a task without reading or decoding again. */
interface FinishedLevel {
    combined: { data: Uint16Array; channels: 1 | 2 };
    grid: ModelGrid;
    reads: ModelFieldRead[];
    ensemble?: ModelFieldFrame['ensemble'];
    normalization?: ModelFieldFrame['normalization'];
}

/** Disk form of a finished level: a u32 header length, the JSON header, padding to an even offset, then the float16 cells. */
function levelToBytes(level: FinishedLevel): Uint8Array {
    const { combined, ...rest } = level;
    const header = new TextEncoder().encode(JSON.stringify({ ...rest, channels: combined.channels, cells: combined.data.length }));
    const offset = (4 + header.length + 1) & ~1;
    const out = new Uint8Array(offset + combined.data.byteLength);
    new DataView(out.buffer).setUint32(0, header.length, true);
    out.set(header, 4);
    out.set(new Uint8Array(combined.data.buffer, combined.data.byteOffset, combined.data.byteLength), offset);
    return out;
}

function levelFromBytes(bytes: Uint8Array): FinishedLevel | null {
    if (bytes.byteLength < 4) return null;
    const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
    const offset = (4 + length + 1) & ~1;
    const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Omit<FinishedLevel, 'combined'> & { channels: 1 | 2; cells: number };
    if (bytes.byteLength !== offset + head.cells * 2) return null;
    const start = bytes.byteOffset + offset;
    // A view when aligned (a disk read starts at 0), else a copy.
    const data = start % 2 === 0 ? new Uint16Array(bytes.buffer, start, head.cells) : new Uint16Array(bytes.slice(offset).buffer);
    const { channels, cells: _cells, ...rest } = head;
    return { ...rest, combined: { data, channels } };
}

class ModelGridMismatch extends Error {}

/** Member fallback for a statistic, or null when no member reduction exists. */
export function computedStatOf(dataset: ModelDataset, product: EnsembleProduct): ComputedStat | null {
    const ens = dataset.ensemble;
    if (!ens) return null;
    if (product === 'min' || product === 'max' || product === 'exceed') return product;
    return product === 'mean' ? 'mean' : product === 'sprd' ? 'sd' : null;
}

interface ModelJobRunnerOptions {
    post: (message: ModelResponse, transfer?: Transferable[]) => void;
    cache: ModelMessageCache;
    fetch?: typeof fetch;
    idxEntries?: number;
    idxBytes?: number;
    levelCacheBytes?: number;
    fetchConcurrency?: number;
}

/**
 * Runs decode jobs inside the worker (or in Node for tests and tools). One job is one field, run,
 * valid time and level: the dataset's source adapter locates the field's data and reads just those bytes
 * (memory -> Cache Storage -> network, byte-adjacent ranges merged into one request) and decodes only the
 * requested level; this class then combines the inputs, cuts the requested tiles and transfers them.
 * The jobs of one frame's levels of detail run in one worker together, so a message is decoded once for every
 * level they want, and each takes its own (`decodeLevel`). A finished level is kept (`levels`, and on disk for L1/L2),
 * so a pan, a readout, a level switch or a revisit cuts tiles from it instead of reading and decoding again; so is a
 * combine-before-decimation field's full-resolution grid, which the frame's other levels of detail reuse (see `fullFrames`).
 */
export class ModelJobRunner {
    private opts: ModelJobRunnerOptions;
    private readonly fetcher: ModelFetcher;
    private cancelled = new Set<number>();
    /** The controller of each running job, aborted when its job is cancelled so its downloads stop. */
    private aborts = new Map<number, AbortController>();
    private proj: GridProjection | null = null;
    private projKey = '';
    private barrier: Promise<void> = Promise.resolve();
    private active = new Set<Promise<void>>();
    /** Pre-decimation grids of fields that combine at full resolution, shared by that frame's levels (oldest first). */
    private fullFrames = new Map<string, Promise<CombinedField>>();
    /** Live decode jobs by frame (`shareKeyOf`). */
    private shares = new Map<string, FrameShare>();
    /** Level grids one job decoded for a sibling, by message key and level (`key#level`), oldest first; each is taken once. */
    private sharedLevels = new Map<string, SharedLevel>();
    private sharedBytes = 0;
    /** Finished levels by frame and level (`shareKeyOf|level`), least recently used first. */
    private levels = new Map<string, FinishedLevel>();
    private levelBytes = 0;

    constructor(options: ModelJobRunnerOptions) {
        this.opts = options;
        this.fetcher = new ModelFetcher({ cache: options.cache, fetch: options.fetch, textEntries: options.idxEntries, textBytes: options.idxBytes, concurrency: options.fetchConcurrency });
    }

    get stats(): ModelFetcher['stats'] { return this.fetcher.stats; }

    async handle(req: ModelRequest): Promise<void> {
        if (req.type === 'config') {
            this.fetcher.opts.textEntries = req.idxEntries;
            this.fetcher.opts.textBytes = req.idxBytes;
            this.fetcher.opts.concurrency = req.fetchConcurrency;
            this.opts.levelCacheBytes = req.levelCacheBytes;
            this.trimLevels();
            this.opts.cache.configure(req.memoryCacheBytes, req.messageCacheBytes, req.messageCacheMaxAgeMs);
            return;
        }
        if (req.type === 'cancel') {
            this.cancelled.add(req.jobId);
            this.aborts.get(req.jobId)?.abort();
            return;
        }
        // Registered on arrival: a sibling level's job that decodes first then decodes this level too.
        const shareKey = req.compare ? null : shareKeyOf(req);
        if (shareKey) this.joinShare(shareKey, req.level);
        const ready = req.compare ? Promise.all([this.barrier, ...this.active]) : this.barrier;
        const pending = ready.then(() => this.decode(req, shareKey));
        if (req.compare) this.barrier = pending.catch(() => {});
        this.active.add(pending);
        try { await pending; } finally {
            this.active.delete(pending);
            if (shareKey) this.leaveShare(shareKey, req.level);
        }
    }

    private joinShare(key: string, level: number): void {
        let share = this.shares.get(key);
        if (!share) this.shares.set(key, share = { levels: new Map(), served: new Set() });
        share.levels.set(level, (share.levels.get(level) ?? 0) + 1);
    }

    /** The last job of a frame ended: what was decoded for it and never taken goes too. */
    private leaveShare(key: string, level: number): void {
        const share = this.shares.get(key);
        if (!share) return;
        const left = (share.levels.get(level) ?? 1) - 1;
        if (left > 0) share.levels.set(level, left); else share.levels.delete(level);
        if (share.levels.size > 0) return;
        this.shares.delete(key);
        for (const [id, entry] of [...this.sharedLevels]) if (entry.frame === key) this.dropShared(id);
    }

    private dropShared(id: string): void {
        const entry = this.sharedLevels.get(id);
        if (!entry) return;
        this.sharedLevels.delete(id);
        this.sharedBytes -= entry.bytes;
    }

    /**
     * Decode one message at `level` for a job of frame `shareKey`: take it if a sibling job decoded it, else decode it
     * together with the levels the frame's other live jobs still want from that message, and keep those for them.
     */
    private decodeShared(shareKey: string, level: number): NonNullable<SourceContext['decodeLevel']> {
        return (key, decode) => {
            const own = `${key}#${level}`;
            const share = this.shares.get(shareKey);
            share?.served.add(own);
            const kept = this.sharedLevels.get(own);
            if (kept) {
                this.dropShared(own);
                return { grid: kept.grid, level: kept.level };
            }
            const extra = share ? [...share.levels.keys()].filter((l) => l !== level && !share.served.has(`${key}#${l}`) && !this.sharedLevels.has(`${key}#${l}`)) : [];
            const { grid, levels } = decode([level, ...extra]);
            const at = (l: number) => levels.find((g) => g.level === l)!;
            for (const l of extra) {
                const decoded = at(l);
                const bytes = decoded.data.byteLength;
                this.sharedLevels.set(`${key}#${l}`, { frame: shareKey, grid, level: decoded, bytes });
                this.sharedBytes += bytes;
            }
            while (this.sharedBytes > SHARED_LEVEL_BYTES && this.sharedLevels.size) this.dropShared(this.sharedLevels.keys().next().value!);
            return { grid, level: at(level) };
        };
    }

    private check(jobId: number): void {
        if (this.cancelled.has(jobId)) throw new ModelCancelled();
    }

    /** One worker serves every dataset, so the cached projection is keyed by everything that shapes it. */
    private projection(grid: Parameters<typeof projectionFor>[0]): GridProjection {
        const next = projectionFor(grid);
        if (!this.proj || this.projKey !== next.key) {
            this.proj = next;
            this.projKey = next.key;
        }
        return this.proj;
    }

    private async produceField(req: ModelDecodeRequest, signal?: AbortSignal, shareKey: string | null = null) {
        const dataset = getDataset(req.model);
        if (!offeredProducts(dataset).includes(req.product)) throw new ModelMissing(`${dataset.label} has no ${req.product} product`);
        const def = getModelField(req.fieldId);
        if (!def) throw new Error(`Unknown model field ${req.fieldId}`);
        if (!def.models.includes(req.model)) throw new Error(`${dataset.label} does not offer ${req.fieldId}`);
        const requestedProduct = dataset.products.find((p) => p.id === req.product);
        if (requestedProduct?.fields && !requestedProduct.fields.includes(def.id)) throw new ModelMissing(`${def.label} has no ${req.product} product`);
        // A product published only at some cycles is still offered at the others when members can compute it.
        if (requestedProduct?.cycles && !requestedProduct.cycles.includes(new Date(req.initMs).getUTCHours()) && !computedStatOf(dataset, req.product)) {
            throw new ModelMissing(`${req.product} is unavailable for this ${new Date(req.initMs).getUTCHours()} UTC cycle`);
        }
        const factor = dataset.factors[req.level];
        if (!factor) throw new Error(`No model level ${req.level}`);

        // A sub-hourly dataset addresses its objects by file index, an hourly one by forecast hour.
        const step = dataset.fileIndexOf(req.minutes);
        const selectors = inputsFor(def, req.model);
        const recipe = recipeFor(def, req.model);
        const reducer = fieldReducer(def, req.model);
        const onLoading = DIAGNOSTIC_RECIPES.has(recipe) || recipe === 'thetae' ? (message: string) => {
            check();
            this.opts.post({ type: 'loading', jobId: req.jobId, message });
        } : undefined;
        // A direction cannot be averaged, so such a field is combined at full resolution and decimated after.
        const fullFirst = combinesBeforeDecimation(recipe) && factor > 1;
        // GEM's components Open-Meteo lacks name ECCC GeoMet as their source; the dataset adapter routes each input.
        const adapter = await loadDatasetAdapter(dataset, { om: loadOmGridAdapter });
        const check = () => this.check(req.jobId);
        // One member's (or the only) field: read, check the grid and combine, at the requested level (full resolution when `fullFirst`).
        const readFull = async (
            member: number | undefined,
            options: { initMs?: number; product?: EnsembleProduct; level?: number } = {},
        ): Promise<CombinedField> => {
            const initMs = options.initMs ?? req.initMs;
            const sourceProduct = options.product ?? (member === undefined ? req.product : 'member');
            // Only a read at the job's own level of the job's own frame shares its decode with the sibling levels.
            const own = shareKey !== null && !fullFirst && options.initMs === undefined && options.product === undefined && options.level === undefined;
            const read = await adapter.readInputs({
                // Members come from the member object; the requested product names only what is derived from them.
                dataset, model: req.model, product: sourceProduct, member, def, selectors, initMs, minutes: req.minutes, step,
                level: options.level ?? (fullFirst ? 0 : req.level), reducer,
            }, { fetcher: this.fetcher, check, onLoading, signal, priority: req.priority ?? 0, ...(own ? { decodeLevel: this.decodeShared(shareKey, req.level) } : {}) });
            check();
            const { grid, levels } = read;
            // Tiles are planned from the declared grid, so a file on another one is an error, never a silent re-plan.
            // A moving grid (a storm-following nest) is planned from its shape alone: only the corner may differ, and
            // the file's own grid, not the declared one, is what the frame and its tiles carry from here on.
            const mismatch = gridMismatch(dataset.grid, grid, { shapeOnly: !!dataset.movingGrid });
            if (mismatch) {
                throw new ModelGridMismatch(`${dataset.label} grid in config is ${describeGrid(dataset.grid)}${dataset.movingGrid ? ' (shape only; the corner follows the storm)' : ''} but the file is ${describeGrid(grid)} (differs in ${mismatch.join(', ')})`);
            }
            const proj = this.projection(grid);
            // `sum-window` fields add their located components (one per input) rather than arity-check.
            onLoading?.(`Calculating ${def.label}`);
            const combined: { data: Uint16Array; channels: 1 | 2 } = combineInputs(recipe, levels, proj, def.recipeParams, grid.componentsRelativeToGrid);
            return { combined, grid, proj, reads: read.reads, fetched: read.fetched };
        };
        // The levels of one frame share a single full-resolution read and combine; only the decimation is per level.
        const readShared = async (): Promise<{ field: CombinedField; reused: boolean }> => {
            const key = `${req.model}|${req.product}|${req.fieldId}|${req.initMs}|${req.minutes}|${req.storm ?? ''}`;
            for (;;) {
                let entry = this.fullFrames.get(key);
                const reused = entry !== undefined;
                if (entry) this.fullFrames.delete(key);
                else {
                    const created: Promise<CombinedField> = readFull(undefined);
                    entry = created;
                    created.catch(() => { if (this.fullFrames.get(key) === created) this.fullFrames.delete(key); });
                }
                this.fullFrames.set(key, entry);
                while (this.fullFrames.size > FULL_FRAME_ENTRIES) this.fullFrames.delete(this.fullFrames.keys().next().value!);
                try { return { field: await entry, reused }; } catch (error) {
                    // Another level's job was cancelled while producing it; this one, if still wanted, produces it itself.
                    if (!(error instanceof ModelCancelled)) throw error;
                    check();
                }
            }
        };
        const readCombined = async (
            member: number | undefined,
            options: { initMs?: number; product?: EnsembleProduct; level?: number } = {},
        ): Promise<CombinedField> => {
            const useShared = combinesBeforeDecimation(recipe) && member === undefined
                && options.initMs === undefined && options.product === undefined && options.level === undefined;
            const { field, reused } = useShared ? await readShared() : { field: await readFull(member, options), reused: false };
            check();
            let { combined } = field;
            if (fullFirst) {
                combined = { data: decimateMean(combined.data, field.grid.nx, field.grid.ny, combined.channels, factor).data, channels: combined.channels };
            }
            onLoading?.('Preparing map tiles');
            // A grid another level already read was not downloaded again by this job.
            return { ...field, combined, fetched: reused ? 0 : field.fetched };
        };

        let combined: { data: Uint16Array; channels: 1 | 2 } | null = null;
        let grid: ModelGrid | null = null;
        let proj: GridProjection | null = null;
        let reads: ModelFieldRead[] = [];
        let fetched = 0;
        let ensemble: ModelFieldFrame['ensemble'];
        let normalization: ModelFieldFrame['normalization'];
        if (req.product === 'nsprd') {
            if (recipe !== 'single' || def.kind !== 'scalar') throw new ModelMissing(`${def.label} has no normalized spread product`);
            const referenceCount = NORMALIZATION_REFERENCE_RUNS;
            const current = await readCombined(undefined, { product: 'sprd', level: 0 });
            const size = current.combined.data.length;
            const sum = new Float32Array(size);
            const count = new Uint16Array(size);
            let runsUsed = 0;
            const dayMs = 24 * 60 * 60_000;
            const references = Array.from({ length: referenceCount }, (_, i) => req.initMs - (i + 1) * dayMs);
            // Small batches bound memory and request fan-out while keeping historical reads concurrent.
            for (let at = 0; at < references.length; at += 4) {
                check();
                const results = await Promise.all(references.slice(at, at + 4).map(async (initMs) => {
                    try { return await readCombined(undefined, { initMs, product: 'sprd', level: 0 }); } catch (error) {
                        if (error instanceof ModelMissing || (error instanceof ModelHttpError && (error.status === 403 || error.status === 404))) return null;
                        throw error;
                    }
                }));
                for (const result of results) {
                    if (!result) continue;
                    if (result.combined.data.length !== size) throw new ModelGridMismatch('Historical spread grid differs from the selected run');
                    runsUsed++;
                    for (let i = 0; i < size; i++) {
                        const value = HALF_TO_FLOAT[result.combined.data[i]];
                        if (!Number.isFinite(value) || value < 0) continue;
                        sum[i] += value;
                        count[i]++;
                    }
                    reads = reads.concat(result.reads);
                    fetched += result.fetched;
                }
            }
            if (runsUsed < referenceCount) {
                throw new ModelMissing(`Normalized spread needs ${referenceCount} historical runs; only ${runsUsed} were available`);
            }
            const normalized = new Uint16Array(size);
            for (let i = 0; i < size; i++) {
                const currentSpread = HALF_TO_FLOAT[current.combined.data[i]];
                const climatology = count[i] ? sum[i] / count[i] : NaN;
                normalized[i] = !Number.isFinite(currentSpread) || !Number.isFinite(climatology) || climatology <= 0
                    ? HALF_NAN
                    : toHalf(currentSpread / climatology);
            }
            ({ grid, proj } = current);
            let data: Uint16Array<ArrayBufferLike> = normalized;
            if (req.level > 0) data = decimateMean(normalized, grid.nx, grid.ny, 1, factor).data;
            combined = { data, channels: 1 };
            reads = current.reads.concat(reads);
            fetched += current.fetched;
            normalization = { method: 'trailing-30-run-mean', runsUsed, runsExpected: referenceCount };
        }

        const stat = computedStatOf(dataset, req.product);
        const product = dataset.products.find((p) => p.id === req.product);
        // A statistic of recipe inputs is generally not the statistic of the resulting field.
        // Only a single scalar component can use a published statistic interchangeably with reduction.
        const canReadPublished = (!stat || recipe === 'single' || (dataset.ensemble?.stats === 'files' && req.product === 'mean'))
            && (!stat || !!product?.object)
            && (!product?.cycles || product.cycles.includes(new Date(req.initMs).getUTCHours()))
            && (!product?.fields || product.fields.includes(def.id));
        let published: Awaited<ReturnType<typeof readCombined>> | null = null;
        if (!combined && canReadPublished && req.product !== 'member') {
            try {
                published = await readCombined(undefined);
            } catch (error) {
                // Only absence permits member fallback. Network, decode and grid errors remain visible.
                if (!stat || !(error instanceof ModelMissing || (error instanceof ModelHttpError && (error.status === 404 || error.status === 403)))) throw error;
            }
        }
        if (combined) {
            // Normalized spread was assembled from the current and historical published spread fields.
        } else if (published) {
            ({ combined, grid, proj, reads, fetched } = published);
        } else if (stat && dataset.ensemble) {
            if (def.kind === 'vector' || def.kind === 'categorical') throw new Error(`${def.label} cannot be reduced over members`);
            if (stat === 'exceed' && !req.threshold) throw new Error('An exceedance product needs a threshold');
            const members = memberIds(dataset.ensemble);
            const batch = Math.max(1, dataset.ensemble.batch ?? DEFAULT_MEMBER_BATCH);
            let reducer2: EnsembleReducer | null = null;
            let first: Awaited<ReturnType<typeof readCombined>> | null = null;
            let used = 0;
            let done = 0;
            for (let at = 0; at < members.length; at += batch) {
                check();
                const group = await Promise.all(members.slice(at, at + batch).map(async (m) => {
                    try { return await readCombined(m); } catch (error) {
                        // An unpublished member is skipped and counted; anything else fails the job.
                        if (error instanceof ModelMissing || (error instanceof ModelHttpError && (error.status === 404 || error.status === 403))) return null;
                        throw error;
                    }
                }));
                for (const got of group) {
                    done++;
                    if (!got) continue;
                    first ??= got;
                    reducer2 ??= new EnsembleReducer(got.combined.data.length, stat, req.threshold);
                    reducer2.add(got.combined.data);
                    reads = reads.concat(got.reads);
                    fetched += got.fetched;
                    used++;
                }
                this.opts.post({ type: 'progress', jobId: req.jobId, done, total: members.length });
            }
            if (!first || !reducer2) throw new ModelMissing(`No ${dataset.label} member is published for this step`);
            ({ grid, proj } = first);
            combined = { data: reducer2.result(), channels: 1 };
            ensemble = { product: req.product, membersUsed: used, membersExpected: members.length, threshold: req.threshold };
        } else {
            const got = await readCombined(req.product === 'member' ? req.member : undefined);
            ({ combined, grid, proj, reads, fetched } = got);
            if (req.product === 'member') ensemble = { product: 'member', member: req.member, membersUsed: 1, membersExpected: 1 };
        }
        if (!combined || !grid || !proj) throw new Error('Model frame was not produced');
        return { combined, grid, proj, reads, fetched, ensemble, normalization, def, selectors, dataset, compare: undefined as ComparisonFrameInfo | undefined };
    }

    /**
     * The frame's level from memory, then (L1/L2) from disk, else produced and kept. A computed statistic that is
     * missing members is not kept: they may still be published.
     */
    private async levelField(req: ModelDecodeRequest, signal: AbortSignal, shareKey: string | null) {
        const key = `${shareKeyOf(req)}|${req.level}`;
        let held = this.levels.get(key);
        if (held) {
            this.levels.delete(key);
            this.levels.set(key, held);
        } else if (req.level >= LEVEL_DISK_MIN) {
            const bytes = await this.opts.cache.get(LEVEL_KEY_PREFIX + key);
            held = bytes ? levelFromBytes(bytes) ?? undefined : undefined;
            if (held) this.keepLevel(key, held);
        }
        if (held) {
            const def = getModelField(req.fieldId)!;
            const dataset = getDataset(req.model);
            return {
                ...held, proj: this.projection(held.grid), fetched: 0, def, selectors: inputsFor(def, req.model), dataset,
                compare: undefined as ComparisonFrameInfo | undefined,
            };
        }
        const produced = await this.produceField(req, signal, shareKey);
        const { combined, grid, reads, ensemble, normalization } = produced;
        if (!ensemble || ensemble.membersUsed >= ensemble.membersExpected) {
            const level: FinishedLevel = { combined, grid, reads, ensemble, normalization };
            this.keepLevel(key, level);
            if (req.level >= LEVEL_DISK_MIN) this.opts.cache.put(LEVEL_KEY_PREFIX + key, levelToBytes(level), undefined, req.priority ?? 0);
        }
        return produced;
    }

    private keepLevel(key: string, level: FinishedLevel): void {
        const old = this.levels.get(key);
        if (old) this.levelBytes -= old.combined.data.byteLength;
        this.levels.delete(key);
        this.levels.set(key, level);
        this.levelBytes += level.combined.data.byteLength;
        this.trimLevels();
    }

    private trimLevels(): void {
        const budget = this.opts.levelCacheBytes ?? DEFAULT_LEVEL_CACHE_BYTES;
        for (const [key, level] of this.levels) {
            if (this.levelBytes <= budget) break;
            this.levels.delete(key);
            this.levelBytes -= level.combined.data.byteLength;
        }
    }

    private async decode(req: ModelDecodeRequest, shareKey: string | null): Promise<void> {
        const t0 = Date.now();
        const controller = new AbortController();
        this.aborts.set(req.jobId, controller);
        try {
            this.check(req.jobId);
            // HAFS object paths carry a storm id; this module state is the worker's own, so the job sets it.
            if (req.storm) setHafsStorm(req.storm);
            const produced = req.compare
                ? await runComparison(req, (operand) => this.produceField(operand, controller.signal), () => this.check(req.jobId))
                : await this.levelField(req, controller.signal, shareKey);
            const { combined, grid, proj, reads, fetched, ensemble, normalization, def, selectors, dataset } = produced;
            const layout = levelLayout(req.level, grid.nx, grid.ny, dataset.factors);
            if (req.contour) {
                // The whole level is here already: contour it, rather than cut it into tiles the page would stitch back together.
                if (combined.channels !== 1) throw new Error(`${def.label} is not a scalar field and has no contours`);
                this.check(req.jobId);
                const set = buildLevelContours(combined.data, layout.nx, layout.ny, layout.factor, def.display?.offset ?? 0, req.contourInterval ?? def.contourInterval, proj);
                this.opts.post({ type: 'contours', jobId: req.jobId, ...set });
            }
            if (req.task) {
                this.check(req.jobId);
                const { result, transfer } = runLevelTask(req.task, combined, proj);
                this.opts.post({ type: 'task', jobId: req.jobId, result }, transfer);
            }
            for (const { tx, ty } of req.contour || req.task ? [] : req.tiles) {
                if (tx < 0 || ty < 0 || tx >= layout.tilesX || ty >= layout.tilesY) continue;
                const wrapX = grid.projection === 'latlon' && !grid.rotation && Math.abs(grid.nx * grid.dlon - 360) < 1e-6 && grid.nx % layout.factor === 0;
                const tile = cutTile(combined.data, layout, tx, ty, combined.channels, wrapX);
                this.opts.post({
                    type: 'tile', jobId: req.jobId, key: { level: req.level, tx, ty }, grid,
                    width: tile.width, height: tile.height, channels: combined.channels, data: tile.data.buffer as ArrayBuffer,
                }, [tile.data.buffer as ArrayBuffer]);
            }
            const frame: ModelFieldFrame = {
                model: req.model, product: req.product, fieldId: req.fieldId,
                initMs: req.initMs, validMs: req.initMs + req.minutes * 60_000,
                grid: dataset.movingGrid ? grid : dataset.grid, projectionKey: proj.key,
                vertical: verticalOf(selectors[0].level),
                units: def.units, display: def.display, missing: 'nan', ensemble,
                provenance: { source: dataset.source.kind, reads, derivedFrom: dataset.about.derivedFrom },
                normalization,
                ...(produced.compare ? { compare: produced.compare } : {}),
            };
            this.opts.post({ type: 'done', jobId: req.jobId, bytesFetched: fetched, messages: reads.length, ms: Date.now() - t0, frame });
        } catch (error) {
            if (error instanceof ModelCancelled) return;
            if (error instanceof ModelGridMismatch) {
                this.opts.post({ type: 'error', jobId: req.jobId, message: error.message, retryable: false, missing: false });
                return;
            }
            if (error instanceof ModelMissing) {
                this.opts.post({ type: 'error', jobId: req.jobId, message: error.message, retryable: false, missing: true });
                return;
            }
            const status = error instanceof ModelHttpError ? error.status : 0;
            const missing = status === 404 || status === 403;
            this.opts.post({
                type: 'error', jobId: req.jobId, message: (error as Error)?.message ?? String(error),
                retryable: !missing && (status === 0 || status >= 500 || status === 429), missing,
            });
        } finally {
            this.cancelled.delete(req.jobId);
            this.aborts.delete(req.jobId);
        }
    }
}
