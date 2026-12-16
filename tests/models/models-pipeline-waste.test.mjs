import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromHalf } from '@edgewarn/web-utils/grib2';
import { HALF_TO_FLOAT } from '../../src/utils/models/half.ts';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { modelFileUrl } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { getModelField } from '@edgewarn/web-utils/models';
import { buildLevelContours } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';
import { allTiles, levelLayout } from '@edgewarn/web-utils/models';
import { modelFrameId } from '../../src/utils/models/protocol.ts';
import { ModelTilePipeline } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { ModelMapLibreLayer } from '../../src/components/Map/maplibre/ModelMapLibreLayer.ts';
import { ISOBAR_LEVEL } from '../../src/config/models.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models');
const fixture = (name) => new Uint8Array(readFileSync(path.join(FIX, name)));
const hrrr = getDataset('hrrr');
const INIT = Date.UTC(2026, 9, 12, 12);

/** One HRRR hour whose sfc and prs objects hold the fixture messages, with a fetch that serves them. */
function fakeBucket() {
    const parts = [
        ['TMP', '2 m above ground', 't12z-f00-tmp2m.grib2'],
        ['UGRD', '10 m above ground', 't12z-f00-ugrd10m.grib2'],
        ['VGRD', '10 m above ground', 't12z-f00-vgrd10m.grib2'],
        ['HGT', '500 mb', 't12z-f00-hgt500.grib2'],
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
    const urls = new Set(['sfc', 'prs'].map((kind) => modelFileUrl(hrrr, INIT, kind, 0)));
    return async (u, init = {}) => {
        if (u.endsWith('.idx') && urls.has(u.slice(0, -4))) return new Response(lines.join('\n') + '\n');
        if (!urls.has(u)) return new Response('missing', { status: 404 });
        const m = /bytes=(\d+)-(\d*)/.exec(init.headers.Range);
        return new Response(file.slice(Number(m[1]), m[2] ? Number(m[2]) + 1 : file.length), { status: 206 });
    };
}

const newRunner = () => new ModelJobRunner({ post: () => {}, cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 900_000, storage: null }), fetch: fakeBucket() });
const tilesOf = (level) => allTiles(levelLayout(level, hrrr.grid.nx, hrrr.grid.ny, hrrr.factors)).map(({ tx, ty }) => ({ tx, ty }));
let nextJob = 1;
async function run(runner, reqs) {
    const out = [];
    runner.opts.post = (m) => out.push(m);
    await Promise.all(reqs.map((r) => runner.handle({ type: 'decode', jobId: nextJob++, model: 'hrrr', product: 'mean', initMs: INIT, minutes: 0, priority: 0, ...r })));
    return out;
}
const tileBytes = (out, level) => out.filter((m) => m.type === 'tile' && m.key.level === level)
    .map((m) => `${m.key.tx},${m.key.ty}:${Buffer.from(m.data).toString('base64')}`).sort();

test('the float16 table gives exactly what fromHalf computes, for every bit pattern', () => {
    for (let h = 0; h < 0x10000; h++) {
        const want = fromHalf(h);
        if (Number.isNaN(want)) assert.ok(Number.isNaN(HALF_TO_FLOAT[h]), `0x${h.toString(16)}`);
        else assert.ok(Object.is(HALF_TO_FLOAT[h], want), `0x${h.toString(16)}`);
    }
});

test('a frame\'s levels posted together share one decode and give the tiles each would alone', async () => {
    for (const fieldId of ['HRRR_TMP_2M', 'HRRR_WIND_10M']) {
        const alone = [...await run(newRunner(), [{ fieldId, level: 2, tiles: tilesOf(2) }]), ...await run(newRunner(), [{ fieldId, level: 0, tiles: tilesOf(0) }])];
        const runner = newRunner();
        const together = await run(runner, [{ fieldId, level: 2, tiles: tilesOf(2) }, { fieldId, level: 0, tiles: tilesOf(0) }]);
        for (const level of [0, 2]) assert.deepEqual(tileBytes(together, level), tileBytes(alone, level), `${fieldId} level ${level}`);
        assert.equal(runner.sharedLevels.size, 0, 'nothing decoded for a sibling outlives the frame');
        assert.equal(runner.shares.size, 0);
    }
});

