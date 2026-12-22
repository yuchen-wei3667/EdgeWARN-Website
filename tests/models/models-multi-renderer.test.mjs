import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelMapLibreLayer } from '../../src/components/Map/maplibre/ModelMapLibreLayer.ts';
import { ModelTilePipeline } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { getModelField } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { MODEL_TILE_SIZE } from '@edgewarn/web-utils/models';
import { visibleModelTiles } from '../../src/components/Map/layers/models/modelGeometry.ts';
import { projectionFor } from '@edgewarn/web-utils/models';
import { levelLayout } from '@edgewarn/web-utils/models';
import { modelFrameId } from '../../src/utils/models/protocol.ts';

const ref = minutes => ({ model: 'hrrr', fieldId: 'HRRR_TMP_2M', product: 'mean', initMs: Date.UTC(2026, 9, 25, 12), minutes });
const key = { level: 0, tx: 0, ty: 0 };
const tile = frame => ({ frame, key, grid: getDataset('hrrr').grid, width: 1, height: 1, channels: 1, data: new ArrayBuffer(2), bytes: 2, pinned: false, uploaded: false, lastUsed: 0 });
function setup({ retainPreviousFrame = false } = {}) {
    const pipeline = new ModelTilePipeline({ createWorker: () => assert.fail('no decode expected'), workerCount: 1, jobsPerWorker: 1, gpuTileBytes: 1024, config: { idxEntries: 8, memoryCacheBytes: 1, messageCacheBytes: 1, messageCacheMaxAgeMs: 1, fetchConcurrency: 1 } });
    const drawable = [], failed = [];
    const layer = new ModelMapLibreLayer({ pipeline, model: 'hrrr', field: getModelField('HRRR_TMP_2M'), colormap: { stored: { range: [0, 1], interpolate: true }, display: { name: 'Original' }, texture: new Uint8Array(4) }, strictFrames: true, retainPreviousFrame, onFrameDrawable: id => drawable.push(id), onFrameFailed: id => failed.push(id) });
    return { pipeline, layer, drawable, failed };
}

test('two renderer upload queues keep their buffers when one uploads first', () => {
    const a = setup(), b = setup();
    const frame = modelFrameId(ref(0));
    a.layer.setFrame(ref(0)); b.layer.setFrame(ref(0));
    const shared = tile(frame);
    a.layer.handleTile(shared); b.layer.handleTile(shared);
    const [first] = a.layer.store.drainUploads();
    const [second] = b.layer.store.drainUploads();
    assert.notEqual(first, second);
    assert.equal(first.data, second.data);
    a.pipeline.markUploaded(first);
    assert.ok(second.data, 'the other consumer can still create its WebGL texture');
    a.layer.dispose(); b.layer.dispose();
});

test('3D surfaces drawn longest ago are freed past the limit, and all of them when the view goes flat', () => {
    const { layer } = setup();
    const freed = [];
    layer.quadGl = { deleteBuffer: (buffer) => freed.push(buffer) };
    for (const id of ['a', 'b', 'c']) layer.reliefMeshes.set(id, { vertices: `${id}v`, indices: `${id}i`, count: 3 });
    layer.reliefMeshes.touch('a'); // drawn again
    layer.trimReliefMeshes(2);
    assert.deepEqual(freed, ['bv', 'bi']);
    layer.setRelief(1).setRelief(null);
    assert.deepEqual(freed.slice(2), ['cv', 'ci', 'av', 'ai']);
    assert.equal(layer.reliefMeshes.size, 0);
    layer.dispose();
});

test('a frame is drawable only after every requested tile has a texture in this renderer', () => {
    const { layer, drawable } = setup();
    const frame = modelFrameId(ref(0));
    layer.setFrame(ref(0));
    layer.awaitingGpu.set(frame, [key]);
    layer.reportDrawable();
    assert.deepEqual(drawable, []);
    layer.store.uploaded(tile(frame), 'fake-texture');
    layer.reportDrawable();
    assert.deepEqual(drawable, [frame]);
    assert.equal(layer.shownFrame, frame);
    layer.dispose();
});

test('a terminal request failure settles separately and never reports a drawable frame', () => {
    const { layer, drawable, failed } = setup();
    const frame = modelFrameId(ref(60));
    layer.setFrame(ref(60));
    layer.awaitingGpu.set(frame, [key]);
    layer.handleError(frame, [key], 'Not found', true);
    layer.reportDrawable();
    assert.deepEqual(drawable, []);
    assert.deepEqual(failed, [frame]);
    assert.equal(layer.shownFrame, null);
    layer.dispose();
});

