import {
    NEXRAD_CHUNK_AHEAD, NEXRAD_CHUNK_POLL_BACKOFF_MS, NEXRAD_CHUNK_POLL_MS, NEXRAD_CUT_GAP_MS, NEXRAD_CUT_MS_BY_WAVEFORM, NEXRAD_CUT_MS_DEFAULT,
    NEXRAD_EMPTY_POLLS_BEFORE_BACKOFF, NEXRAD_VCP_PROBE_BYTES,
} from '../../config/nexrad.ts';
import { NexradDecoder, readVcpFromPrefix, ChunkSequence, ElevationAssembler, buildElevations, elevationMoments, ownersOf, pickElevation } from '@edgewarn/web-utils/nexrad';
import type { CutKind, Vcp, ElevationSink } from '@edgewarn/web-utils/nexrad';
import { archiveObjectUrl, chunkObjectUrl, listChunks } from '@edgewarn/web-utils/nexrad/feed';
import type { ChunkObject } from '@edgewarn/web-utils/nexrad/feed';
import { readLevel3Vcp, runLevel3Job, runLevel3Product } from './level3/level3Job.ts';
import type { NexradPrefixStore } from './prefixCache.ts';
import { transferListOf } from './protocol.ts';
import type { ElevationSummary, NexradJob, NexradWorkerMessage } from './protocol.ts';
import { deriveVelocity } from './velocityCuts.ts';

interface JobRunnerDeps {
    fetcher?: typeof fetch;
    signal: AbortSignal;
    post: (message: NexradWorkerMessage, transfer?: ArrayBuffer[]) => void;
    archiveUrl?: string;
    chunksUrl?: string;
    level3Url?: string;
    /** Chunks after `afterKey` for a live volume. Default lists the chunk bucket. */
    pollChunks?: (site: string, id: number, afterKey: string) => Promise<ChunkObject[]>;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    /** Where archive prefixes are kept between jobs (Cache Storage in the worker). */
    prefixes?: NexradPrefixStore;
    ahead?: number;
    pollMs?: number;
    backoffMs?: number;
}

const UNREADABLE = /Legacy message 1|Segmented message 31|Expected modern AR2V0006|Invalid message 31|Unsupported moment|Level III has no|Not a Level III|Unsupported Level III|No such scan/;

const sleepDefault = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

/** The volume's elevations, each with its estimated start and length from the cuts' waveforms (the scan schedule). */
export function summarizeElevations(vcp: Vcp): ElevationSummary[] {
    const waveformOf = new Map(vcp.cuts.map((c) => [c.number, c.waveform]));
    let at = 0;
    return buildElevations(vcp).map((p) => {
        const durationMs = p.components.reduce((sum, c, i) => sum + (i ? NEXRAD_CUT_GAP_MS : 0)
            + (NEXRAD_CUT_MS_BY_WAVEFORM[waveformOf.get(c.cut) ?? -1] ?? NEXRAD_CUT_MS_DEFAULT), 0);
        const offsetMs = at;
        at += durationMs + NEXRAD_CUT_GAP_MS;
        return {
            id: p.id, nominalAngle: p.nominalAngle, moments: elevationMoments(p), paired: p.paired, cuts: p.components.map((c) => c.cut),
            offsetMs, durationMs,
        };
    });
}

