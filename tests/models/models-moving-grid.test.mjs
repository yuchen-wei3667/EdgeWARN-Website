import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelTilePipeline } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { movingGridKey, planModelTiles } from '../../src/components/Map/layers/models/frameGrid.ts';
import { setHafsStorm, gridMismatch, MODEL_CONFIGS, COMPARE_MODEL_IDS, getDataset, modelFileUrl, projectionFor, refuseMovingGrid, validateConfigs } from '@edgewarn/web-utils/models';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { modelFrameId } from '../../src/utils/models/protocol.ts';
import { PointAnalysisService } from '../../src/components/ModelViewer/pointAnalysis.ts';
import { buildLatLonGrib } from '../fixtures/models/lcc-grib-builder.mjs';

/** A storm nest as the files state it: 0.02 degrees stored as 19999 micro-degrees, south to north. */
const NEST = { projection: 'latlon', nx: 1001, ny: 801, lat1: 14.01, lon1: 241.447, dlat: 0.019999, dlon: 0.019999, scanMode: 0x40, radiusM: 6371229 };
const INIT = Date.UTC(2026, 9, 29, 18);

test('a moving grid is checked on its shape: the corner may differ, the size, scan order and spacing may not', () => {
    const declared = getDataset('hafs-b').grid;
    // 0.019999 in the files against 0.02 in the config is within the tolerance, and so is any corner.
    assert.equal(gridMismatch(declared, NEST, { shapeOnly: true }), null);
    assert.equal(gridMismatch(declared, { ...NEST, lat1: 30.457, lon1: 233.439 }, { shapeOnly: true }), null);
    assert.deepEqual(gridMismatch(declared, { ...NEST, nx: 1000 }, { shapeOnly: true }), ['nx']);
    assert.deepEqual(gridMismatch(declared, { ...NEST, ny: 800, scanMode: 0x00 }, { shapeOnly: true }), ['ny', 'scanMode']);
    assert.deepEqual(gridMismatch(declared, { ...NEST, dlat: 0.025 }, { shapeOnly: true }), ['dlat']);
    assert.deepEqual(gridMismatch(declared, { ...NEST, projection: 'lambert' }, { shapeOnly: true }), ['projection']);
});

test('a fixed grid still compares its corner', () => {
    const hrrr = getDataset('hrrr').grid;
    assert.equal(gridMismatch(hrrr, hrrr), null);
    assert.deepEqual(gridMismatch(hrrr, { ...hrrr, lat1: hrrr.lat1 + 1, lon1: hrrr.lon1 - 1 }), ['lat1', 'lon1']);
    // The same shifted corner passes when only the shape is asked for: the one option a moving grid sets.
    assert.equal(gridMismatch(hrrr, { ...hrrr, lat1: hrrr.lat1 + 1, lon1: hrrr.lon1 - 1 }, { shapeOnly: true }), null);
    assert.deepEqual(gridMismatch(NEST, { ...NEST, lat1: 15 }), ['lat1']);
});

test('only HAFS declares a moving grid, and the compiled dataset of every other model is unchanged by it', () => {
    const moving = MODEL_CONFIGS.filter((c) => c.movingGrid).map((c) => c.id);
    assert.deepEqual(moving, ['hafs-a', 'hafs-b']);
    for (const id of moving) assert.equal(getDataset(id).movingGrid, true);
    for (const config of MODEL_CONFIGS) if (!config.movingGrid) assert.equal('movingGrid' in getDataset(config.id), false, config.id);
});

test('a moving grid must be a regional lat/lon grid', () => {
    const base = MODEL_CONFIGS.find((c) => c.id === 'hafs-a');
    const problems = (config) => validateConfigs([config]).filter((p) => /movingGrid/.test(p));
    assert.deepEqual(problems(base), []);
    assert.equal(problems({ ...base, grid: { ...getDataset('hrrr').grid } }).length, 1);
    assert.equal(problems({ ...base, grid: { ...base.grid, nx: 18001 } }).length, 1);
});

test('the tiles planned for a moving grid are all of the level, wherever the camera is', () => {
    const dataset = getDataset('hafs-a');
    const proj = projectionFor(dataset.grid);
    const far = { west: -100, south: 30, east: -90, north: 35 };
    const moving = planModelTiles(true, proj, far, 0, dataset.factors, 0);
    // 1001 x 801 cells at one cell a texel and 256-texel tiles: 4 x 4.
    assert.equal(moving.length, 16);
    assert.equal(new Set(moving.map((t) => `${t.tx},${t.ty}`)).size, 16);
    // Another camera plans the same tiles; a fixed plan follows the camera instead.
    assert.deepEqual(planModelTiles(true, proj, { west: 10, south: -20, east: 12, north: -18 }, 0, dataset.factors, 0), moving);
    const hrrr = getDataset('hrrr');
    const conus = planModelTiles(false, projectionFor(hrrr.grid), { west: -100, south: 33, east: -94, north: 38 }, 2, hrrr.factors, 0);
    assert.ok(conus.length > 0 && conus.length < 6, `${conus.length} tiles`);
    assert.equal(planModelTiles(true, proj, far, 2, dataset.factors, 0).length, 1);
});

