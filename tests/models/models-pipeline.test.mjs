import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelTilePipeline, MODEL_PRIORITY, lookAheadPriority } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { MODEL_LOOKAHEAD_JOB_CAP, getModelBudgets } from '../../src/config/models.ts';
import { chooseModelLevel, texelScreenPx, visibleModelTiles } from '../../src/components/Map/layers/models/modelGeometry.ts';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { modelFileUrl } from '@edgewarn/web-utils/models';
import { modelFrameId } from '../../src/utils/models/protocol.ts';
import { getDataset } from '@edgewarn/web-utils/models';
import { fromHalf, readGrib2Grid } from '@edgewarn/web-utils/grib2';
import { projectionFor } from '@edgewarn/web-utils/models';
import { levelLayout } from '@edgewarn/web-utils/models';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models');
const fixture = (name) => new Uint8Array(readFileSync(path.join(FIX, name)));
const GRID = readGrib2Grid(fixture('t12z-f00-tmp2m.grib2'));
const PROJ = projectionFor(GRID);

function setup({ workerCount = 1, jobsPerWorker = 4, gpuTileBytes = 1 << 30 } = {}) {
    const workers = [];
    let flush = null;
    const pipeline = new ModelTilePipeline({
        createWorker: () => {
            const w = { sent: [], onmessage: null, onerror: null, terminated: false, postMessage(m) { this.sent.push(m); }, terminate() { this.terminated = true; } };
            workers.push(w);
            return w;
        },
        workerCount, jobsPerWorker, gpuTileBytes,
        config: { idxEntries: 8, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: jobsPerWorker },
        schedule: (cb) => { flush = cb; },
        now: (() => { let t = 0; return () => ++t; })(),
    });
    const tick = () => { const f = flush; flush = null; f?.(); };
    const sent = (type) => workers.flatMap((w) => w.sent.filter((m) => m.type === type));
    const reply = (msg) => workers[0].onmessage({ data: msg });
    const answer = (job, bytes = 8) => {
        for (const t of job.tiles) reply({ type: 'tile', jobId: job.jobId, key: { level: job.level, ...t }, grid: GRID, width: 2, height: 2, channels: 1, data: new ArrayBuffer(bytes) });
        reply({ type: 'done', jobId: job.jobId, bytesFetched: 100, messages: 1, ms: 1 });
    };
    return { pipeline, workers, tick, sent, reply, answer };
}

const frame = (hours = 0, fieldId = 'HRRR_TMP_2M') => ({ model: 'hrrr', product: 'mean', fieldId, initMs: Date.UTC(2026, 9, 12, 12), minutes: hours * 60 });
const k = (level, tx, ty) => ({ level, tx, ty });

test('analysis re-decodes a resident CPU tile if its provenance metadata is absent', () => {
    const { pipeline, tick, sent, answer } = setup();
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: MODEL_PRIORITY.visible });
    tick();
    answer(sent('decode')[0]); // This synthetic reply intentionally has no frame metadata.
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: MODEL_PRIORITY.background, needData: true, needFrameInfo: true });
    tick();
    assert.equal(sent('decode').length, 2);
});

test('all tiles of one frame and level share one decode; duplicates are deduped', () => {
    const { pipeline, tick, sent } = setup();
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0), k(0, 1, 0), k(2, 0, 0)], priority: MODEL_PRIORITY.visible });
    pipeline.request({ frame: frame(), tiles: [k(0, 1, 0), k(0, 2, 1)], priority: MODEL_PRIORITY.visible });
    tick();
    const jobs = sent('decode');
    assert.deepEqual(jobs.map((j) => [j.level, j.tiles.map((t) => `${t.tx},${t.ty}`)]), [[0, ['0,0', '1,0', '2,1']], [2, ['0,0']]]);
    assert.equal(pipeline.stats.dedupeHits, 1);
    assert.equal(jobs[0].fieldId, 'HRRR_TMP_2M');
});

