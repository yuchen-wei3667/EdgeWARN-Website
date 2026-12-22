import test from 'node:test';
import assert from 'node:assert/strict';
import { MrmsTilePipeline, MRMS_PRIORITY } from '../src/components/Map/layers/mrms/MrmsTilePipeline.ts';
import { MrmsJobRunner } from '../src/utils/mrms/jobRunner.ts';
import { buildPngGrib, chunkedStream, seededValues } from './fixtures/mrms/grib2-builder.mjs';
import { until } from './fixtures/mrms/fake-caches.mjs';

class FakeWorker {
    posted = [];
    terminated = false;
    onmessage = null;
    onerror = null;
    postMessage(message) { this.posted.push(message); }
    terminate() { this.terminated = true; }
    emit(data) { this.onmessage?.({ data }); }
    of(type) { return this.posted.filter((m) => m.type === type); }
}

const GRID = { ni: 8, nj: 8, lat1: 55, lon1: 230, lat2: 20, lon2: 300, di: 0.01, dj: 0.01, R: 0, E: 0, D: 0, nbits: 16, refTime: '' };
const tileMsg = (jobId, key, bytes = 100) => ({ type: 'tile', jobId, key, grid: GRID, width: 10, height: 10, codeBits: 16, base: 0, data: new ArrayBuffer(bytes) });
const K = (tx, ty, level = 0) => ({ level, tx, ty });
const BASE = { pool: 'max', sentinels: [-999] };

function setup(over = {}) {
    const workers = [];
    const frames = [];
    const timers = [];
    const pipeline = new MrmsTilePipeline({
        createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; },
        workerCount: 1, gpuTileBytes: 1e9, gzCacheBytes: 1, gzCacheMaxAgeMs: 2,
        schedule: (cb) => frames.push(cb),
        setTimeout: (cb, ms) => { timers.push({ cb, ms }); return timers.length; },
        clearTimeout: () => {},
        urlFor: (p, t) => `url/${p}/${t}`,
        ...over,
    });
    const tick = () => { while (frames.length) frames.shift()(); };
    return { pipeline, workers, tick, timers };
}
const decodes = (w) => w.of('decode');

test('coalesces requests for the same file in one frame into a single pass and dedupes tiles', () => {
    const { pipeline, workers, tick } = setup();
    const got = [];
    pipeline.request({ ...BASE, product: 'P', timestamp: 't1', tiles: [K(0, 0), K(1, 0)], priority: 0 }, { onTile: (t) => got.push(['a', t.key]) });
    pipeline.request({ ...BASE, product: 'P', timestamp: 't1', tiles: [K(1, 0), K(2, 0)], priority: 0 }, { onTile: (t) => got.push(['b', t.key]) });
    assert.equal(workers.length, 0, 'nothing starts before the frame tick');
    tick();
    assert.equal(workers.length, 1);
    const [job] = decodes(workers[0]);
    assert.equal(decodes(workers[0]).length, 1);
    assert.equal(job.url, 'url/P/t1');
    assert.deepEqual(job.tiles.map((k) => k.tx).sort(), [0, 1, 2]);
    assert.equal(pipeline.stats.dedupeHits, 1);
    for (const tx of [0, 1, 2]) workers[0].emit(tileMsg(job.jobId, K(tx, 0)));
    assert.equal(got.filter(([w]) => w === 'a').length, 2);
    assert.equal(got.filter(([w]) => w === 'b').length, 2, 'the shared tile reaches both consumers');
    workers[0].emit({ type: 'done', jobId: job.jobId, rowsRead: 1, bytesRead: 1, ms: 1, fromCache: false });
    assert.equal(pipeline.runningJobs, 0);
});

