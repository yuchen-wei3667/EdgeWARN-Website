import test from 'node:test';
import assert from 'node:assert/strict';
import { GoesTilePipeline, GOES_PRIORITY } from '../src/components/Map/layers/goes/GoesTilePipeline.ts';
import { GoesGpuTileStore } from '../src/components/Map/layers/goes/GoesGpuTileStore.ts';

const GRID = { x0: 0, y0: 0, dx: 1, dy: -1, width: 10, height: 10, perspectivePointHeight: 1, semiMajorAxis: 1, semiMinorAxis: 1, lon0: -75, scale: 1, offset: 0, fill: 65535 };

/** A fake worker that records requests; tests answer jobs by hand. */
function setup({ workerCount = 1, jobsPerWorker = 4, gpuTileBytes = 1 << 30 } = {}) {
    const workers = [];
    let flush = null;
    const pipeline = new GoesTilePipeline({
        createWorker: () => {
            const w = { sent: [], transferred: [], onmessage: null, onerror: null, terminated: false, postMessage(m, transfer = []) { this.sent.push(m); this.transferred.push(...transfer); }, terminate() { this.terminated = true; } };
            workers.push(w);
            return w;
        },
        workerCount, jobsPerWorker, gpuTileBytes,
        config: { tileCacheBytes: 1, tileCacheMaxAgeMs: 1, memoryCacheBytes: 1, metaCacheFiles: 8, fetchConcurrency: jobsPerWorker },
        schedule: (cb) => { flush = cb; },
        now: (() => { let t = 0; return () => ++t; })(),
    });
    const tick = () => { const f = flush; flush = null; f?.(); };
    const decodes = () => workers.flatMap((w) => w.sent.filter((m) => m.type === 'decode'));
    const reply = (msg) => workers[0].onmessage({ data: msg });
    const answer = (job, bytes = 8) => {
        for (const tx of job.txs) reply({ type: 'tile', jobId: job.jobId, key: { level: job.level, tx, ty: job.ty }, grid: GRID, width: 2, height: 2, data: new ArrayBuffer(bytes) });
        reply({ type: 'done', jobId: job.jobId, bytesRead: 0, fromCache: false, ms: 1 });
    };
    return { pipeline, workers, tick, decodes, reply, answer };
}

const band = (url = 'https://b/c13.nc') => () => ({ url, size: 1, variable: 'CMI', headBytes: 1, shift: 0, persist: true });
const FRAME = 'GOES_ABI_C13_BrightnessTemp@C|20261011-120118';
const k = (level, tx, ty) => ({ level, tx, ty });

test('tiles of one row of one file share a job; other rows get their own; duplicates are deduped', () => {
    const { pipeline, tick, decodes } = setup();
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0), k(0, 1, 0), k(0, 0, 1)], priority: GOES_PRIORITY.visible });
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 1, 0), k(0, 2, 0)], priority: GOES_PRIORITY.visible });
    tick();
    const jobs = decodes();
    assert.equal(jobs.length, 2);
    assert.deepEqual(jobs.map((j) => [j.ty, j.txs]), [[0, [0, 1, 2]], [1, [0]]]);
    assert.equal(pipeline.stats.dedupeHits, 1);
});

test('the source decides whether the worker keeps decoded tiles on disk (composite components do not)', () => {
    const { pipeline, tick, decodes } = setup();
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0)], priority: GOES_PRIORITY.visible });
    pipeline.request({ frame: `GOES_RGB_TrueColor/${FRAME}`, source: () => ({ ...band()(), persist: false }), tiles: [k(0, 0, 0)], priority: GOES_PRIORITY.visible });
    tick();
    assert.deepEqual(decodes().map((j) => j.persist), [true, false]);
});

test('a fused tile to keep is transferred to the worker, not copied', () => {
    const { pipeline, workers } = setup();
    const data = new ArrayBuffer(64);
    pipeline.keep('F|0/0/0', data, 2, 8);
    const sent = workers[0].sent.find((m) => m.type === 'keep');
    assert.deepEqual({ ...sent, data: sent.data.byteLength }, { type: 'keep', key: 'F|0/0/0', data: 64, width: 2, height: 8 });
    assert.deepEqual(workers[0].transferred, [data]);
});

test('visible work runs before prefetch, and running jobs never exceed the slots', () => {
    const { pipeline, tick, decodes, answer } = setup({ jobsPerWorker: 2 });
    pipeline.request({ frame: `${FRAME}x`, source: band('https://b/next.nc'), tiles: [k(1, 0, 0), k(1, 0, 1), k(1, 0, 2)], priority: GOES_PRIORITY.prefetch });
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0), k(0, 0, 1), k(0, 0, 2)], priority: GOES_PRIORITY.visible });
    tick();
    assert.equal(pipeline.runningJobs, 2);
    assert.deepEqual(decodes().map((j) => j.url), ['https://b/c13.nc', 'https://b/c13.nc']);
    answer(decodes()[0]);
    assert.equal(decodes()[2].url, 'https://b/c13.nc', 'the last visible row goes next');
    answer(decodes()[1]);
    answer(decodes()[2]);
    assert.equal(decodes()[3].url, 'https://b/next.nc');
    assert.ok(pipeline.runningJobs <= 2);
});