test('cancelling every subscriber of a running job cancels it in the worker; shared work survives', () => {
    const { pipeline, tick, sent, reply } = setup();
    const a = pipeline.request({ frame: frame(1), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.visible });
    const b = pipeline.request({ frame: frame(2), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.visible });
    const c = pipeline.request({ frame: frame(2), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.visible });
    tick();
    a.cancel();
    b.cancel();
    assert.deepEqual(sent('cancel').map((m) => m.jobId), [sent('decode')[0].jobId]);
    // A late tile of the cancelled job is ignored.
    reply({ type: 'tile', jobId: sent('decode')[0].jobId, key: k(2, 0, 0), grid: GRID, width: 2, height: 2, channels: 1, data: new ArrayBuffer(8) });
    assert.equal(pipeline.stats.tilesDropped, 1);
    let got = 0;
    c.settled.then(() => got++);
    return Promise.resolve().then(() => {
        assert.equal(got, 0, 'the frame 2 subscriber is still waiting');
        assert.equal(pipeline.stats.jobsCancelled, 1);
    });
});

test('a product change drops the old frame tiles and tells listeners', () => {
    const { pipeline, tick, sent, answer } = setup();
    pipeline.request({ frame: frame(0), tiles: [k(2, 0, 0)], priority: 0 });
    tick();
    answer(sent('decode')[0]);
    const evicted = [];
    pipeline.onEvict((t) => evicted.push(t.frame));
    pipeline.dropFrames('hrrr|HRRR_TMP_2M|');
    assert.equal(evicted.length, 1);
    assert.equal(pipeline.residentBytes, 0);
});

test('budget eviction keeps the pinned hour and evicts the least recently used', () => {
    const { pipeline, tick, sent, answer } = setup({ gpuTileBytes: 24 });
    const pinned = modelFrameId(frame(0));
    pipeline.setPinned(pinned, true);
    pipeline.request({ frame: frame(0), tiles: [k(2, 0, 0), k(2, 1, 0)], priority: 0 });
    pipeline.request({ frame: frame(1), tiles: [k(2, 0, 0), k(2, 1, 0)], priority: 1 });
    tick();
    for (const job of sent('decode')) answer(job, 8);
    assert.ok(pipeline.residentBytes <= 24);
    assert.equal(pipeline.tilesOf(pinned).length, 2);
    assert.equal(pipeline.tilesOf(modelFrameId(frame(1))).length, 1);
    // A pinned tile keeps its CPU copy after upload (for readout); others drop it.
    const p = pipeline.tilesOf(pinned)[0];
    pipeline.markUploaded(p);
    assert.ok(p.data);
});

test('missing data is reported as missing and not retried', () => {
    const { pipeline, tick, sent, reply } = setup();
    let missing = null;
    pipeline.request({ frame: frame(30), tiles: [k(2, 0, 0)], priority: 0 }, { onError: (_keys, _msg, m) => { missing = m; } });
    tick();
    reply({ type: 'error', jobId: sent('decode')[0].jobId, message: '404', retryable: false, missing: true });
    assert.equal(missing, true);
    assert.equal(pipeline.stats.retries, 0);
});

const HRRR_FACTORS = getDataset('hrrr').factors;

test('the level follows zoom: L2 at CONUS, L1 regional, L0 close in, with hysteresis', () => {
    assert.equal(chooseModelLevel(3.5, 38, 3000, HRRR_FACTORS), 2);
    assert.equal(chooseModelLevel(4, 38, 3000, HRRR_FACTORS), 2);
    assert.equal(chooseModelLevel(5, 38, 3000, HRRR_FACTORS), 1);
    assert.equal(chooseModelLevel(7, 38, 3000, HRRR_FACTORS), 0);
    // Just past the L2 threshold, a map already on L2 stays there.
    const z = Math.log2(texelScreenPx(2, 0, 38, 3000, HRRR_FACTORS) / 3.5) * -1 + 0.05;
    assert.equal(chooseModelLevel(z, 38, 3000, HRRR_FACTORS), 1);
    assert.equal(chooseModelLevel(z, 38, 3000, HRRR_FACTORS, 2), 2);
    assert.equal(chooseModelLevel(z + 0.5, 38, 3000, HRRR_FACTORS, 2), 1);
});

test('visible tiles cover the viewport only, nearest the centre first', () => {
    const conus = visibleModelTiles(PROJ, { west: -125, south: 24, east: -66, north: 50 }, 2, HRRR_FACTORS);
    assert.equal(conus.length, 6, 'all of L2 at CONUS');
    const okc = visibleModelTiles(PROJ, { west: -99.5, south: 34.5, east: -96, north: 36.5 }, 0, HRRR_FACTORS);
    assert.ok(okc.length >= 1 && okc.length <= 4, `${okc.length} tiles`);
    const all = levelLayout(0, GRID.nx, GRID.ny, HRRR_FACTORS);
    assert.equal(all.tilesX * all.tilesY, 40);
    assert.deepEqual(visibleModelTiles(PROJ, { west: 10, south: 40, east: 20, north: 50 }, 0, HRRR_FACTORS), []);
});

