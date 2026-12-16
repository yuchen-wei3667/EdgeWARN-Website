import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { areaSamples, modelFileUrl, getDataset, projectionFor } from '@edgewarn/web-utils/models';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { HALF_TO_FLOAT } from '../../src/utils/models/half.ts';
import { runLevelTask } from '../../src/utils/models/levelTasks.ts';
import { ModelTilePipeline } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models');
const hrrr = getDataset('hrrr');
const INIT = Date.UTC(2026, 9, 12, 12);

/** One HRRR hour whose sfc object holds the 2 m temperature and 10 m wind fixtures; counts the bytes it serves. */
function fakeBucket() {
    const parts = [
        ['TMP', '2 m above ground', 't12z-f00-tmp2m.grib2'],
        ['UGRD', '10 m above ground', 't12z-f00-ugrd10m.grib2'],
        ['VGRD', '10 m above ground', 't12z-f00-vgrd10m.grib2'],
    ];
    let off = 0;
    const chunks = [];
    const lines = parts.map(([v, l, f], n) => {
        const b = new Uint8Array(readFileSync(path.join(FIX, f)));
        chunks.push(b);
        const line = `${n + 1}:${off}:d=2026101212:${v}:${l}:anl:`;
        off += b.length;
        return line;
    });
    const file = new Uint8Array(Buffer.concat(chunks));
    const urls = new Set(['sfc', 'prs'].map((kind) => modelFileUrl(hrrr, INIT, kind, 0)));
    const served = { ranges: 0 };
    const fetch = async (u, init = {}) => {
        if (u.endsWith('.idx') && urls.has(u.slice(0, -4))) return new Response(lines.join('\n') + '\n');
        if (!urls.has(u)) return new Response('missing', { status: 404 });
        served.ranges++;
        const m = /bytes=(\d+)-(\d*)/.exec(init.headers.Range);
        return new Response(file.slice(Number(m[1]), m[2] ? Number(m[2]) + 1 : file.length), { status: 206 });
    };
    return { fetch, served };
}

const newRunner = (fetch) => new ModelJobRunner({ post: () => {}, cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 900_000, storage: null }), fetch });
let nextJob = 1;
async function run(runner, req) {
    const out = [];
    runner.opts.post = (m) => out.push(m);
    await runner.handle({ type: 'decode', jobId: nextJob++, model: 'hrrr', product: 'mean', initMs: INIT, minutes: 0, priority: 0, level: 0, tiles: [], ...req });
    return out;
}
const BOX = { west: -100, south: 35, east: -90, north: 42 };

test('a streamline task traces the 10 m wind over the box and posts lines, no tiles', async () => {
    const out = await run(newRunner(fakeBucket().fetch), { fieldId: 'HRRR_WIND_10M', task: { kind: 'streamlines', bounds: BOX, separationKm: 80 } });
    assert.equal(out.filter((m) => m.type === 'tile').length, 0);
    const task = out.find((m) => m.type === 'task');
    assert.ok(task, JSON.stringify(out.filter((m) => m.type === 'error')));
    assert.equal(task.result.kind, 'streamlines');
    assert.ok(task.result.lines.length > 5);
    for (const line of task.result.lines) {
        assert.equal(line.coordinates.length, line.speeds.length);
        for (const [lon, lat] of line.coordinates) assert.ok(lon >= BOX.west && lon <= BOX.east && lat >= BOX.south && lat <= BOX.north);
    }
    assert.ok(out.some((m) => m.type === 'done'));
});

test('an area task posts the area-weighted cells inside the area, and a second view of the frame reads nothing more', async () => {
    const area = { type: 'Polygon', coordinates: [[[-98, 36], [-92, 36], [-92, 41], [-98, 41], [-98, 36]]] };
    const out = await run(newRunner(fakeBucket().fetch), { fieldId: 'HRRR_TMP_2M', task: { kind: 'area', area } });
    const { samples } = out.find((m) => m.type === 'task').result;
    assert.ok(samples.values.length > 1000);
    assert.equal(samples.values.length, samples.weightsKm2.length);
    // HRRR cells are about 3 km on a side.
    const mean = samples.weightsKm2.reduce((a, b) => a + b, 0) / samples.weightsKm2.length;
    assert.ok(mean > 7 && mean < 11, String(mean));
    // Kept by the worker: the next view of the same frame reads nothing more.
    const bucket = fakeBucket();
    const runner = newRunner(bucket.fetch);
    await run(runner, { fieldId: 'HRRR_TMP_2M', task: { kind: 'area', area } });
    const before = bucket.served.ranges;
    const again = await run(runner, { fieldId: 'HRRR_TMP_2M', task: { kind: 'area', area: { west: -97, south: 37, east: -93, north: 40 } } });
    assert.equal(bucket.served.ranges, before);
    assert.ok(again.find((m) => m.type === 'task').result.samples.values.length < samples.values.length);
});