test('different timestamps are separate passes; resident tiles are never decoded again', async () => {
    const { pipeline, workers, tick } = setup({ workerCount: 2 });
    const a = pipeline.request({ ...BASE, product: 'P', timestamp: 't1', tiles: [K(0, 0)], priority: 0 });
    pipeline.request({ ...BASE, product: 'P', timestamp: 't2', tiles: [K(0, 0)], priority: 0 });
    tick();
    assert.equal(workers.length, 2);
    workers[0].emit(tileMsg(decodes(workers[0])[0].jobId, K(0, 0)));
    await a.settled;
    const again = pipeline.request({ ...BASE, product: 'P', timestamp: 't1', tiles: [K(0, 0)], priority: 0 });
    tick();
    await again.settled;
    assert.equal(pipeline.stats.cacheHits, 1);
    assert.equal(decodes(workers[0]).length, 1);
});

test('cancels a running pass only when its last consumer goes away', () => {
    const { pipeline, workers, tick } = setup();
    const a = pipeline.request({ ...BASE, product: 'P', timestamp: 't1', tiles: [K(0, 0), K(1, 0)], priority: 0 });
    const b = pipeline.request({ ...BASE, product: 'P', timestamp: 't1', tiles: [K(1, 0)], priority: 0 });
    tick();
    const { jobId } = decodes(workers[0])[0];
    a.cancel();
    assert.equal(workers[0].of('cancel').length, 0, 'tile (1,0) still has a consumer');
    b.cancel();
    assert.deepEqual(workers[0].of('cancel'), [{ type: 'cancel', jobId }]);
    assert.equal(pipeline.runningJobs, 0);
    workers[0].emit(tileMsg(jobId, K(1, 0)));
    assert.equal(pipeline.residentBytes, 0, 'late results for a cancelled pass are dropped');
    assert.equal(pipeline.stats.tilesDropped, 1);
});

test('a queued pass is dropped silently when nobody wants it', () => {
    const { pipeline, workers, tick } = setup();
    pipeline.request({ ...BASE, product: 'P', timestamp: 'busy', tiles: [K(0, 0)], priority: 0 });
    const queued = pipeline.request({ ...BASE, product: 'P', timestamp: 'later', tiles: [K(0, 0)], priority: 1 });
    tick();
    assert.equal(pipeline.queueDepth, 1);
    queued.cancel();
    assert.equal(pipeline.queueDepth, 0);
    assert.equal(workers[0].of('cancel').length, 0);
    assert.equal(decodes(workers[0]).length, 1);
});

test('runs passes in priority order on a single worker', () => {
    const { pipeline, workers, tick } = setup();
    pipeline.request({ ...BASE, product: 'P', timestamp: 'first', tiles: [K(0, 0)], priority: MRMS_PRIORITY.visible });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'bg', tiles: [K(0, 0)], priority: MRMS_PRIORITY.background });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'ring', tiles: [K(0, 0)], priority: MRMS_PRIORITY.ring });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'prefetch', tiles: [K(0, 0)], priority: MRMS_PRIORITY.prefetch });
    tick();
    const order = [];
    for (let i = 0; i < 4; i++) {
        const job = decodes(workers[0])[i];
        order.push(job.timestamp);
        workers[0].emit({ type: 'done', jobId: job.jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
        workers[0].emit(tileMsg(job.jobId, K(0, 0))); // ignored after done
    }
    assert.deepEqual(order, ['first', 'ring', 'prefetch', 'bg']);
});

test('a more urgent request raises the priority of a queued pass', () => {
    const { pipeline, workers, tick } = setup();
    pipeline.request({ ...BASE, product: 'P', timestamp: 'busy', tiles: [K(0, 0)], priority: 0 });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'x', tiles: [K(0, 0)], priority: MRMS_PRIORITY.prefetch });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'y', tiles: [K(0, 0)], priority: MRMS_PRIORITY.ring });
    tick();
    pipeline.request({ ...BASE, product: 'P', timestamp: 'x', tiles: [K(0, 0)], priority: MRMS_PRIORITY.visible });
    workers[0].emit({ type: 'done', jobId: decodes(workers[0])[0].jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
    assert.equal(decodes(workers[0])[1].timestamp, 'x');
});