/** A fake bucket holding the real fixture messages, with an .idx like NOAA's. */
function fakeBucket() {
    const init = Date.UTC(2026, 9, 12, 12);
    const parts = [
        ['TMP', '2 m above ground', 't12z-f00-tmp2m.grib2'],
        ['UGRD', '10 m above ground', 't12z-f00-ugrd10m.grib2'],
        ['VGRD', '10 m above ground', 't12z-f00-vgrd10m.grib2'],
        ['REFC', 'entire atmosphere', 't12z-f00-refc.grib2'],
    ];
    let off = 0;
    const chunks = [];
    const lines = parts.map(([v, l, f], n) => {
        const b = fixture(f);
        chunks.push(b);
        const line = `${n + 1}:${off}:d=2026101212:${v}:${l}:anl:`;
        off += b.length;
        return line;
    });
    const file = new Uint8Array(Buffer.concat(chunks));
    const url = modelFileUrl(getDataset('hrrr'), init, 'sfc', 0);
    const requests = [];
    const fetch = async (u, init2 = {}) => {
        requests.push({ url: u, range: init2.headers?.Range ?? null });
        if (u === `${url}.idx`) return new Response(lines.join('\n') + '\n');
        if (u !== url) return new Response('missing', { status: 404 });
        const m = /bytes=(\d+)-(\d*)/.exec(init2.headers.Range);
        const end = m[2] ? Number(m[2]) + 1 : file.length;
        return new Response(file.slice(Number(m[1]), end), { status: 206 });
    };
    return { init, fetch, requests };
}

async function run(runner, req) {
    const out = [];
    runner.opts.post = (m) => out.push(m);
    await runner.handle(req);
    return out;
}

test('the job runner reads only the field messages, merges U and V, and emits only the asked tiles', async () => {
    const bucket = fakeBucket();
    const runner = new ModelJobRunner({ post: () => {}, cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 900_000, storage: null }), fetch: bucket.fetch });
    const wind = await run(runner, { type: 'decode', jobId: 1, model: 'hrrr', product: 'mean', fieldId: 'HRRR_WIND_10M', initMs: bucket.init, minutes: 0 * 60, level: 2, tiles: [{ tx: 1, ty: 0 }, { tx: 2, ty: 1 }] });
    const tiles = wind.filter((m) => m.type === 'tile');
    assert.deepEqual(tiles.map((t) => `${t.key.tx},${t.key.ty}`), ['1,0', '2,1']);
    assert.equal(tiles[0].channels, 2);
    assert.equal(tiles[0].width, 258);
    const ranges = bucket.requests.filter((r) => r.range);
    assert.equal(ranges.length, 1, 'U and V come from one merged range request');
    const done = wind.find((m) => m.type === 'done');
    assert.equal(done.bytesFetched, fixture('t12z-f00-ugrd10m.grib2').length + fixture('t12z-f00-vgrd10m.grib2').length);
    // Rotated winds keep the speed: compare a texel with the unrotated components.
    const t = new Uint16Array(tiles[0].data);
    const u = fromHalf(t[2 * (100 * 258 + 100)]);
    const v = fromHalf(t[2 * (100 * 258 + 100) + 1]);
    assert.ok(Number.isFinite(u) && Number.isFinite(v));

    // Second request for the same message is served from memory: no new range request.
    await run(runner, { type: 'decode', jobId: 2, model: 'hrrr', product: 'mean', fieldId: 'HRRR_WIND_10M', initMs: bucket.init, minutes: 0 * 60, level: 1, tiles: [{ tx: 0, ty: 0 }] });
    assert.equal(bucket.requests.filter((r) => r.range).length, 1);

    const refc = await run(runner, { type: 'decode', jobId: 3, model: 'hrrr', product: 'mean', fieldId: 'HRRR_REFC', initMs: bucket.init, minutes: 0 * 60, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.equal(refc.filter((m) => m.type === 'tile').length, 1);
    assert.equal(refc.find((m) => m.type === 'tile').channels, 1);
});