/** Run one job to completion, cancellation or failure. Never throws: errors become `error` messages. */
export async function runNexradJob(job: NexradJob, deps: JobRunnerDeps): Promise<void> {
    const state = { bytesRead: 0, chunksRead: 0 };
    const local = new AbortController();
    const onOuterAbort = () => local.abort();
    deps.signal.addEventListener('abort', onOuterAbort, { once: true });
    if (deps.signal.aborted) local.abort();
    try {
        const level3 = { fetcher: deps.fetcher, signal: local.signal, post: deps.post, level3Url: deps.level3Url };
        if (job.source.kind === 'level3-product') await runLevel3Product(job, job.source, level3, state);
        else if (job.source.kind === 'level3') await (job.vcpOnly ? readLevel3Vcp(job, level3) : runLevel3Job(job, level3, state));
        else if (job.vcpOnly) await readVcpOnly(job, deps, local.signal, state, job.source);
        else if (job.source.kind === 'archive') await runArchive(job, job.source.key, deps, local, state);
        else await runChunks(job, job.source, deps, local, state);
        if (!deps.signal.aborted) deps.post({ type: 'done', jobId: job.jobId, bytesRead: state.bytesRead, chunksRead: state.chunksRead });
    } catch (error) {
        if (deps.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        deps.post({ type: 'error', jobId: job.jobId, message, unreadable: UNREADABLE.test(message) });
    } finally {
        deps.signal.removeEventListener('abort', onOuterAbort);
        local.abort();
    }
}

async function readVcpOnly(
    job: NexradJob, deps: JobRunnerDeps, signal: AbortSignal, state: { bytesRead: number }, source: Extract<NexradJob['source'], { kind: 'archive' | 'chunks' }>,
) {
    const fetcher = deps.fetcher ?? globalThis.fetch;
    let bytes: Uint8Array;
    if (source.kind === 'archive') {
        const response = await fetcher(archiveObjectUrl(source.key, deps.archiveUrl), { signal, headers: { Range: `bytes=0-${NEXRAD_VCP_PROBE_BYTES - 1}` } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer()).subarray(0, NEXRAD_VCP_PROBE_BYTES);
    } else {
        const first = source.chunks[0];
        if (!first) throw new Error('No chunks yet');
        const response = await fetcher(chunkObjectUrl(first.key, deps.chunksUrl), { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
    }
    state.bytesRead += bytes.length;
    const vcp = readVcpFromPrefix(bytes);
    if (!vcp) throw new Error('No VCP in the first bytes');
    deps.post({ type: 'vcp', jobId: job.jobId, volumeId: job.volumeId, vcp: vcp.number, elevations: summarizeElevations(vcp), selected: null });
}

/** Where an assembler's revisions, incomplete fields and progress go: onto the message channel. */
function assemblerSink(job: NexradJob, deps: JobRunnerDeps, setProgress: (progress: Extract<NexradWorkerMessage, { type: 'progress' }>) => void): ElevationSink {
    return {
        onRevision: (r) => {
            const message: NexradWorkerMessage = {
                type: 'revision', jobId: job.jobId, volumeId: job.volumeId, elevationId: r.elevationId, moment: r.moment,
                component: r.component, revision: r.revision, provisional: r.provisional, field: deriveVelocity(r.field, job.derive),
            };
            deps.post(message, transferListOf(message));
        },
        onIncomplete: (i) => deps.post({ type: 'incomplete', jobId: job.jobId, volumeId: job.volumeId, ...i }),
        onProgress: (p) => setProgress({ type: 'progress', jobId: job.jobId, volumeId: job.volumeId, ...p }),
    };
}

/** Decoder + assembler wired to post messages. `push` feeds bytes; `stop` is true once nothing more is needed. */
function createPipeline(job: NexradJob, deps: JobRunnerDeps) {
    let assembler: ElevationAssembler | null = null;
    let follower: ReturnType<typeof createFollower> | null = null;
    let latest: Extract<NexradWorkerMessage, { type: 'progress' }> | null = null;
    let posted: unknown = null;
    const decoder = new NexradDecoder((radial) => { assembler?.accept(radial); follower?.accept(radial); }, {
        onVcp: (vcp) => {
            if (assembler || follower) return;
            if (job.follow) {
                deps.post({ type: 'vcp', jobId: job.jobId, volumeId: job.volumeId, vcp: vcp.number, elevations: summarizeElevations(vcp), selected: null });
                follower = createFollower(vcp, job, (progress) => { latest = progress; });
                return;
            }
            const plans = buildElevations(vcp);
            if (job.allElevations) {
                const requests = plans
                    .map((plan) => ({ elevationId: plan.id, moments: job.moments.filter((m) => ownersOf(plan, m).length) }))
                    .filter((request) => request.moments.length);
                if (!requests.length) throw new Error(`No elevation carries ${job.moments.join(', ')}`);
                deps.post({ type: 'vcp', jobId: job.jobId, volumeId: job.volumeId, vcp: vcp.number, elevations: summarizeElevations(vcp), selected: null });
                assembler = new ElevationAssembler(vcp, requests, assemblerSink(job, deps, (p) => { latest = p; }));
                return;
            }
            const plan = 'id' in job.elevation ? plans[job.elevation.id] : pickElevation(plans, job.moments[0], job.elevation.angle, job.elevation.occurrence);
            if (!plan && 'angle' in job.elevation && job.elevation.occurrence) throw new Error('No such scan of this tilt in the volume');
            if (!plan) throw new Error(`No elevation carries ${job.moments[0]}`);
            deps.post({ type: 'vcp', jobId: job.jobId, volumeId: job.volumeId, vcp: vcp.number, elevations: summarizeElevations(vcp), selected: plan.id });
            assembler = new ElevationAssembler(vcp, [{ elevationId: plan.id, moments: job.moments }], assemblerSink(job, deps, (p) => { latest = p; }));
        },
    });
    return {
        decoder,
        get finished() { return follower ? false : assembler?.finished ?? false; },
        push(bytes: Uint8Array) {
            decoder.push(bytes);
            // One progress message per network read or chunk, not one per radial.
            if (latest && latest !== posted) {
                deps.post(latest);
                posted = latest;
            }
            if (job.partial && assembler) {
                for (const p of assembler.partials()) {
                    const message: NexradWorkerMessage = {
                        type: 'partial', jobId: job.jobId, volumeId: job.volumeId, elevationId: p.elevationId, moment: p.moment,
                        component: p.component, field: deriveVelocity(p.field, job.derive),
                    };
                    deps.post(message, transferListOf(message));
                }
            }
        },
        end() { assembler?.finish(); },
        get hasAssembler() { return assembler !== null || follower !== null; },
    };
}

/** Progress of the volume being received: the unified elevation, its cut, and how far the cut has swept. */
function createFollower(vcp: Vcp, job: NexradJob, report: (progress: Extract<NexradWorkerMessage, { type: 'progress' }>) => void) {
    const byCut = new Map<number, { elevationId: number; component: CutKind }>();
    for (const plan of buildElevations(vcp)) for (const c of plan.components) byCut.set(c.cut, { elevationId: plan.id, component: c.kind });
    let cut = -1;
    let travelled = 0;
    let last = 0;
    return {
        accept(radial: { elevationNumber: number; azimuth: number; elevation: number; status: number }) {
            const owner = byCut.get(radial.elevationNumber);
            if (!owner) return;
            if (radial.elevationNumber !== cut) { cut = radial.elevationNumber; travelled = 0; last = radial.azimuth; }
            else {
                let delta = radial.azimuth - last;
                if (delta < -180) delta += 360;
                if (delta > 0) travelled += delta;
                last = radial.azimuth;
            }
            const ended = radial.status === 2 || radial.status === 4;
            report({
                type: 'progress', jobId: job.jobId, volumeId: job.volumeId, elevationId: owner.elevationId, cut,
                component: owner.component, angle: radial.elevation, fraction: ended ? 1 : Math.min(1, travelled / 360),
            });
        },
    };
}

async function runArchive(job: NexradJob, key: string, deps: JobRunnerDeps, local: AbortController, state: { bytesRead: number }) {
    const fetcher = deps.fetcher ?? globalThis.fetch;
    const url = archiveObjectUrl(key, deps.archiveUrl);
    let pipeline = createPipeline(job, deps);
    // Bytes of this file from the start, as downloaded: the cached prefix first, then whatever this job reads.
    const read: Uint8Array[] = [];
    let readBytes = 0;
    let cached = await deps.prefixes?.get(url).catch(() => null) ?? null;
    if (cached?.length && !local.signal.aborted) {
        try {
            pipeline.push(cached);
            read.push(cached);
            readBytes = cached.length;
        } catch {
            // A damaged entry is not worth failing the job for: forget it and read the file again from the start.
            cached = null;
            pipeline = createPipeline(job, deps);
            await deps.prefixes?.forget?.(url);
        }
    }
    let endOfFile = false;
    if (!pipeline.finished && !local.signal.aborted) {
        const headers = readBytes ? { Range: `bytes=${readBytes}-` } : undefined;
        const response = await fetcher(url, { signal: local.signal, ...(headers ? { headers } : {}) });
        // The cached prefix already covered the whole file: nothing left to ask for.
        if (readBytes && response.status === 416) endOfFile = true;
        else {
            if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
            const reader = response.body.getReader();
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done || local.signal.aborted) break;
                    state.bytesRead += value.length;
                    read.push(value);
                    readBytes += value.length;
                    pipeline.push(value);
                    if (pipeline.finished) break;
                }
            } finally {
                // Stop the download: the rest of the file is never used.
                await reader.cancel().catch(() => undefined);
            }
        }
    }
    void endOfFile;
    if (!pipeline.hasAssembler) throw new Error('No VCP in this volume');
    pipeline.end();
    // Keep what was read for the next product or elevation on this volume. Best effort, off the critical path.
    if (deps.prefixes && readBytes > (cached?.length ?? 0) && !local.signal.aborted) {
        const joined = new Uint8Array(readBytes);
        let at = 0;
        for (const part of read) { joined.set(part, at); at += part.length; }
        void deps.prefixes.put(url, joined).catch(() => undefined);
    }
}

async function runChunks(
    job: NexradJob, source: Extract<NexradJob['source'], { kind: 'chunks' }>, deps: JobRunnerDeps, local: AbortController,
    state: { bytesRead: number; chunksRead: number },
) {
    const fetcher = deps.fetcher ?? globalThis.fetch;
    const ahead = deps.ahead ?? NEXRAD_CHUNK_AHEAD;
    const sleep = deps.sleep ?? sleepDefault;
    const pollMs = deps.pollMs ?? NEXRAD_CHUNK_POLL_MS;
    const backoffMs = deps.backoffMs ?? NEXRAD_CHUNK_POLL_BACKOFF_MS;
    const poll = deps.pollChunks ?? ((site, id, after) => listChunks(site, id, { fetcher, signal: local.signal, chunksUrl: deps.chunksUrl }, after));

    const known = new Map<number, ChunkObject>(source.chunks.map((c) => [c.sequence, c]));
    const started = new Map<number, Promise<Uint8Array>>();
    const start = (chunk: ChunkObject) => {
        if (started.has(chunk.sequence)) return;
        const promise = fetcher(chunkObjectUrl(chunk.key, deps.chunksUrl), { signal: local.signal }).then(async (r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return new Uint8Array(await r.arrayBuffer());
        });
        promise.catch(() => undefined); // surfaced when awaited
        started.set(chunk.sequence, promise);
    };

    const pipeline = createPipeline(job, deps);
    const sequence = new ChunkSequence(pipeline.decoder);
    let next = 1;
    let lastKey = source.chunks.length ? source.chunks[source.chunks.length - 1].key : `${job.site}/${source.id}/`;
    let ended = source.chunks.some((c) => c.marker === 'E');
    let emptyPolls = 0;
    let lastPollEmpty = false;

    while (!local.signal.aborted) {
        for (let s = next; s < next + ahead; s++) {
            const c = known.get(s);
            if (c) start(c);
        }
        const chunk = known.get(next);
        if (chunk) {
            const bytes = await started.get(next)!;
            state.bytesRead += bytes.length;
            state.chunksRead++;
            sequence.begin(chunk.key);
            pipeline.push(bytes);
            sequence.end();
            next++;
            if (pipeline.finished) break;
            if (chunk.marker === 'E') break;
            continue;
        }
        if (ended) break;
        // Next chunk not listed yet: poll.
        if (lastPollEmpty) await sleep(emptyPolls >= NEXRAD_EMPTY_POLLS_BEFORE_BACKOFF ? backoffMs : pollMs, local.signal);
        if (local.signal.aborted) break;
        const fresh = await poll(job.site, source.id, lastKey);
        lastPollEmpty = !fresh.length;
        if (lastPollEmpty) emptyPolls++;
        else emptyPolls = 0;
        for (const c of fresh) {
            known.set(c.sequence, c);
            lastKey = c.key;
            if (c.marker === 'E') ended = true;
        }
    }
    if (!pipeline.hasAssembler) throw new Error('No VCP in this volume');
    pipeline.end();
}