test('cancelling the last consumer aborts the running job and drops queued ones', () => {
    const { pipeline, tick, decodes, workers } = setup({ jobsPerWorker: 1 });
    const a = pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0), k(0, 0, 1)], priority: 0 });
    tick();
    assert.equal(decodes().length, 1);
    a.cancel();
    assert.deepEqual(workers[0].sent.filter((m) => m.type === 'cancel').map((m) => m.jobId), [decodes()[0].jobId]);
    assert.equal(pipeline.queueDepth, 0);
    assert.equal(decodes().length, 1, 'the queued row never starts');
});

test('a shared tile keeps its job alive while another request still wants it', () => {
    const { pipeline, tick, workers } = setup();
    const a = pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0)], priority: 0 });
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0)], priority: 0 });
    tick();
    a.cancel();
    assert.equal(workers[0].sent.filter((m) => m.type === 'cancel').length, 0);
});

test('MCMIP levels decode at the source level and come back as band-pyramid tiles', async () => {
    const { pipeline, tick, decodes, answer } = setup();
    const source = (level) => (level >= 2 ? { url: 'https://b/mcmip.nc', size: 1, variable: 'CMI_C02', headBytes: 1, shift: 2 } : band()(level));
    const got = [];
    const sub = pipeline.request({ frame: FRAME, source, tiles: [k(3, 1, 0)], priority: 0 }, { onTile: (t) => got.push(t) });
    tick();
    const [job] = decodes();
    assert.deepEqual([job.url, job.variable, job.level, job.ty, job.txs], ['https://b/mcmip.nc', 'CMI_C02', 1, 0, [1]]);
    answer(job);
    await sub.settled;
    assert.deepEqual(got[0].key, k(3, 1, 0));
    assert.equal(got[0].shift, 2);
    assert.ok(pipeline.has(FRAME, k(3, 1, 0)));
});

test('the budget evicts unpinned tiles first and never a pinned frame', () => {
    const { pipeline, tick, decodes, answer } = setup({ gpuTileBytes: 24 });
    const evicted = [];
    pipeline.onEvict((t) => evicted.push(t.frame));
    pipeline.setPinned(FRAME, true);
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0), k(0, 1, 0)], priority: 0 });
    pipeline.request({ frame: 'other|1', source: band('https://b/o.nc'), tiles: [k(0, 0, 0), k(0, 1, 0)], priority: 0 });
    tick();
    for (const job of decodes()) answer(job, 8);
    assert.ok(pipeline.residentBytes <= 24);
    assert.ok(evicted.every((f) => f === 'other|1'));
    assert.ok(pipeline.has(FRAME, k(0, 0, 0)) && pipeline.has(FRAME, k(0, 1, 0)));
});

test('a sector switch drops the old sector tiles; tiles of different frames never mix', () => {
    const { pipeline, tick, decodes, answer } = setup();
    const m1 = 'GOES_ABI_C13_BrightnessTemp@M1|20261011-120026';
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0)], priority: 0 });
    pipeline.request({ frame: m1, source: band('https://b/m1.nc'), tiles: [k(0, 0, 0)], priority: 0 });
    tick();
    for (const job of decodes()) answer(job);
    assert.equal(decodes().length, 2, 'same key, different frames: two jobs');
    const evicted = [];
    pipeline.onEvict((t) => evicted.push(t.frame));
    pipeline.dropFrames('GOES_ABI_C13_BrightnessTemp@C|');
    assert.deepEqual(evicted, [FRAME]);
    assert.ok(pipeline.has(m1, k(0, 0, 0)));

    const store = new GoesGpuTileStore();
    const tile = (frame) => ({ frame, key: k(0, 0, 0), data: new ArrayBuffer(2) });
    store.uploaded(tile(FRAME), 'texC');
    store.uploaded(tile(m1), 'texM1');
    store.evictFrames('GOES_ABI_C13_BrightnessTemp@C|');
    assert.deepEqual(store.takeDeletes(), ['texC']);
    assert.ok(store.has(m1, k(0, 0, 0)));
});

test('metadata queries are cached per file and variable, and failures can be retried', async () => {
    const { pipeline, workers, reply } = setup();
    const src = { url: 'https://b/c13.nc', size: 1, variable: 'CMI', headBytes: 1 };
    const p1 = pipeline.meta(src), p2 = pipeline.meta(src);
    const metas = () => workers[0].sent.filter((m) => m.type === 'meta');
    assert.equal(metas().length, 1);
    reply({ type: 'meta', reqId: metas()[0].reqId, grid: GRID, error: null });
    assert.equal(await p1, GRID);
    assert.equal(await p2, GRID);
    const bad = pipeline.meta({ ...src, url: 'https://b/missing.nc' });
    reply({ type: 'meta', reqId: metas()[1].reqId, grid: null, error: 'HTTP 404' });
    await assert.rejects(bad, /404/);
    pipeline.meta({ ...src, url: 'https://b/missing.nc' }).catch(() => {});
    assert.equal(metas().length, 3, 'a failed query is not cached');
});

test('retryable errors retry with backoff; a crash fails its jobs', () => {
    const { pipeline, tick, decodes, reply, workers } = setup();
    const errors = [];
    pipeline.request({ frame: FRAME, source: band(), tiles: [k(0, 0, 0)], priority: 0 }, { onError: (keys, message) => errors.push(message) });
    tick();
    reply({ type: 'error', jobId: decodes()[0].jobId, message: 'HTTP 503', retryable: true });
    assert.equal(pipeline.stats.retries, 1);
    assert.equal(errors.length, 0);
    workers[0].onerror({ message: 'boom' });
    assert.ok(workers[0].terminated);
});