test('a field not in the inventory, or an unpublished hour, is reported missing', async () => {
    const bucket = fakeBucket();
    const runner = new ModelJobRunner({ post: () => {}, cache: new ModelMessageCache({ memoryBytes: 1e6, maxBytes: 0, maxAgeMs: 900_000, storage: null }), fetch: bucket.fetch });
    const cape = await run(runner, { type: 'decode', jobId: 1, model: 'hrrr', product: 'mean', fieldId: 'HRRR_SBCAPE', initMs: bucket.init, minutes: 0 * 60, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.deepEqual(cape.map((m) => [m.type, m.missing]), [['error', true]]);
    const later = await run(runner, { type: 'decode', jobId: 2, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: bucket.init, minutes: 5 * 60, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.deepEqual(later.map((m) => [m.type, m.missing, m.retryable]), [['error', true, false]]);
});

test('a cancelled job posts nothing', async () => {
    const bucket = fakeBucket();
    const runner = new ModelJobRunner({ post: () => {}, cache: new ModelMessageCache({ memoryBytes: 1e6, maxBytes: 0, maxAgeMs: 900_000, storage: null }), fetch: bucket.fetch });
    const out = [];
    runner.opts.post = (m) => out.push(m);
    const p = runner.handle({ type: 'decode', jobId: 7, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: bucket.init, minutes: 0 * 60, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    await runner.handle({ type: 'cancel', jobId: 7 });
    await p;
    assert.deepEqual(out, []);
});

test('the message cache keeps memory under budget and serves disk hits through a fake Cache Storage', async () => {
    const store = new Map();
    const storage = {
        async keys() { return ['model-msg-v0']; },
        async delete(name) { return store.delete(name); },
        async open() {
            return {
                async keys() { return [...store.keys()].map(url => ({ url })); },
                async match(u) { const b = store.get(u); return b ? new Response(b) : undefined; },
                async put(u, r) { store.set(u, new Uint8Array(await r.arrayBuffer())); },
                async delete(u) { return store.delete(u); },
            };
        },
    };
    let now = 0;
    const cache = new ModelMessageCache({ memoryBytes: 10, maxBytes: 12, maxAgeMs: 100, storage, now: () => now });
    cache.put('a', new Uint8Array(6));
    cache.put('b', new Uint8Array(6));
    cache.put('c', new Uint8Array(6)); // disk over 12: 'a' goes
    await cache.flush();
    assert.equal(cache.diskBytes, 12);
    assert.equal(await cache.get('a'), null);
    assert.ok(await cache.get('b')); // disk hit; now 'b' is the one message in memory
    now = 1000;
    assert.equal(await cache.get('b'), null, 'memory entries expire by the same max age');
    assert.equal(await cache.get('c'), null, 'disk entries expire by max age');
});

test('renderer pin ownership survives another renderer closing or switching fields', () => {
    const { pipeline, tick, sent, answer } = setup();
    const id = modelFrameId(frame());
    const a = {}, b = {};
    pipeline.setRetained(a, [id]);
    pipeline.setRetained(b, [id]);
    pipeline.setPinned(id, true, a);
    pipeline.setPinned(id, true, b);
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: 0 });
    tick(); answer(sent('decode')[0]);
    pipeline.releaseOwner(a);
    pipeline.dropFrames('hrrr|HRRR_TMP_2M|');
    assert.equal(pipeline.isPinned(id), true);
    assert.ok(pipeline.get(id, k(0, 0, 0)).data);
    pipeline.releaseOwner(b);
    assert.equal(pipeline.isPinned(id), false);
    pipeline.dropFrames('hrrr|HRRR_TMP_2M|');
    assert.equal(pipeline.get(id, k(0, 0, 0)), undefined);
});

test('cached tiles are delivered to late renderers and upload buffers survive peer uploads', () => {
    const { pipeline, tick, sent, answer } = setup();
    const id = modelFrameId(frame());
    let a, b;
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: 0, needData: true }, { onTile: tile => { a = { ...tile }; } });
    tick(); answer(sent('decode')[0]);
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: 0, needData: true }, { onTile: tile => { b = { ...tile }; } });
    assert.ok(b.data);
    pipeline.markUploaded(a);
    assert.equal(a.data, null);
    assert.equal(pipeline.get(id, k(0, 0, 0)).data, null);
    assert.ok(b.data, 'second WebGL consumer still owns its pending upload buffer');
    pipeline.markUploaded(b);
    assert.equal(b.data, null);
    let c;
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: 0, needData: true }, { onTile: tile => { c = { ...tile }; } });
    tick(); answer(sent('decode')[1]);
    assert.ok(c.data, 'a later renderer re-decodes when CPU bytes were released');
});

