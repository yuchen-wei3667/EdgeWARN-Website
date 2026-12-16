import assert from 'node:assert/strict';
import test from 'node:test';
import { pointHold, POINT_HOLD_MS } from '../src/components/ModelViewer/pointHold.ts';
import { PointAnalysisService, pointTile, meteogramSteps, pointFields, displayPoint, pointCsv, pointKey, POINT_RESULT_LIMIT } from '../src/components/ModelViewer/pointAnalysis.ts';
import { getDataset } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';
import { modelFrameId } from '../src/utils/models/protocol.ts';
import { toHalf } from '@edgewarn/web-utils/grib2';
import { MODEL_TILE_SIZE, MODEL_TILE_HALO } from '@edgewarn/web-utils/models';

const initMs = Date.UTC(2026, 9, 25, 12);
const ref = (minutes = 0, model = 'hrrr', fieldId = 'HRRR_TMP_2M') => ({ model, fieldId, product: 'mean', initMs, minutes });
const units = { tempUnit: 'C', windSpeedUnit: 'km/h' };
const position = (model, i, j) => {
    const [lat, lng] = projectionFor(getDataset(model).grid).inverse(i, j);
    return { lat, lng };
};
const point = position('hrrr', 100, 100);
const drain = async () => { for (let k = 0; k < 8; k++) await Promise.resolve(); };

function holdSetup() {
    let timer = null;
    const selections = [];
    const hold = pointHold((...args) => selections.push(args), {
        schedule(fn, ms) { assert.equal(ms, POINT_HOLD_MS); timer = fn; return fn; },
        clear(handle) { if (handle === timer) timer = null; },
    });
    return { hold, selections, fire() { const f = timer; timer = null; f?.(); } };
}
const down = (changes = {}) => ({ pointerId: 1, button: 0, clientX: 20, clientY: 30, ...changes });

test('a left-button hold selects the original coordinates and consumes only the following click', () => {
    const s = holdSetup();
    s.hold.down(down());
    assert.deepEqual(s.selections, []);
    s.hold.move(down({ clientX: 22 }));
    s.fire();
    assert.deepEqual(s.selections, [[20, 30]]);
    s.hold.up({ pointerId: 1 });
    assert.equal(s.hold.consumeClick(), true);
    assert.equal(s.hold.consumeClick(), false);
});

test('release, drag, second pointer, cancellation, disposal and other buttons cannot select a point', () => {
    for (const action of [s => s.hold.up({ pointerId: 1 }), s => s.hold.move(down({ clientX: 27 })), s => s.hold.down(down({ pointerId: 2 })), s => s.hold.cancel(), s => s.hold.dispose()]) {
        const s = holdSetup(); s.hold.down(down()); action(s); s.fire();
        assert.deepEqual(s.selections, []);
        assert.equal(s.hold.consumeClick(), false);
    }
    for (const button of [1, 2]) {
        const s = holdSetup(); s.hold.down(down({ button })); s.fire(); assert.deepEqual(s.selections, []);
    }
});

/** A controlled numerical tile source. No provider network traffic. */
function source({ resident = false, metadata = true, value = (i, j) => [i + j], channels = 1 } = {}) {
    const listeners = new Set();
    const requests = [];
    const tiles = new Map(), infos = new Map();
    const info = frame => ({ ...frame, validMs: frame.initMs + frame.minutes * 60_000, grid: getDataset(frame.model).grid, units: '°C', provenance: { source: 'indexed-grib2', reads: [{ url: 'https://example.test/forecast', start: 0, end: 99 }] } });
    const tile = (frame, key) => {
        const grid = getDataset(frame.model).grid;
        const width = Math.min(MODEL_TILE_SIZE, grid.nx - key.tx * MODEL_TILE_SIZE) + 2 * MODEL_TILE_HALO;
        const height = Math.min(MODEL_TILE_SIZE, grid.ny - key.ty * MODEL_TILE_SIZE) + 2 * MODEL_TILE_HALO;
        const data = new Uint16Array(width * height * channels);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const values = value(key.tx * MODEL_TILE_SIZE + x - MODEL_TILE_HALO, key.ty * MODEL_TILE_SIZE + y - MODEL_TILE_HALO);
            for (let c = 0; c < channels; c++) data[(y * width + x) * channels + c] = toHalf(values[c]);
        }
        return { key, width, height, channels, data: data.buffer };
    };
    const pipeline = {
        onFrameInfo(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        frameInfo(id) { return infos.get(id) ?? (resident && metadata ? info(ref()) : undefined); },
        get(id, key) { return tiles.get(id) ?? (resident ? tile(ref(), key) : undefined); },
        request(request, handlers) {
            const task = { request, handlers, canceled: false };
            requests.push(task);
            return { cancel() { task.canceled = true; }, settled: Promise.resolve() };
        },
    };
    const answer = (k = requests.length - 1) => {
        const { request, handlers } = requests[k];
        const id = modelFrameId(request.frame), data = tile(request.frame, request.tiles[0]);
        tiles.set(id, data);
        handlers.onTile(data);
        const meta = info(request.frame);
        infos.set(id, meta);
        for (const fn of [...listeners]) fn(id, meta);
    };
    return { pipeline, requests, listeners, answer, service: new PointAnalysisService(pipeline) };
}

test('Lambert and global lat/lon points use native tiles, including a tile-boundary halo', async () => {
    for (const model of ['hrrr', 'gfs']) {
        const s = source();
        const p = position(model, 255.25, 100.25);
        const promise = s.service.sample(p, ref(0, model), new AbortController().signal);
        assert.deepEqual(s.requests[0].request.tiles, [{ level: 0, tx: 0, ty: 0 }]);
        s.answer();
        const result = await promise;
        assert.equal(result.status, 'ready');
        assert.ok(Math.abs(result.raw[0] - 355.5) < 0.01);
        assert.equal(result.metadata.provenance.reads[0].end, 99);
        assert.equal(s.listeners.size, 0);
    }
});