test('extend: a later request joins the running pass; refused tiles start a new pass', () => {
    const { pipeline, workers, tick } = setup({ workerCount: 2 });
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 });
    tick();
    const [job] = decodes(workers[0]);
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 5), K(0, 1)], priority: 0 });
    tick();
    const [ext] = workers[0].of('extend');
    assert.equal(ext.jobId, job.jobId);
    assert.deepEqual(ext.tiles, [K(0, 5), K(0, 1)]);
    workers[0].emit({ type: 'extended', jobId: job.jobId, seq: ext.seq, accepted: [K(0, 5)], rejected: [K(0, 1)] });
    tick();
    assert.equal(pipeline.stats.extended, 1);
    assert.equal(pipeline.stats.extendRejected, 1);
    assert.equal(workers.length, 2, 'the refused tile gets its own pass on the second worker');
    const second = decodes(workers[1])[0];
    assert.deepEqual(second.tiles, [K(0, 1)]);
    assert.notEqual(second.jobId, job.jobId);
    assert.equal(workers[0].of('extend').length, 1, 'does not loop back into the pass that refused it');
    workers[0].emit(tileMsg(job.jobId, K(0, 5)));
    assert.ok(pipeline.has('P', 't', K(0, 5)));
});

test('extend replies that arrive after the pass finished requeue the tiles', () => {
    const { pipeline, workers, tick } = setup({ workerCount: 2 });
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 });
    tick();
    const [job] = decodes(workers[0]);
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 2)], priority: 0 });
    tick();
    const [ext] = workers[0].of('extend');
    workers[0].emit(tileMsg(job.jobId, K(0, 0)));
    workers[0].emit({ type: 'done', jobId: job.jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
    workers[0].emit({ type: 'extended', jobId: job.jobId, seq: ext.seq, accepted: [K(0, 2)], rejected: [] });
    tick();
    const jobs = workers.flatMap(decodes);
    assert.equal(jobs.length, 2, 'accepted-but-finished tiles are decoded by a fresh pass');
    assert.deepEqual(jobs[1].tiles, [K(0, 2)]);
});

test('queued requests join a not-yet-started pass instead of making a second one', () => {
    const { pipeline, workers, tick } = setup();
    pipeline.request({ ...BASE, product: 'P', timestamp: 'busy', tiles: [K(0, 0)], priority: 0 });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'w', tiles: [K(0, 0)], priority: 1 });
    tick();
    pipeline.request({ ...BASE, product: 'P', timestamp: 'w', tiles: [K(1, 1)], priority: 1 });
    tick();
    assert.equal(pipeline.queueDepth, 1);
    workers[0].emit({ type: 'done', jobId: decodes(workers[0])[0].jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
    assert.deepEqual(decodes(workers[0])[1].tiles, [K(0, 0), K(1, 1)]);
});

