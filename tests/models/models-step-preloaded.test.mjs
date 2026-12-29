import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelMapLibreLayer } from '../../src/components/Map/maplibre/ModelMapLibreLayer.ts';
import { ModelTilePipeline, MODEL_PRIORITY } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { getModelField } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { MODEL_COARSEST_LEVEL, MODEL_UPLOADS_PER_FRAME } from '../../src/config/models.ts';
import { modelFrameId } from '../../src/utils/models/protocol.ts';

const ref = minutes => ({ model: 'hrrr', fieldId: 'HRRR_TMP_2M', product: 'mean', initMs: Date.UTC(2026, 9, 25, 12), minutes });
const tileOf = (frame, key, data = null) => ({ frame, key, grid: getDataset('hrrr').grid, width: 1, height: 1, channels: 1, data, bytes: 2, pinned: false, uploaded: false, lastUsed: 0 });

/** A layer over a fake map (zoom 6 over the central US) whose pipeline records requests instead of decoding. */
function setup(options) {
    const pipeline = new ModelTilePipeline({ createWorker: () => assert.fail('no worker in this test'), workerCount: 1, jobsPerWorker: 1, gpuTileBytes: 1 << 20, config: { idxEntries: 8, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: 1 } });
    const requests = [];
    pipeline.request = request => { requests.push(request); return { settled: Promise.resolve(), cancel() {} }; };
    const layer = new ModelMapLibreLayer({ pipeline, model: 'hrrr', field: getModelField('HRRR_TMP_2M'), colormap: { stored: { range: [0, 1], interpolate: true }, display: { name: 'Original' }, texture: new Uint8Array(4) }, ...options });
    layer.map = {
        getBounds: () => ({ getWest: () => -100, getSouth: () => 35, getEast: () => -90, getNorth: () => 42 }),
        getZoom: () => 6, getCanvas: () => ({}), triggerRepaint() {},
    };
    return { pipeline, layer, requests };
}

/** Preload `minutes`, put the tiles it asked for on the GPU (those passing `keep`), and forget the requests. */
function preloaded(layer, requests, minutes, keep = () => true) {
    layer.setPreload([ref(minutes)], true);
    const asked = requests.splice(0).flatMap(r => r.tiles);
    for (const key of asked.filter(keep)) layer.store.uploaded(tileOf(modelFrameId(ref(minutes)), key), 'texture');
    return asked;
}

test('a preloaded frame is shown from the tiles in view, with no overview and no decode for them', () => {
    const { layer, requests } = setup();
    const frame = modelFrameId(ref(60));
    const asked = preloaded(layer, requests, 60, key => key.level !== MODEL_COARSEST_LEVEL);
    assert.ok(asked.some(key => key.level === MODEL_COARSEST_LEVEL), 'the preload loads the overview too');
    assert.ok(asked.some(key => key.level !== MODEL_COARSEST_LEVEL));
    layer.setFrame(ref(60));
    layer.reportDrawable();
    assert.equal(layer.shownFrame, frame, 'shown although the overview tiles are not there');
    const inView = requests.filter(r => r.priority === MODEL_PRIORITY.visible);
    assert.deepEqual(inView.flatMap(r => r.tiles).filter(key => key.level !== MODEL_COARSEST_LEVEL), [], 'no tile in view is decoded again');
    layer.dispose();
});

test('stepping onto a frame whose tiles in view and overview are loaded asks only for the ring, behind everything', () => {
    const { layer, requests } = setup();
    const frame = modelFrameId(ref(60));
    preloaded(layer, requests, 60);
    layer.setFrame(ref(60));
    layer.reportDrawable();
    assert.equal(layer.shownFrame, frame);
    const inView = requests.filter(r => r.priority === MODEL_PRIORITY.visible);
    assert.deepEqual(inView.flatMap(r => r.tiles), [], 'nothing to decode for the view');
    const ring = requests.filter(r => r.priority === MODEL_PRIORITY.ring);
    assert.ok(ring.length === 1 && ring[0].tiles.length > 0, 'the ring is its own, later request');
    layer.dispose();
});