test('two corners of one nest key and project differently', () => {
    const a = NEST, b = { ...NEST, lat1: 16.647, lon1: 243.388 };
    assert.notEqual(movingGridKey(a), movingGridKey(b));
    assert.equal(movingGridKey(a), movingGridKey({ ...a }));
    const pa = projectionFor(a), pb = projectionFor(b);
    assert.notEqual(pa.key, pb.key);
    // The same point is a different cell in each, and each projection reads its own corner back.
    const [ia, ja] = pa.forward(20, -118.553);
    const [ib, jb] = pb.forward(20, -118.553);
    assert.ok(Math.hypot(ia - ib, ja - jb) > 100);
    assert.deepEqual(pa.inverse(0, 0).map((v) => +v.toFixed(3)), [14.01, -118.553]);
    assert.deepEqual(pb.inverse(0, 0).map((v) => +v.toFixed(3)), [16.647, -116.612]);
});

/** A bucket serving one tiny message per forecast hour, each on its own corner, under HAFS's storm path. */
function stormBucket(corners) {
    const dataset = getDataset('hafs-a');
    const files = new Map();
    for (const [hour, corner] of Object.entries(corners)) {
        const url = modelFileUrl(dataset, INIT, dataset.fileOf('sfc', 'mean'), Number(hour));
        files.set(url, buildLatLonGrib(new Array(12).fill(300), 4, 3, { grid: { ...corner, dlat: 0.019999, dlon: 0.019999 }, scanMode: 0x40, shape: 1, radius: 6371229 }));
    }
    return async (url, init = {}) => {
        const idx = url.endsWith('.idx');
        const bytes = files.get(idx ? url.slice(0, -4) : url);
        if (!bytes) return new Response('missing', { status: 404 });
        if (idx) {
            const hour = /\.f(\d{3})\.grb2$/.exec(url.slice(0, -4))[1];
            return new Response(`1:0:d=2026102918:TMP:2 m above ground:${Number(hour) ? `${Number(hour)} hour fcst` : 'anl'}:\n`);
        }
        const [, start, end] = /^bytes=(\d+)-(\d*)$/.exec(init.headers.Range);
        return new Response(bytes.slice(Number(start), end ? Number(end) + 1 : undefined), { status: 206 });
    };
}

const newRunner = (fetch, post) => new ModelJobRunner({ post, fetch, cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null }) });

/** A pipeline whose worker is a real job runner, so what a tile and a frame carry is what the decoder produced. */
function pipelineOver(fetch) {
    const runner = newRunner(fetch, (m) => worker.onmessage?.({ data: m }));
    const worker = { onmessage: null, onerror: null, postMessage(m) { void runner.handle(m); }, terminate() {} };
    return new ModelTilePipeline({ createWorker: () => worker, workerCount: 1, jobsPerWorker: 2, gpuTileBytes: 64e6, schedule: (cb) => cb(),
        config: { idxEntries: 4, memoryCacheBytes: 1e6, messageCacheBytes: 0, messageCacheMaxAgeMs: 0, fetchConcurrency: 2 } });
}

/** Runs `body` with the HAFS-A shape shrunk to the 4 x 3 messages the tests build (and restored after). */
async function withTinyNest(body, shape = { nx: 4, ny: 3 }) {
    const dataset = getDataset('hafs-a');
    const saved = { grid: dataset.grid, factors: dataset.factors };
    dataset.grid = { ...saved.grid, ...shape };
    dataset.factors = [1, 2, 4];
    setHafsStorm('22e');
    try { await body(); } finally { Object.assign(dataset, saved); setHafsStorm(null); }
}

const frameAt = (minutes) => ({ model: 'hafs-a', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: INIT, minutes, storm: '22e' });