test('budget eviction removes least-recently-used tiles and never a pinned frame', () => {
    for (const [budget, expectEvicted, expectResident] of [[350, ['old:0'], 300], [250, ['old:0', 'old:1'], 200], [50, ['old:0', 'old:1'], 200]]) {
        const { pipeline, workers, tick } = setup({ gpuTileBytes: budget, now: (() => { let t = 0; return () => ++t; })() });
        const evicted = [];
        pipeline.onEvict((t) => evicted.push(`${t.timestamp}:${t.key.tx}`));
        pipeline.setPinned('P', 'cur', true);
        pipeline.request({ ...BASE, product: 'P', timestamp: 'cur', tiles: [K(0, 0), K(1, 0)], priority: 0 });
        pipeline.request({ ...BASE, product: 'P', timestamp: 'old', tiles: [K(0, 0), K(1, 0)], priority: 1 });
        tick();
        for (const ts of ['cur', 'old']) {
            const job = decodes(workers[0]).find((j) => j.timestamp === ts) ?? decodes(workers[0])[1];
            for (const tx of [0, 1]) workers[0].emit(tileMsg(job.jobId, K(tx, 0), 100));
            workers[0].emit({ type: 'done', jobId: job.jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
        }
        assert.deepEqual(evicted, expectEvicted, `budget ${budget}`);
        assert.equal(pipeline.residentBytes, expectResident, `budget ${budget}`);
        assert.ok(pipeline.has('P', 'cur', K(0, 0)) && pipeline.has('P', 'cur', K(1, 0)), 'the pinned frame survives even over budget');
        assert.equal(pipeline.has('P', 'old', K(0, 0)), !expectEvicted.includes('old:0'));
    }
});

test('pinned frames keep their CPU copy; unpinned uploads drop it', () => {
    const { pipeline, workers, tick } = setup();
    pipeline.setPinned('P', 'cur', true);
    const seen = [];
    pipeline.request({ ...BASE, product: 'P', timestamp: 'cur', tiles: [K(0, 0)], priority: 0 }, { onTile: (t) => seen.push(t) });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'other', tiles: [K(0, 0)], priority: 0 }, { onTile: (t) => seen.push(t) });
    tick();
    for (const ts of ['cur', 'other']) {
        const job = decodes(workers[0]).find((j) => j.timestamp === ts);
        if (job) workers[0].emit(tileMsg(job.jobId, K(0, 0)));
        workers[0].emit({ type: 'done', jobId: job?.jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
    }
    const cur = pipeline.get('P', 'cur', K(0, 0));
    assert.ok(cur.data, 'current frame keeps its CPU copy for the tooltip');
    pipeline.markUploaded(cur);
    assert.ok(cur.data);
    pipeline.setPinned('P', 'cur', false);
    assert.equal(cur.data, null, 'unpinning drops the CPU copy but keeps the GPU residency');
    assert.equal(pipeline.has('P', 'cur', K(0, 0)), true);
});

test('invalidate cancels everything and drops results from the old generation', () => {
    const { pipeline, workers, tick } = setup();
    const sub = pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 });
    tick();
    const { jobId } = decodes(workers[0])[0];
    const gen = pipeline.generation;
    pipeline.invalidate();
    assert.equal(pipeline.generation, gen + 1);
    assert.equal(workers[0].of('cancel').length, 1);
    workers[0].emit(tileMsg(jobId, K(0, 0)));
    assert.equal(pipeline.residentBytes, 0);
    return sub.settled;
});

test('retryable errors rerun the pass after a delay, then give up and report', () => {
    const { pipeline, workers, tick, timers } = setup({ maxRetries: 1 });
    const errors = [];
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 }, { onError: (keys, message, retryable) => errors.push({ keys, message, retryable }) });
    tick();
    const first = decodes(workers[0])[0];
    workers[0].emit({ type: 'error', jobId: first.jobId, message: 'HTTP 503', retryable: true });
    assert.equal(errors.length, 0);
    assert.equal(timers.length, 1);
    timers[0].cb();
    const second = decodes(workers[0])[1];
    assert.ok(second && second.jobId === first.jobId, 'the same pass is retried');
    workers[0].emit({ type: 'error', jobId: second.jobId, message: 'HTTP 503', retryable: true });
    assert.deepEqual(errors, [{ keys: [K(0, 0)], message: 'HTTP 503', retryable: true }]);
});

test('non-retryable errors are reported immediately and free the worker', () => {
    const { pipeline, workers, tick } = setup();
    const errors = [];
    const sub = pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0), K(1, 0)], priority: 0 }, { onError: (keys, message) => errors.push({ n: keys.length, message }) });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'next', tiles: [K(0, 0)], priority: 1 });
    tick();
    workers[0].emit({ type: 'error', jobId: decodes(workers[0])[0].jobId, message: 'HTTP 404', retryable: false });
    assert.deepEqual(errors, [{ n: 2, message: 'HTTP 404' }]);
    assert.equal(decodes(workers[0])[1].timestamp, 'next', 'the queued pass starts on the freed worker');
    return sub.settled;
});

test('a crashed worker fails its pass and is replaced', () => {
    const { pipeline, workers, tick } = setup();
    const errors = [];
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 }, { onError: (_k, m, r) => errors.push([m, r]) });
    pipeline.request({ ...BASE, product: 'P', timestamp: 'u', tiles: [K(0, 0)], priority: 1 });
    tick();
    workers[0].onerror({ message: 'boom' });
    assert.deepEqual(errors, [['boom', false]]);
    assert.ok(workers[0].terminated);
    assert.equal(workers.length, 2);
    assert.equal(decodes(workers[1])[0].timestamp, 'u');
});