test('a contour job contours the level in the worker and posts no tiles', async () => {
    const out = await run(newRunner(), [{ fieldId: 'HRRR_HGT_500MB', level: ISOBAR_LEVEL, tiles: [], contour: true }]);
    assert.equal(out.filter((m) => m.type === 'tile').length, 0);
    const set = out.find((m) => m.type === 'contours');
    assert.ok(set && set.lines.length > 0);
    assert.ok(out.some((m) => m.type === 'done'));
    // The same lines the page used to build from the stitched tiles: contour the level directly and compare.
    const [tiles] = [await run(newRunner(), [{ fieldId: 'HRRR_HGT_500MB', level: ISOBAR_LEVEL, tiles: tilesOf(ISOBAR_LEVEL) }])];
    const layout = levelLayout(ISOBAR_LEVEL, hrrr.grid.nx, hrrr.grid.ny, hrrr.factors);
    const level = new Uint16Array(layout.nx * layout.ny);
    for (const t of tiles.filter((m) => m.type === 'tile')) {
        const data = new Uint16Array(t.data);
        for (let r = 0; r < t.height - 2; r++) {
            for (let c = 0; c < t.width - 2; c++) level[(t.key.ty * 256 + r) * layout.nx + t.key.tx * 256 + c] = data[(r + 1) * t.width + c + 1];
        }
    }
    const field = getModelField('HRRR_HGT_500MB');
    const want = buildLevelContours(level, layout.nx, layout.ny, layout.factor, field.display?.offset ?? 0, field.contourInterval, projectionFor(hrrr.grid));
    assert.deepEqual(set.lines, want.lines);
});

function fakePipeline(options = {}) {
    const workers = [];
    let flush = null;
    const pipeline = new ModelTilePipeline({
        createWorker: () => { const w = { sent: [], onmessage: null, onerror: null, postMessage(m) { this.sent.push(m); }, terminate() {} }; workers.push(w); return w; },
        workerCount: 1, jobsPerWorker: 4, gpuTileBytes: 1 << 30,
        config: { idxEntries: 8, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: 4 },
        schedule: (cb) => { flush = cb; }, now: (() => { let t = 0; return () => ++t; })(), ...options,
    });
    const tick = () => { const f = flush; flush = null; f?.(); };
    const decodes = () => workers.flatMap((w) => w.sent.filter((m) => m.type === 'decode'));
    const answer = (job, bytes = 8) => {
        for (const t of job.tiles) workers[0].onmessage({ data: { type: 'tile', jobId: job.jobId, key: { level: job.level, ...t }, grid: hrrr.grid, width: 2, height: 2, channels: 1, data: new ArrayBuffer(bytes) } });
        workers[0].onmessage({ data: { type: 'done', jobId: job.jobId, bytesFetched: 0, messages: 1, ms: 1 } });
    };
    return { pipeline, workers, tick, decodes, answer };
}
const ref = (hours) => ({ model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: INIT, minutes: hours * 60 });

test('a contour request is one deduped job whose result reaches every subscriber and is not kept as tiles', async () => {
    const { pipeline, workers, tick, decodes } = fakePipeline();
    const got = [];
    const a = pipeline.request({ frame: ref(1), tiles: [], priority: 0.5, contourLevel: ISOBAR_LEVEL }, { onContours: (s) => got.push(s) });
    pipeline.request({ frame: ref(1), tiles: [], priority: 0.5, contourLevel: ISOBAR_LEVEL }, { onContours: (s) => got.push(s) });
    tick();
    const [job] = decodes();
    assert.equal(decodes().length, 1);
    assert.equal(job.contour, true);
    assert.deepEqual(job.tiles, []);
    workers[0].onmessage({ data: { type: 'contours', jobId: job.jobId, lines: [{ value: 552, major: false, coordinates: [[0, 0], [1, 1]] }], centers: [] } });
    workers[0].onmessage({ data: { type: 'done', jobId: job.jobId, bytesFetched: 0, messages: 1, ms: 1 } });
    await a.settled;
    assert.equal(got.length, 2);
    assert.equal(pipeline.residentBytes, 0);
});

test('uploaded tiles of a retained frame keep their CPU copies within the readout budget, so the readout decodes nothing', () => {
    const { pipeline, tick, decodes, answer } = fakePipeline({ readoutTileBytes: 20 });
    const owner = {};
    const frames = [1, 2, 3].map((h) => modelFrameId(ref(h)));
    pipeline.setRetained(owner, frames);
    for (const h of [1, 2, 3]) pipeline.request({ frame: ref(h), tiles: [{ level: 0, tx: 0, ty: 0 }, { level: 0, tx: 1, ty: 0 }], priority: 2, needData: true });
    tick();
    for (const job of decodes()) answer(job, 4);
    // Each frame holds 8 bytes; a budget of 20 keeps the two most recently used frames whole.
    for (const frame of frames) for (const tile of pipeline.tilesOf(frame)) pipeline.markUploaded(tile);
    const held = frames.map((f) => pipeline.tilesOf(f).every((t) => t.data));
    assert.deepEqual(held, [false, true, true]);
    assert.ok(pipeline.tilesOf(frames[0]).every((t) => !t.data), 'a frame gives up its copies whole');
    pipeline.setPinned(frames[2], true, owner);
    const before = decodes().length;
    pipeline.request({ frame: ref(3), tiles: [{ level: 0, tx: 0, ty: 0 }, { level: 0, tx: 1, ty: 0 }], priority: 0, needData: true });
    tick();
    assert.equal(decodes().length, before, 'the stepped-onto frame is read from its kept copies');
    // A frame no layer retains any longer drops them.
    pipeline.setRetained(owner, [frames[2]]);
    assert.ok(pipeline.tilesOf(frames[1]).every((t) => !t.data));
    assert.ok(pipeline.tilesOf(frames[2]).every((t) => t.data), 'the pinned frame keeps its copies');
});