test('outside regional domains return without decoding; global longitudes wrap consistently', async () => {
    const s = source();
    assert.equal((await s.service.sample({ lat: -80, lng: 0 }, ref(), new AbortController().signal)).status, 'outside');
    assert.equal(s.requests.length, 0);
    assert.deepEqual(pointTile({ lat: 0, lng: 181 }, ref(0, 'gfs')), pointTile({ lat: 0, lng: -179 }, ref(0, 'gfs')));
});

test('resident samples and bounded numerical cache reuse data; units change without decoding', async () => {
    const s = source({ resident: true, value: () => [0] });
    const a = await s.service.sample(point, ref(), new AbortController().signal);
    assert.equal(a.raw[0], 0);
    assert.equal(displayPoint(a, { ...units, tempUnit: 'F' }).value, 32);
    assert.equal(await s.service.sample(point, ref(), new AbortController().signal), a);
    assert.equal(s.requests.length, 0);
    assert.notEqual(pointKey(point, ref()), pointKey(point, ref(60)));
    for (let k = 0; k < POINT_RESULT_LIMIT + 1; k++) await s.service.sample(point, ref(k), new AbortController().signal);
    assert.equal(s.service.cache.size, POINT_RESULT_LIMIT);
});

test('categorical zero is valid and nearest sampling never invents an intermediate category', async () => {
    const s = source({ value: i => [i < 101 ? 0 : 3] });
    const promise = s.service.sample(position('hrrr', 100.4, 100), ref(0, 'hrrr', 'HRRR_PTYPE'), new AbortController().signal);
    s.answer();
    const result = await promise;
    assert.equal(result.method, 'nearest');
    assert.deepEqual(result.raw, [0]);
    assert.equal(displayPoint(result, units).text, 'None');
});

test('wind retains components; pressure offsets and missing samples format correctly', async () => {
    const s = source({ value: () => [3, 4], channels: 2 });
    const p = s.service.sample(point, ref(0, 'hrrr', 'HRRR_WIND_10M'), new AbortController().signal);
    s.answer();
    const result = await p;
    assert.deepEqual(result.raw, [3, 4]);
    assert.equal(displayPoint(result, units).value, 18);
    assert.ok(Number.isFinite(displayPoint(result, units).direction));
    assert.equal(displayPoint({ ...result, frame: ref(0, 'hrrr', 'HRRR_MSLP'), raw: [13] }, units).value, 1013);
    const missing = source({ value: () => [NaN] });
    const q = missing.service.sample(point, ref(), new AbortController().signal); missing.answer();
    assert.equal((await q).status, 'missing');
});

test('only two decodes are outstanding and current-time requests precede queued background work', async () => {
    const s = source();
    const controller = new AbortController();
    const promises = [0, 60, 120].map(m => s.service.sample(point, ref(m), controller.signal));
    promises.push(s.service.sample(point, ref(180), controller.signal, true));
    assert.equal(s.requests.length, 2);
    s.answer(0); await drain();
    assert.equal(s.requests[2].request.frame.minutes, 180);
    s.answer(1); await drain();
    assert.equal(s.requests[3].request.frame.minutes, 120);
    s.answer(2); s.answer(3);
    assert.ok((await Promise.all(promises)).every(r => r.status === 'ready'));
});

test('cancellation rejects active and queued work and ignores late results', async () => {
    const s = source();
    const controller = new AbortController();
    const promises = [0, 60, 120].map(m => s.service.sample(point, ref(m), controller.signal));
    const settled = Promise.allSettled(promises);
    controller.abort();
    assert.ok((await settled).every(r => r.status === 'rejected'));
    assert.ok(s.requests.every(r => r.canceled));
    assert.equal(s.listeners.size, 0);
    s.answer(0); s.answer(1);
    assert.equal(s.service.cache.size, 0);
});

test('partial errors settle independently and can be retried', async () => {
    const s = source();
    const a = s.service.sample(point, ref(), new AbortController().signal);
    const b = s.service.sample(point, ref(60), new AbortController().signal);
    s.requests[0].handlers.onError([], 'provider unavailable', false);
    s.answer(1);
    assert.equal((await a).status, 'error');
    assert.equal((await b).status, 'ready');
    const retry = s.service.sample(point, ref(), new AbortController().signal); await drain(); s.answer();
    assert.equal((await retry).status, 'ready');
});

test('48-hour windows preserve irregular time spacing and full-run selection excludes unpublished steps', () => {
    const steps = [0, 60, 120, 180, 3000, 3060, 3240].map((minutes, k) => ({ minutes, validMs: initMs + minutes * 60_000, published: k < 6 }));
    assert.deepEqual(meteogramSteps(steps, 120, false).map(s => s.minutes), [120, 180, 3000]);
    assert.deepEqual(meteogramSteps(steps, 120, true).map(s => s.minutes), [0, 60, 120, 180, 3000, 3060]);
    assert.ok(pointFields(ref(15, 'gfs'), 385).every(f => !f.available));
});

test('CSV carries sample identity, converted units, status and numerical provenance', async () => {
    const s = source({ resident: true, value: () => [0] });
    const r = await s.service.sample(point, ref(), new AbortController().signal);
    const csv = pointCsv([r, { ...r, status: 'missing', raw: null }], { ...units, tempUnit: 'F' });
    assert.match(csv, /initialization_utc/);
    assert.match(csv, /2026-10-25T12:00:00.000Z/);
    assert.match(csv, /"32","°F"/);
    assert.match(csv, /"missing","bilinear"/);
    assert.match(csv, /example.test\/forecast/);
});
