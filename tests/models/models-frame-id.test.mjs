import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelTilePipeline, MODEL_PRIORITY } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { modelFrameId } from '../../src/utils/models/protocol.ts';

/**
 * REFS offers product-agnostic fields (e.g. HRRR_TMP_2M) under Mean and Spread. Their tiles are different
 * data, so a frame must never be satisfied by a resident tile of another product.
 */

const INIT = Date.UTC(2026, 9, 12, 12);
const ref = (product, over = {}) => ({ model: 'refs', product, fieldId: 'HRRR_TMP_2M', initMs: INIT, minutes: 360, ...over });
const GRID = { projection: 'lambert', nx: 2, ny: 2, lat1: 0, lon1: 0, lov: 0, latin1: 0, latin2: 0, dx: 1, dy: 1, scanMode: 0x40, radiusM: 6371229 };

function setup() {
    const workers = [];
    let flush = null;
    const pipeline = new ModelTilePipeline({
        createWorker: () => {
            const w = { sent: [], onmessage: null, onerror: null, postMessage(m) { this.sent.push(m); }, terminate() {} };
            workers.push(w);
            return w;
        },
        workerCount: 1, jobsPerWorker: 4, gpuTileBytes: 1 << 30,
        config: { idxEntries: 8, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: 4 },
        schedule: (cb) => { flush = cb; },
        now: (() => { let t = 0; return () => ++t; })(),
    });
    const tick = () => { const f = flush; flush = null; f?.(); };
    const decodes = () => workers.flatMap((w) => w.sent.filter((m) => m.type === 'decode'));
    const answer = (job) => {
        for (const t of job.tiles) workers[0].onmessage({ data: { type: 'tile', jobId: job.jobId, key: { level: job.level, ...t }, grid: GRID, width: 2, height: 2, channels: 1, data: new ArrayBuffer(8) } });
        workers[0].onmessage({ data: { type: 'done', jobId: job.jobId, bytesFetched: 1, messages: 1, ms: 1 } });
    };
    return { pipeline, tick, decodes, answer };
}

test('frame ids of the same field, run and time differ by product', () => {
    assert.notEqual(modelFrameId(ref('mean')), modelFrameId(ref('sprd')));
    assert.equal(modelFrameId(ref('mean')), modelFrameId(ref('mean')));
});

test('frame ids keep the model|field prefix the layer drops frames by', () => {
    assert.ok(modelFrameId(ref('sprd')).startsWith('refs|HRRR_TMP_2M|'));
});

test('a spread request after a mean one decodes again instead of reusing the mean tiles', () => {
    const { pipeline, tick, decodes, answer } = setup();
    const tile = [{ level: 2, tx: 0, ty: 0 }];
    pipeline.request({ frame: ref('mean'), tiles: tile, priority: MODEL_PRIORITY.visible });
    tick();
    answer(decodes()[0]);
    pipeline.request({ frame: ref('sprd'), tiles: tile, priority: MODEL_PRIORITY.visible });
    tick();
    assert.deepEqual(decodes().map((d) => d.product), ['mean', 'sprd']);
});