test('strict timestamp mode suppresses readouts from the previously shown forecast', () => {
    const { layer } = setup();
    layer.setFrame(ref(0));
    layer.shown = modelFrameId(ref(0));
    layer.setFrame(ref(60));
    assert.equal(layer.sample(-90, 40), null);
    layer.setFrame(null);
    assert.equal(layer.shownFrame, null);
    layer.dispose();
});

test('closing or switching one renderer preserves the other renderer’s frame claims', () => {
    const { layer: a, pipeline } = setup();
    const b = new ModelMapLibreLayer({ pipeline, model: 'hrrr', field: getModelField('HRRR_TMP_2M'), colormap: {} });
    const frame = modelFrameId(ref(0));
    a.setFrame(ref(0)); b.setFrame(ref(0));
    a.setField(getModelField('HRRR_DPT_2M'), {});
    assert.equal(pipeline.isPinned(frame), true);
    a.dispose();
    assert.equal(pipeline.isPinned(frame), true);
    b.dispose();
    assert.equal(pipeline.isPinned(frame), false);
});

test('a panel with no current match still preloads its next exact-match forecast', async () => {
    const { layer, pipeline } = setup();
    const requests = [];
    pipeline.request = request => {
        requests.push(request);
        return { settled: Promise.resolve(), cancel() {} };
    };
    layer.map = {
        getBounds: () => ({ getWest: () => -110, getSouth: () => 30, getEast: () => -80, getNorth: () => 45 }),
        getZoom: () => 4,
        triggerRepaint() {},
    };
    layer.setPreload([ref(60)], true);
    assert.ok(requests.length > 0);
    assert.equal(requests[0].frame.minutes, 60);
    assert.equal(requests[0].needData, true);
    assert.equal(layer.target, null);
    layer.dispose();
    await Promise.resolve();
});

test('evicting an earlier uploaded tile prevents a partially uploaded preload from reporting ready', () => {
    const { layer, drawable } = setup();
    const frame = modelFrameId(ref(60));
    const secondKey = { ...key, tx: 1 };
    layer.setPreload([ref(60)], true);
    layer.awaitingGpu.set(frame, [key, secondKey]);
    const firstTile = tile(frame);
    layer.store.uploaded(firstTile, 'first-texture');
    layer.reportDrawable();
    layer.store.evict(firstTile);
    layer.store.uploaded({ ...tile(frame), key: secondKey }, 'second-texture');
    layer.reportDrawable();
    assert.deepEqual(drawable, []);
    layer.dispose();
});


function renderTextures(layer) {
    const draws = [];
    let texture = null;
    const gl = new Proxy({}, { get: (_target, name) => {
        if (typeof name === 'string' && name.toUpperCase() === name) return 0;
        if (name === 'bindTexture') return (_unit, value) => { texture = value; };
        if (name === 'drawArrays') return () => draws.push(texture);
        return () => ({});
    } });
    layer.program = {};
    layer.variant = 'test';
    layer.quadsFor = () => [{ buffer: {}, vertices: 6 }];
    layer.render(gl, { shaderData: { variantName: 'test' }, defaultProjectionData: {
        mainMatrix: [], fallbackMatrix: [], tileMercatorCoords: [0, 0, 1, 1], clippingPlane: [0, 0, 0, 0],
    } });
    return draws;
}

function showFrame(layer, frame) {
    const id = modelFrameId(frame);
    layer.setFrame(frame);
    layer.store.uploaded(tile(id), 'old-texture');
    layer.awaitingGpu.set(id, [key]);
    layer.reportDrawable();
    return id;
}

test('the viewer renders the old frame until every replacement texture is uploaded', () => {
    const { layer, pipeline } = setup({ retainPreviousFrame: true });
    const oldId = showFrame(layer, ref(0));
    const newId = modelFrameId(ref(60));
    const secondKey = { ...key, tx: 1 };
    layer.setFrame(ref(60));
    layer.awaitingGpu.set(newId, [key, secondKey]);
    layer.store.uploaded(tile(newId), 'new-first');
    assert.deepEqual(renderTextures(layer), ['old-texture']);
    assert.equal(layer.shownFrame, oldId);
    assert.equal(pipeline.isPinned(oldId), true);
    assert.equal(layer.sample(-90, 40), null, 'readouts cannot mislabel the previous timestamp');
    layer.store.uploaded({ ...tile(newId), key: secondKey }, 'new-second');
    assert.deepEqual(renderTextures(layer), ['new-first', 'new-second']);
    assert.equal(layer.shownFrame, newId);
    assert.equal(pipeline.isPinned(oldId), false);
    layer.dispose();
});