test('a fixed view loads only the tiles in view, ahead and for the frame itself, and is shown from them', () => {
    const { layer, requests } = setup({ fixedView: true });
    const asked = preloaded(layer, requests, 60);
    assert.ok(asked.length > 0 && asked.every(key => key.level !== MODEL_COARSEST_LEVEL), 'no overview ahead');
    layer.setFrame(ref(60));
    layer.reportDrawable();
    assert.equal(layer.shownFrame, modelFrameId(ref(60)));
    assert.deepEqual(requests.flatMap(r => r.tiles), [], 'no ring, no overview: a loaded frame asks for nothing');
    layer.setFrame(ref(120));
    assert.deepEqual(requests.flatMap(r => r.tiles), asked, 'a frame that is not loaded asks for the same tiles');
    layer.dispose();
});

test('a fixed view drops the tiles of a drawn frame once the job steps past the next one; a map that can step back keeps them', () => {
    const left = options => {
        const { layer, pipeline, requests } = setup(options);
        for (const minutes of [60, 120]) {
            for (const key of preloaded(layer, requests, minutes)) pipeline.cache.add(`${minutes}/${key.level}/${key.tx}/${key.ty}`, tileOf(modelFrameId(ref(minutes)), key));
            layer.setFrame(ref(minutes));
            layer.reportDrawable();
        }
        layer.setPreload([], true);
        assert.ok(pipeline.tilesOf(modelFrameId(ref(60))).length > 0, 'kept while its successor is being drawn');
        layer.setFrame(ref(180));
        const counts = [60, 120].map(minutes => pipeline.tilesOf(modelFrameId(ref(minutes))).length > 0);
        layer.dispose();
        return counts;
    };
    assert.deepEqual(left(), [true, true]);
    assert.deepEqual(left({ fixedView: true }), [false, true]);
});

test('a layer redraws for an evicted tile only when it had drawn it', () => {
    const { layer, pipeline } = setup();
    const events = { on() {}, off() {}, getContainer: () => ({}), getCanvas: () => ({ addEventListener() {}, removeEventListener() {} }) };
    let redraws = 0;
    layer.onAdd({ ...layer.map, ...events, triggerRepaint: () => { redraws++; } });
    const mine = tileOf(modelFrameId(ref(60)), { level: 0, tx: 0, ty: 0 }), other = tileOf(modelFrameId(ref(60)), { level: 0, tx: 1, ty: 0 });
    for (const [id, tile] of [['mine', mine], ['other', other]]) pipeline.cache.add(id, tile);
    layer.store.uploaded(mine, 'texture');
    redraws = 0;
    pipeline.cache.remove('other', other, true);
    assert.equal(redraws, 0, 'another map\'s tile');
    pipeline.cache.remove('mine', mine, true);
    assert.equal(redraws, 1);
    layer.dispose();
});

test('a fixed view uploads every waiting tile in one draw, a map that can move only a few', () => {
    const uploadsPerDraw = options => {
        const { layer } = setup(options);
        const tiles = Array.from({ length: MODEL_UPLOADS_PER_FRAME + 2 }, (_, tx) => tileOf(modelFrameId(ref(60)), { level: 0, tx, ty: 0 }, new ArrayBuffer(2)));
        tiles.forEach(tile => layer.store.enqueue(tile));
        const gl = new Proxy({ createTexture: () => ({}), getParameter: () => 4 }, { get: (target, name) => target[name] ?? (() => {}) });
        layer.uploadPending(gl);
        layer.dispose();
        return tiles.filter(tile => tile.uploaded).length;
    };
    assert.equal(uploadsPerDraw(), MODEL_UPLOADS_PER_FRAME);
    assert.equal(uploadsPerDraw({ fixedView: true }), MODEL_UPLOADS_PER_FRAME + 2);
});

test('a frame that is not loaded is still shown only once one tile set is on the GPU', () => {
    const { layer, requests } = setup();
    layer.setFrame(ref(120));
    layer.reportDrawable();
    assert.equal(layer.shownFrame, null);
    const asked = requests.filter(r => r.priority === MODEL_PRIORITY.visible).flatMap(r => r.tiles);
    for (const key of asked.filter(k => k.level === MODEL_COARSEST_LEVEL)) layer.store.uploaded(tileOf(modelFrameId(ref(120)), key), 'texture');
    layer.reportDrawable();
    assert.equal(layer.shownFrame, modelFrameId(ref(120)), 'the overview alone shows it');
    layer.dispose();
});