test('a wind field\'s area samples are its speed', () => {
    const grid = { ...hrrr.grid };
    const proj = projectionFor(grid);
    const n = proj.nx * proj.ny;
    const data = new Uint16Array(n * 2);
    // float16 3.0 and 4.0: a 5 m/s wind everywhere.
    data.fill(0x4200);
    for (let k = 0; k < n; k++) data[2 * k + 1] = 0x4400;
    assert.equal(HALF_TO_FLOAT[0x4200], 3);
    const box = { west: -90, south: 38, east: -89, north: 39 };
    const { result, transfer } = runLevelTask({ kind: 'area', area: box }, { data, channels: 2 }, proj);
    assert.ok(result.samples.values.length > 0);
    assert.ok(result.samples.values.every((v) => v === 5));
    assert.equal(transfer.length, 3);
    const plain = areaSamples(proj, new Float32Array(n).fill(5), box);
    assert.deepEqual([...plain.cells], [...result.samples.cells]);
    assert.throws(() => runLevelTask({ kind: 'streamlines', bounds: box, separationKm: 50 }, { data: new Uint16Array(n), channels: 1 }, proj), /wind/);
    assert.throws(() => runLevelTask({ kind: 'area', area: box }, { data: new Uint16Array(10), channels: 1 }, proj), /full-resolution/);
});

function fakePipeline() {
    const workers = [];
    let flush = null;
    const pipeline = new ModelTilePipeline({
        createWorker: () => { const w = { sent: [], onmessage: null, onerror: null, postMessage(m) { this.sent.push(m); }, terminate() {} }; workers.push(w); return w; },
        workerCount: 1, jobsPerWorker: 4, gpuTileBytes: 1 << 30,
        config: { idxEntries: 8, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: 4 },
        schedule: (cb) => { flush = cb; }, now: (() => { let t = 0; return () => ++t; })(),
    });
    const tick = () => { const f = flush; flush = null; f?.(); };
    const decodes = () => workers.flatMap((w) => w.sent.filter((m) => m.type === 'decode'));
    return { pipeline, workers, tick, decodes };
}
const frame = { model: 'hrrr', product: 'mean', fieldId: 'HRRR_WIND_10M', initMs: INIT, minutes: 60 };
const lines = { kind: 'streamlines', bounds: BOX, separationKm: 80 };

test('task requests with one key share a full-resolution job; another key is a job of its own', async () => {
    const { pipeline, workers, tick, decodes } = fakePipeline();
    const got = [];
    const a = pipeline.request({ frame, tiles: [], priority: 0.5, task: { key: 'view-1', run: lines } }, { onTask: (r) => got.push(r) });
    pipeline.request({ frame, tiles: [], priority: 0.5, task: { key: 'view-1', run: lines } }, { onTask: (r) => got.push(r) });
    pipeline.request({ frame, tiles: [], priority: 0.5, task: { key: 'view-2', run: { ...lines, separationKm: 40 } } });
    tick();
    assert.equal(decodes().length, 2);
    const [job] = decodes();
    assert.equal(job.level, 0);
    assert.deepEqual(job.tiles, []);
    assert.deepEqual(job.task, lines);
    assert.equal(job.contour, undefined);
    const result = { kind: 'streamlines', lines: [{ coordinates: [[-95, 38], [-94, 38.5]], speeds: [4, 5] }] };
    workers[0].onmessage({ data: { type: 'task', jobId: job.jobId, result } });
    workers[0].onmessage({ data: { type: 'done', jobId: job.jobId, bytesFetched: 0, messages: 2, ms: 1 } });
    await a.settled;
    assert.deepEqual(got, [result, result]);
    assert.equal(pipeline.residentBytes, 0);
});

test('cancelling the only request for a task stops its job in the worker', () => {
    const { pipeline, workers, tick, decodes } = fakePipeline();
    const sub = pipeline.request({ frame, tiles: [], priority: 0.5, task: { key: 'view-1', run: lines } });
    tick();
    const [job] = decodes();
    sub.cancel();
    assert.ok(workers[0].sent.some((m) => m.type === 'cancel' && m.jobId === job.jobId));
});