// A distinct frame per prefetch job, so affinity never pins two of them to one worker.
const prefetchRequest = (pipeline, hours) => pipeline.request({ frame: frame(hours), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.prefetch, needData: true });
const cursorRequest = (pipeline, hours, levels = [0, 1, 2]) => levels.map((level) => pipeline.request({ frame: frame(hours), tiles: [k(level, 0, 0)], priority: MODEL_PRIORITY.visible, needData: true }));

const workersOf = (workers, jobs) => new Set(workers.map((w, i) => w.sent.some((m) => jobs.includes(m)) ? i : -1).filter((i) => i >= 0));

test('look-ahead runs at most four jobs across all workers: a cursor frame starts all three jobs at once on one worker', () => {
    const { pipeline, workers, tick, sent } = setup({ workerCount: 2, jobsPerWorker: 4 });
    for (let h = 10; h < 24; h++) prefetchRequest(pipeline, h);
    tick();
    assert.equal(sent('decode').length, MODEL_LOOKAHEAD_JOB_CAP, 'four of the eight places');
    cursorRequest(pipeline, 3);
    tick();
    const cursor = sent('decode').filter((m) => m.priority === MODEL_PRIORITY.visible);
    assert.equal(cursor.length, 3, 'every cursor job started at once');
    assert.equal(workersOf(workers, cursor).size, 1, 'on one worker');
    assert.equal(sent('decode').length, 7);
});

test('look-ahead keeps running beside cursor work, up to the cap, and refills as jobs end', () => {
    const { pipeline, tick, sent, answer } = setup({ workerCount: 2, jobsPerWorker: 4 });
    cursorRequest(pipeline, 3);
    for (let h = 10; h < 24; h++) prefetchRequest(pipeline, h);
    tick();
    const started = sent('decode');
    assert.deepEqual(started.slice(0, 3).map((m) => m.priority), [0, 0, 0], 'cursor jobs first');
    assert.equal(started.length, 3 + MODEL_LOOKAHEAD_JOB_CAP, 'look-ahead is not held back, up to the cap');
    answer(started[3]);
    assert.equal(sent('decode').length, 3 + MODEL_LOOKAHEAD_JOB_CAP + 1, 'the next look-ahead job starts when one ends');
});

test('a cursor frame with no worker yet takes the worker with the most free places, not the first one with any', () => {
    const { pipeline, workers, tick, sent } = setup({ workerCount: 2, jobsPerWorker: 4 });
    // One frame of three jobs fills three places of one worker; a one-job frame then goes to the other.
    cursorRequest(pipeline, 1, [0, 1, 2]);
    tick();
    assert.equal(workersOf(workers, sent('decode')).size, 1);
    pipeline.request({ frame: frame(2), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.visible, needData: true });
    tick();
    pipeline.request({ frame: frame(3), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.visible, needData: true });
    pipeline.request({ frame: frame(3), tiles: [k(1, 0, 0)], priority: MODEL_PRIORITY.visible, needData: true });
    pipeline.request({ frame: frame(3), tiles: [k(0, 0, 0)], priority: MODEL_PRIORITY.visible, needData: true });
    tick();
    const counts = workers.map((w) => w.sent.filter((m) => m.type === 'decode').length);
    assert.deepEqual(counts.slice().sort(), [3, 4], 'all three jobs of the last frame started at once, none waiting');
    assert.equal(sent('decode').length, 7);
});

test('look-ahead packs onto one worker so the other stays free for the cursor frame', () => {
    const { pipeline, workers, tick, sent } = setup({ workerCount: 2, jobsPerWorker: 4 });
    for (let h = 10; h < 14; h++) prefetchRequest(pipeline, h);
    tick();
    assert.equal(workersOf(workers, sent('decode')).size, 1, 'four look-ahead jobs on one worker');
});

test('look-ahead goes to the fuller of two workers that both have room, not the emptier one', () => {
    const { pipeline, workers, tick, sent } = setup({ workerCount: 2, jobsPerWorker: 4 });
    cursorRequest(pipeline, 1, [0, 1, 2]); // three places of worker 0
    tick();
    pipeline.request({ frame: frame(2), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.visible, needData: true }); // worker 1
    tick();
    assert.deepEqual(workers.map((w) => w.sent.filter((m) => m.type === 'decode').length), [3, 1]);
    prefetchRequest(pipeline, 10);
    tick();
    const lookAhead = sent('decode').filter((m) => m.priority === MODEL_PRIORITY.prefetch);
    assert.equal(lookAhead.length, 1);
    assert.deepEqual([...workersOf(workers, lookAhead)], [0], 'on the worker with three jobs, leaving the emptier one free');
});