test('the readout decodes the shown frame once, when it asks and the frame holds no CPU copies', () => {
    const { layer, pipeline, requests } = setup();
    const frame = modelFrameId(ref(60));
    preloaded(layer, requests, 60);
    layer.setFrame(ref(60));
    layer.reportDrawable();
    requests.length = 0;
    const bare = [tileOf(frame, { level: 0, tx: 0, ty: 0 }), tileOf(frame, { level: 2, tx: 0, ty: 0 })];
    pipeline.tilesOf = () => bare;
    layer.sample(-95, 38);
    layer.sample(-95, 38);
    assert.equal(requests.length, 1, 'asked for once');
    assert.equal(requests[0].needData, true);
    assert.deepEqual(requests[0].tiles, bare.map(t => t.key));
    layer.dispose();
});

test('a shown frame that already holds CPU copies is not decoded for the readout', () => {
    const { layer, pipeline, requests } = setup();
    const frame = modelFrameId(ref(60));
    preloaded(layer, requests, 60);
    layer.setFrame(ref(60));
    layer.reportDrawable();
    requests.length = 0;
    pipeline.tilesOf = () => [tileOf(frame, { level: 0, tx: 0, ty: 0 }, new ArrayBuffer(2))];
    layer.sample(-95, 38);
    assert.deepEqual(requests, []);
    layer.dispose();
});

test('the layer reports once the readout data of the shown frame lands, so barbs sampled earlier draw again', async () => {
    const reported = [];
    const { layer, pipeline, requests } = setup();
    layer.options.onReadoutData = frame => reported.push(frame);
    const frame = modelFrameId(ref(60));
    preloaded(layer, requests, 60);
    layer.setFrame(ref(60));
    layer.reportDrawable();
    pipeline.tilesOf = () => [tileOf(frame, { level: 0, tx: 0, ty: 0 })];
    layer.sample(-95, 38);
    layer.sample(-95, 38);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(reported, [frame], 'told once, for the frame that was asked for');
    layer.dispose();
});

test('the readout is pending while the shown frame has tiles and none holds CPU copies', () => {
    const { layer, pipeline, requests } = setup();
    const frame = modelFrameId(ref(60));
    assert.equal(layer.readoutPending, false, 'no frame shown');
    preloaded(layer, requests, 60);
    layer.setFrame(ref(60));
    layer.reportDrawable();
    pipeline.tilesOf = () => [];
    assert.equal(layer.readoutPending, false, 'no tiles: nothing to wait for');
    pipeline.tilesOf = () => [tileOf(frame, { level: 0, tx: 0, ty: 0 })];
    assert.equal(layer.readoutPending, true);
    pipeline.tilesOf = () => [tileOf(frame, { level: 0, tx: 0, ty: 0 }, new ArrayBuffer(2))];
    assert.equal(layer.readoutPending, false, 'a CPU copy is there');
    layer.dispose();
});

test('a readout that lands after the layer moved on is not reported', async () => {
    const reported = [];
    const { layer, pipeline, requests } = setup();
    layer.options.onReadoutData = frame => reported.push(frame);
    const frame = modelFrameId(ref(60));
    preloaded(layer, requests, 60);
    layer.setFrame(ref(60));
    layer.reportDrawable();
    pipeline.tilesOf = () => [tileOf(frame, { level: 0, tx: 0, ty: 0 })];
    layer.sample(-95, 38);
    layer.dispose();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(reported, []);
});

test('only the next two preloaded frames load the overview; later ones load the level on screen only', () => {
    const { layer, requests } = setup();
    layer.setPreload([ref(60), ref(120), ref(180), ref(240)], true);
    const byFrame = new Map(requests.map(r => [modelFrameId(r.frame), r.tiles]));
    const hasOverview = minutes => byFrame.get(modelFrameId(ref(minutes))).some(key => key.level === MODEL_COARSEST_LEVEL);
    assert.deepEqual([60, 120, 180, 240].map(hasOverview), [true, true, false, false]);
    layer.dispose();
});