test('the layer lays tiles on the grid: about one fragment per covered pixel, and finer tiles keep the overview out', () => {
    const pipeline = new ModelTilePipeline({ createWorker: () => assert.fail('no worker'), workerCount: 1, jobsPerWorker: 1, gpuTileBytes: 1 << 30, config: { idxEntries: 1, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: 1 } });
    const layer = new ModelMapLibreLayer({ pipeline, model: 'hrrr', field: getModelField('HRRR_TMP_2M'), colormap: { stored: { range: [0, 1], interpolate: true }, display: { name: 'x' }, texture: new Uint8Array(4) } });
    layer.map = { getBounds: () => ({ getWest: () => -130, getSouth: () => 20, getEast: () => -60, getNorth: () => 55 }), getZoom: () => 4, getCanvas: () => ({}), triggerRepaint() {} };
    const frame = modelFrameId(ref(0));
    for (const level of [0, 2]) {
        for (const { tx, ty } of allTiles(levelLayout(level, hrrr.grid.nx, hrrr.grid.ny, hrrr.factors))) {
            layer.store.uploaded({ frame, key: { level, tx, ty }, grid: hrrr.grid, width: 258, height: 258, channels: 1, data: null, bytes: 1, pinned: false, uploaded: true, lastUsed: 0 }, { level });
        }
    }
    layer.shown = frame;
    const buffers = new Map();
    let bound = null, texture = null;
    const area = { 0: 0, 2: 0 };
    const merc = (lng, lat) => [(lng + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI)];
    const gl = new Proxy({}, {
        get(_, name) {
            if (name === 'bindBuffer') return (_t, b) => { bound = b; };
            if (name === 'bufferData') return (_t, data) => { buffers.set(bound, data); };
            if (name === 'bindTexture') return (_t, t) => { texture = t; };
            if (name === 'drawArrays') return (_m, first, count) => {
                const d = buffers.get(bound);
                for (let v = first; v < first + count; v += 3) {
                    const o = v * 3;
                    area[texture.level] += Math.abs((d[o + 3] - d[o]) * (d[o + 7] - d[o + 1]) - (d[o + 6] - d[o]) * (d[o + 4] - d[o + 1])) / 2;
                }
            };
            if (name === 'getShaderParameter' || name === 'getProgramParameter') return () => true;
            if (name === 'getParameter') return () => 4;
            if (name === 'getUniformLocation') return (_p, n) => n;
            if (typeof name === 'string' && /^[A-Z0-9_]+$/.test(name)) return 1;
            return () => ({});
        },
    });
    layer.render(gl, {
        shaderData: { variantName: 'mercator', vertexShaderPrelude: '', define: '' },
        defaultProjectionData: { mainMatrix: new Float32Array(16), fallbackMatrix: new Float32Array(16), tileMercatorCoords: [0, 0, 1, 1], clippingPlane: [0, 0, 0, 0], projectionTransition: 0, clipAntimeridian: false },
    });
    // The grid's own mercator area, traced along its outline.
    const proj = projectionFor(hrrr.grid);
    const { nx, ny } = hrrr.grid;
    const outline = [];
    for (let k = 0; k < 200; k++) outline.push([-0.5 + nx * k / 200, -0.5]);
    for (let k = 0; k < 200; k++) outline.push([nx - 0.5, -0.5 + ny * k / 200]);
    for (let k = 0; k < 200; k++) outline.push([nx - 0.5 - nx * k / 200, ny - 0.5]);
    for (let k = 0; k < 200; k++) outline.push([-0.5, ny - 0.5 - ny * k / 200]);
    const pts = outline.map(([i, j]) => { const [lat, lng] = proj.inverse(i, j); return merc(lng, lat); });
    let grid = 0;
    for (let k = 0; k < pts.length; k++) { const [x0, y0] = pts[k], [x1, y1] = pts[(k + 1) % pts.length]; grid += x0 * y1 - x1 * y0; }
    grid = Math.abs(grid) / 2;
    assert.ok(area[0] / grid < 1.05, `full detail draws ${(area[0] / grid).toFixed(2)}x the grid`);
    assert.ok(area[2] / grid < 0.05, `the overview under full detail draws ${(area[2] / grid).toFixed(2)}x the grid`);
    layer.dispose();
});