test('frames decoded on shifted corners are accepted, each carries its own grid, and none shares a cache entry', async () => {
    await withTinyNest(async () => {
        const f0 = { lat1: 14.01, lon1: 241.447 }, f24 = { lat1: 16.647, lon1: 243.388 };
        const pipeline = pipelineOver(stormBucket({ 0: f0, 24: f24 }));
        const frames = [frameAt(0), frameAt(24 * 60)];
        for (const frame of frames) {
            const errors = [];
            await pipeline.request({ frame, tiles: [{ level: 0, tx: 0, ty: 0 }], priority: 0, needData: true, needFrameInfo: true }, { onError: (_k, message) => errors.push(message) }).settled;
            assert.deepEqual(errors, []);
        }
        const [id0, id24] = frames.map(modelFrameId);
        assert.notEqual(id0, id24);
        const tile0 = pipeline.get(id0, { level: 0, tx: 0, ty: 0 });
        const tile24 = pipeline.get(id24, { level: 0, tx: 0, ty: 0 });
        // The tile's grid is the file's, not the config's placeholder (10 N, 270 E).
        assert.ok(Math.abs(tile0.grid.lat1 - f0.lat1) < 1e-6 && Math.abs(tile0.grid.lon1 - f0.lon1) < 1e-6, JSON.stringify(tile0.grid));
        assert.ok(Math.abs(tile24.grid.lat1 - f24.lat1) < 1e-6 && Math.abs(tile24.grid.lon1 - f24.lon1) < 1e-6, JSON.stringify(tile24.grid));
        const info0 = pipeline.frameInfo(id0), info24 = pipeline.frameInfo(id24);
        assert.deepEqual(info0.grid, tile0.grid);
        assert.deepEqual(info24.grid, tile24.grid);
        assert.equal(info0.projectionKey, projectionFor(tile0.grid).key);
        assert.notEqual(info0.projectionKey, info24.projectionKey);
        // The same place is a different cell in each frame.
        const where = (grid) => projectionFor(grid).forward(14.1, 241.5 - 360);
        assert.notDeepEqual(where(tile0.grid), where(tile24.grid));
        pipeline.dispose();
    });
});

test('a nest of another shape is still an error naming what differs', async () => {
    // The config says 5 x 3 cells; the file has 4 x 3.
    await withTinyNest(async () => {
        const out = [];
        await newRunner(stormBucket({ 0: { lat1: 14.01, lon1: 241.447 } }), (m) => out.push(m)).handle({
            type: 'decode', jobId: 1, model: 'hafs-a', storm: '22e', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: INIT, minutes: 0, level: 0, tiles: [{ tx: 0, ty: 0 }],
        });
        assert.deepEqual(out.map((m) => m.type), ['error']);
        assert.match(out[0].message, /HAFS-A grid in config is 5x3 lat\/lon at 0\.02x0\.02 deg, first point 10, 270, scan 0x40, radius 6371229 \(shape only; the corner follows the storm\) but the file is 4x3 lat\/lon at 0\.019999x0\.019999 deg, first point 14\.01, 241\.447/);
        assert.match(out[0].message, /differs in nx\)$/);
        assert.equal(out[0].retryable, false);
    }, { nx: 5, ny: 3 });
});

test('a moving-grid model cannot be compared, and the pickers leave it out', () => {
    assert.throws(() => refuseMovingGrid('hafs-a', 'Operand A'), /Operand A: HAFS-A follows its storm/);
    assert.doesNotThrow(() => refuseMovingGrid('hrrr', 'Operand A'));
    assert.ok(!COMPARE_MODEL_IDS.includes('hafs-a') && !COMPARE_MODEL_IDS.includes('hafs-b'));
    assert.ok(COMPARE_MODEL_IDS.includes('gfs'));
});

test('a point is sampled from the frame it falls in: found by the frame\'s own grid, outside on another corner\'s', async () => {
    await withTinyNest(async () => {
        const pipeline = pipelineOver(stormBucket({ 0: { lat1: 14.01, lon1: 241.447 }, 24: { lat1: 16.647, lon1: 243.388 } }));
        const service = new PointAnalysisService(pipeline);
        const signal = new AbortController().signal;
        const inFirst = { lat: 14.03, lng: 241.467 - 360 };
        const ready = await service.sample(inFirst, frameAt(0), signal);
        assert.equal(ready.status, 'ready');
        assert.ok(Number.isFinite(ready.raw[0]));
        // The same place is nowhere near the nest of the next day's frame, which sits 2.6 degrees further north.
        const elsewhere = await service.sample(inFirst, frameAt(24 * 60), signal);
        assert.equal(elsewhere.status, 'outside');
        const inSecond = await service.sample({ lat: 16.667, lng: 243.408 - 360 }, frameAt(24 * 60), signal);
        assert.equal(inSecond.status, 'ready');
        pipeline.dispose();
    });
});