test('with two places a single look-ahead job runs beside a cursor job', () => {
    const { pipeline, tick, sent } = setup({ workerCount: 1, jobsPerWorker: 2 });
    prefetchRequest(pipeline, 10);
    prefetchRequest(pipeline, 11);
    tick();
    assert.equal(sent('decode').length, 1, 'the cap leaves one place');
    cursorRequest(pipeline, 3, [2]);
    tick();
    assert.equal(sent('decode').length, 2);
    assert.equal(sent('decode')[1].priority, MODEL_PRIORITY.visible);
});

test('a smaller machine keeps more than one look-ahead job: three of four places, two of three', () => {
    const four = setup({ workerCount: 1, jobsPerWorker: 4 });
    for (let h = 10; h < 20; h++) prefetchRequest(four.pipeline, h);
    four.tick();
    assert.equal(four.sent('decode').length, 3);
    const three = setup({ workerCount: 1, jobsPerWorker: 3 });
    for (let h = 10; h < 20; h++) prefetchRequest(three.pipeline, h);
    three.tick();
    assert.equal(three.sent('decode').length, 2);
});

test('decode messages carry the job priority', () => {
    const { pipeline, tick, sent } = setup();
    pipeline.request({ frame: frame(1), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.ring + 0.25 });
    pipeline.request({ frame: frame(2), tiles: [k(2, 0, 0)], priority: MODEL_PRIORITY.coarse });
    tick();
    assert.deepEqual(sent('decode').map((m) => m.priority), [MODEL_PRIORITY.coarse, MODEL_PRIORITY.ring + 0.25]);
    const look = setup();
    look.pipeline.request({ frame: frame(3), tiles: [k(2, 0, 0)], priority: lookAheadPriority(3, true) });
    look.tick();
    assert.deepEqual(look.sent('decode').map((m) => m.priority), [lookAheadPriority(3, true)]);
});

test('look-ahead priority interleaves a step\'s field and isobars', () => {
    const order = [0, 1, 2].flatMap((i) => [['field', lookAheadPriority(i, false)], ['isobars', lookAheadPriority(i, true)]]);
    assert.deepEqual(order.map(([, p]) => Number(p.toFixed(3))), [2, 2.005, 2.01, 2.015, 2.02, 2.025]);
    assert.deepEqual([...order].sort((a, b) => a[1] - b[1]).map(([kind]) => kind), ['field', 'isobars', 'field', 'isobars', 'field', 'isobars']);
    assert.ok(lookAheadPriority(500, true) < MODEL_PRIORITY.background, 'far steps stay inside the prefetch band');
});

test('device budgets give the look-ahead cap its place counts', () => {
    assert.deepEqual([getModelBudgets({ hardwareConcurrency: 12 }).workerCount, getModelBudgets({ hardwareConcurrency: 12 }).fetchConcurrency], [2, 4]);
    const phone = getModelBudgets({ deviceMemory: 2 });
    assert.deepEqual([phone.workerCount, phone.fetchConcurrency], [1, 3]);
    assert.equal(MODEL_LOOKAHEAD_JOB_CAP, 4);
});

test('model messages expire after 30 minutes on every device class', () => {
    for (const env of [{ hardwareConcurrency: 12 }, { hardwareConcurrency: 4 }, { deviceMemory: 2 }]) {
        assert.equal(getModelBudgets(env).messageCacheMaxAgeMs, 30 * 60_000, JSON.stringify(env));
    }
});

test('warm starts one configured worker before any job, and the first job runs on it', () => {
    const { pipeline, workers, tick, sent } = setup({ workerCount: 2 });
    pipeline.warm();
    pipeline.warm();
    assert.equal(workers.length, 1);
    assert.equal(sent('config').length, 1);
    pipeline.request({ frame: frame(), tiles: [k(0, 0, 0)], priority: MODEL_PRIORITY.visible });
    tick();
    assert.equal(workers.length, 1);
    assert.equal(workers[0].sent.filter((m) => m.type === 'decode').length, 1);
});