test('field changes preserve the old field and colormap until the new field can draw', () => {
    const { layer } = setup({ retainPreviousFrame: true });
    const oldId = showFrame(layer, ref(0));
    const oldField = layer.drawField;
    const oldColormap = layer.drawColormap;
    const newField = getModelField('HRRR_DPT_2M');
    const newColormap = { stored: { range: [10, 20], interpolate: true }, display: { name: 'Replacement' }, texture: new Uint8Array(4) };
    layer.setField(newField, newColormap);
    layer.setFrame(null); // Model/run discovery can temporarily leave the target unset.
    assert.equal(layer.shownFrame, oldId);
    assert.deepEqual(renderTextures(layer), ['old-texture']);
    assert.equal(layer.drawField, oldField);
    assert.equal(layer.drawColormap, oldColormap);
    assert.equal(layer.displayColormap, oldColormap.display);
    const next = { ...ref(60), fieldId: newField.id };
    const nextId = modelFrameId(next);
    layer.setFrame(next);
    layer.store.uploaded(tile(nextId), 'replacement-texture');
    layer.awaitingGpu.set(nextId, [key]);
    assert.deepEqual(renderTextures(layer), ['replacement-texture']);
    assert.equal(layer.drawField, newField);
    assert.equal(layer.displayColormap, newColormap.display);
    layer.dispose();
});

test('product changes retain the old palette until the replacement product draws', () => {
    const { layer } = setup({ retainPreviousFrame: true });
    showFrame(layer, ref(0));
    const oldColormap = layer.drawColormap;
    const spread = { ...oldColormap, product: 'sprd', display: { name: 'Spread (sd)' } };
    layer.setColormap(spread);
    assert.equal(layer.displayColormap, oldColormap.display);
    const next = { ...ref(0), product: 'sprd' };
    const nextId = modelFrameId(next);
    layer.setFrame(next);
    layer.store.uploaded(tile(nextId), 'spread-texture');
    layer.awaitingGpu.set(nextId, [key]);
    assert.deepEqual(renderTextures(layer), ['spread-texture']);
    assert.equal(layer.displayColormap, spread.display);
    layer.dispose();
});

test('a failed replacement keeps the previous image and closing releases both frame pins', () => {
    const { layer, pipeline } = setup({ retainPreviousFrame: true });
    const oldId = showFrame(layer, ref(0));
    const nextId = modelFrameId(ref(60));
    layer.setFrame(ref(60));
    layer.awaitingGpu.set(nextId, [key]);
    layer.handleError(nextId, [key], 'Network failure', false);
    assert.deepEqual(renderTextures(layer), ['old-texture']);
    assert.equal(layer.shownFrame, oldId);
    layer.dispose();
    assert.equal(pipeline.isPinned(oldId), false);
    assert.equal(pipeline.isPinned(nextId), false);
});

test('global model meshes reach both poles with finite vertices', () => {
    const { layer } = setup();
    const dataset = getDataset('gfs');
    const uploads = [];
    const gl = { createBuffer: () => ({}), bindBuffer() {}, bufferData: (_target, data) => uploads.push(data) };
    const ctx = { model: 'gfs', grid: dataset.grid, proj: projectionFor(dataset.grid), factors: dataset.factors };
    const layout = levelLayout(0, dataset.grid.nx, dataset.grid.ny, dataset.factors);
    for (const ty of [0, layout.tilesY - 1]) layer.quadsFor(gl, { level: 0, tx: 0, ty }, ctx);
    const latitudes = uploads.flatMap(data => Array.from(data).filter((_v, index) => index % 3 === 2));
    assert.equal(Math.max(...latitudes), 90);
    assert.equal(Math.min(...latitudes), -90);
    assert.ok(uploads.every(data => data.every(Number.isFinite)));
    layer.dispose();
});


test('polar viewports request the model rows beyond the Mercator limit', () => {
    const grid = { projection: 'latlon', nx: 360, ny: 181, lat1: 90, lon1: 0, dlat: 1, dlon: 1, scanMode: 0x00, radiusM: 6371229 };
    const proj = projectionFor(grid);
    for (const [south, north] of [[86, 90], [-90, -86]]) {
        const tiles = visibleModelTiles(proj, { west: 0, east: 20, south, north }, 0, [1, 2, 4]);
        assert.ok(tiles.length > 0);
        const [, j] = proj.forward(north > 0 ? 90 : -90, 10);
        assert.ok(tiles.some(key => key.ty === Math.floor(j / MODEL_TILE_SIZE)));
    }
});