test('workers receive the cache budget on startup', () => {
    const { pipeline, workers, tick } = setup();
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 });
    tick();
    assert.deepEqual(workers[0].posted[0], { type: 'config', gzCacheBytes: 1, gzCacheMaxAgeMs: 2 });
});

test('dispose terminates workers and ignores later requests', async () => {
    const { pipeline, workers, tick } = setup();
    pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 });
    tick();
    pipeline.dispose();
    assert.ok(workers[0].terminated);
    await pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 }).settled;
});

test('end to end with a real job runner: tiles arrive, the second request re-uses them, extend works', async () => {
    const ni = 300, nj = 1300;
    const file = buildPngGrib({ values: seededValues(ni * nj, 16, 12), ni, nj, R: -1000 });
    const frames = [];
    const runners = [];
    const pipeline = new MrmsTilePipeline({
        workerCount: 1, gpuTileBytes: 1e9, gzCacheBytes: 1, gzCacheMaxAgeMs: 1,
        schedule: (cb) => frames.push(cb),
        urlFor: () => 'file',
        createWorker: () => {
            const worker = { onmessage: null, onerror: null, terminate() {},
                postMessage(message) {
                    runners[0] ??= new MrmsJobRunner({
                        post: (m) => queueMicrotask(() => worker.onmessage({ data: m })),
                        open: async (_u, { signal }) => {
                            const { stream } = chunkedStream(file, 8192);
                            signal.addEventListener('abort', () => stream.cancel().catch(() => {}));
                            return { body: stream, fromCache: false };
                        },
                    });
                    queueMicrotask(() => runners[0].handle(message));
                } };
            return worker;
        },
    });
    // Like requestAnimationFrame: keep ticking until the request settles.
    const settle = async (sub) => {
        let done = false;
        sub.settled.then(() => { done = true; });
        while (!done) { while (frames.length) frames.shift()(); await new Promise((r) => setTimeout(r, 1)); }
    };
    const got = [];
    const a = pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0)], priority: 0 }, { onTile: (t) => got.push(t.key.ty) });
    await settle(a);
    assert.deepEqual(got, [0]);
    const tile = pipeline.get('P', 't', K(0, 0));
    assert.equal(tile.width, 514);
    assert.equal(tile.grid.nj, nj);
    const b = pipeline.request({ ...BASE, product: 'P', timestamp: 't', tiles: [K(0, 0), K(0, 1), K(0, 2)], priority: 0 }, { onTile: (t) => got.push(t.key.ty) });
    await settle(b);
    assert.deepEqual(got.sort(), [0, 1, 2]);
    assert.equal(pipeline.stats.cacheHits, 1);
    await until(() => pipeline.runningJobs === 0);
    pipeline.dispose();
});

test('a frame loaded ahead waits while the frame on screen loads, then takes every worker', () => {
    const { pipeline, workers, tick } = setup({ workerCount: 3 });
    const ask = (timestamp, priority) => pipeline.request({ ...BASE, product: 'P', timestamp, tiles: [K(0, 0)], priority });
    ask('shown', MRMS_PRIORITY.visible);
    ask('next1', MRMS_PRIORITY.prefetch);
    ask('next2', MRMS_PRIORITY.prefetch);
    tick();
    const running = () => workers.flatMap(decodes).map((job) => job.timestamp);
    assert.deepEqual(running(), ['shown']);
    const [job] = decodes(workers[0]);
    workers[0].emit(tileMsg(job.jobId, K(0, 0)));
    workers[0].emit({ type: 'done', jobId: job.jobId, rowsRead: 1, bytesRead: 1, ms: 1, fromCache: false });
    assert.deepEqual(running().sort(), ['next1', 'next2', 'shown']);
    // Prefetches already running do not hold back the frame the cursor moves to.
    ask('moved', MRMS_PRIORITY.visible);
    tick();
    assert.ok(running().includes('moved'));
});
