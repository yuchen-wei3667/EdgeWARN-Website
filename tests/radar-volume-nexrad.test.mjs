import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runNexradJob } from '../src/utils/nexrad/jobRunner.ts';
import { NexradFramePipeline, NEXRAD_PRIORITY, volumeKeyOf } from '../src/components/Map/layers/nexrad/NexradFramePipeline.ts';
import { boxRangeFrom, buildSweeps, cropField, lineRangeFrom, padBand, bandCovers, polarColumn, polarProfile, polarValueAt, rangeVerdict } from '@edgewarn/web-utils/nexrad';
import { StationVolumeStore, sessionKey } from '../src/components/Map/layers/radarVolume/StationVolumeStore.ts';
import { destination } from '../src/utils/helpers/geo.ts';

const synthetic = new Uint8Array(readFileSync(new URL('./fixtures/nexrad/synthetic.ar2v', import.meta.url)));

async function runJob(job) {
    const messages = [];
    const fetcher = async () => new Response(synthetic.slice(), { status: 200 });
    await runNexradJob(job, { fetcher, signal: new AbortController().signal, post: (m) => messages.push(m) });
    return messages;
}
const volumeJob = (moments) => ({
    jobId: 1, site: 'KTLX', volumeId: '20261013-000000', source: { kind: 'archive', key: 'k' }, moments,
    elevation: { id: 0 }, allElevations: true,
});

test('a volume job reads every elevation that carries the moments', async () => {
    const messages = await runJob(volumeJob(['REF']));
    const revisions = messages.filter((m) => m.type === 'revision');
    const ids = [...new Set(revisions.map((r) => r.elevationId))];
    assert.ok(ids.length > 2 && ids[0] === 0 && ids[1] === 1, `every elevation of the fixture, got ${ids}`);
    assert.deepEqual(revisions.filter((r) => r.elevationId === 0).map((r) => [r.component, r.revision]), [['S', 1], ['D', 2]]);
    assert.equal(messages.find((m) => m.type === 'vcp').selected, null);
    assert.equal(messages.at(-1).type, 'done');
});

test('a volume job asks only for moments an elevation has, and fails when none has them', async () => {
    const messages = await runJob(volumeJob(['ZDR', 'REF']));
    const zdr = messages.filter((m) => m.type === 'revision' && m.moment === 'ZDR');
    assert.ok(zdr.length >= 1);
    const missing = await runJob(volumeJob(['CFP2']));
    assert.equal(missing.at(-1).type, 'error');
});

class FakeWorker {
    constructor() { this.sent = []; this.onmessage = null; this.onerror = null; }
    postMessage(m) { this.sent.push(m); }
    terminate() {}
    reply(data) { this.onmessage({ data }); }
    get jobs() { return this.sent.filter((m) => m.type === 'job').map((m) => m.job); }
}
const vol = (id) => ({ id, source: 'archive', archiveKey: `k/${id}`, complete: true });
const makePipeline = () => {
    const workers = [];
    const pipeline = new NexradFramePipeline({ workerCount: 1, createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    return { pipeline, workers };
};
const field = (extra = {}) => ({
    moment: 'REF', cut: 1, rows: 4, gates: 6, wordSize: 8, scale: 2, offset: 66, firstGateMeters: 2125, gateSpacingMeters: 250,
    data: new Uint8Array(24), azimuths: new Float32Array(4), azimuthLut: new Uint16Array(3600), elevation: 0.5, scanTimeMs: 0, complete: true, ...extra,
});

test('requestVolume queues one all-elevations job, shares it and replays what arrived', () => {
    const { pipeline, workers } = makePipeline();
    const got = [];
    pipeline.requestVolume({ site: 'KTLX', volume: vol('20261013-000100'), moments: ['ZDR', 'REF'], priority: NEXRAD_PRIORITY.shown }, { onRevision: (r) => got.push(['a', r.elevationId]) });
    const job = workers[0].jobs[0];
    assert.equal(job.allElevations, true);
    assert.deepEqual(job.moments, ['ZDR', 'REF']);
    workers[0].reply({ type: 'revision', jobId: job.jobId, volumeId: 'v', elevationId: 2, moment: 'REF', component: 'S', revision: 1, provisional: false, field: field() });
    pipeline.requestVolume({ site: 'KTLX', volume: vol('20261013-000100'), moments: ['REF', 'ZDR'], priority: NEXRAD_PRIORITY.shown }, { onRevision: (r) => got.push(['b', r.elevationId]) });
    assert.deepEqual(got, [['a', 2], ['b', 2]]);
    assert.equal(workers[0].jobs.length, 1);
    assert.equal(volumeKeyOf('KTLX', 'v', ['ZDR', 'REF']), volumeKeyOf('KTLX', 'v', ['REF', 'ZDR']));
});

// A radar at (35, -97) with one flat sweep: code = 100 within the first 60 gates of every azimuth, elevation as given.
const SITE = { lat: 35, lon: -97, elevationMeters: 300 };
function sweep(elevation, code, extra = {}) {
    const rows = 360, gates = 400;
    const data = new Uint8Array(rows * gates).fill(code);
    const azimuths = Float32Array.from({ length: rows }, (_, i) => i);
    const azimuthLut = new Uint16Array(3600);
    for (let bin = 0; bin < 3600; bin++) azimuthLut[bin] = Math.min(rows - 1, Math.round(bin / 10)) % rows;
    return { elevationId: 0, field: field({ rows, gates, data, azimuths, azimuthLut, elevation, scale: 2, offset: 66, firstGateMeters: 2125, gateSpacingMeters: 250, cut: 1, ...extra }) };
}

test('buildSweeps orders by elevation, keeps the newer scan of a repeated elevation and drops empty cuts', () => {
    const a = { ...sweep(2.4, 100), elevationId: 3 }, b = { ...sweep(0.5, 100, { cut: 1 }), elevationId: 0 };
    const repeat = { ...sweep(0.52, 100, { cut: 5 }), elevationId: 4 }, empty = { ...sweep(4, 100, { rows: 0 }), elevationId: 5 };
    const sweeps = buildSweeps([a, repeat, empty, b]);
    assert.deepEqual(sweeps.map((s) => s.elevationId), [4, 3]);
});

test('a column reads the gate under each beam and the value follows height', () => {
    // Codes 100 and 140 -> (code - 66) / 2 = 17 and 37 dBZ.
    const sweeps = buildSweeps([{ ...sweep(0.5, 100), elevationId: 0 }, { ...sweep(2.0, 140), elevationId: 1 }]);
    const point = destination({ lat: SITE.lat, lng: SITE.lon }, 40_000, 90);
    const column = polarColumn(sweeps, SITE, point.lat, point.lng);
    assert.equal(column.count, 2);
    assert.ok(column.heightsKm[0] < column.heightsKm[1]);
    assert.equal(column.values[0], 17);
    assert.equal(column.values[1], 37);
    const mid = (column.heightsKm[0] + column.heightsKm[1]) / 2;
    assert.ok(Math.abs(polarValueAt(column, mid) - 27) < 1e-6);
    assert.equal(polarValueAt(column, column.heightsKm[0]), 17);
    assert.ok(Number.isNaN(polarValueAt(column, column.heightsKm[1] + 5)), 'above the top beam there is nothing');
    assert.ok(Number.isNaN(polarValueAt(column, column.heightsKm[0] - 5)), 'below the lowest beam there is nothing');
});

test('beyond the last gate and in the unscanned azimuths a beam has no value', () => {
    const sweeps = buildSweeps([{ ...sweep(0.5, 100), elevationId: 0 }]);
    // 400 gates * 250 m + 2125 m is about 102 km of slant range.
    const far = destination({ lat: SITE.lat, lng: SITE.lon }, 150_000, 45);
    assert.ok(Number.isNaN(polarColumn(sweeps, SITE, far.lat, far.lng).values[0]));
    const codes0 = sweeps[0].field.data.fill(1); // range folded or below threshold
    assert.ok(codes0.length > 0);
    const near = destination({ lat: SITE.lat, lng: SITE.lon }, 30_000, 10);
    assert.ok(Number.isNaN(polarColumn(sweeps, SITE, near.lat, near.lng).values[0]));
});

test('a profile line reads columns straight from the sweeps', () => {
    const sweeps = buildSweeps([{ ...sweep(0.5, 100), elevationId: 0 }]);
    const a = destination({ lat: SITE.lat, lng: SITE.lon }, 20_000, 90), b = destination({ lat: SITE.lat, lng: SITE.lon }, 60_000, 90);
    const columns = polarProfile(sweeps, SITE, a, b, 10);
    assert.equal(columns.length, 10);
    assert.ok(columns.every((c) => c.values[0] === 17));
    assert.ok(columns[9].heightsKm[0] > columns[0].heightsKm[0], 'the beam climbs with range');
});

test('range verdicts: inside, partly past the limit, and wholly out of range', () => {
    const limit = 300_000;
    const at = (m, bearing = 90) => destination({ lat: SITE.lat, lng: SITE.lon }, m, bearing);
    const near = lineRangeFrom(SITE, at(50_000), at(100_000));
    assert.ok(Math.abs(near.nearM - 50_000) < 600 && Math.abs(near.farM - 100_000) < 600);
    assert.equal(rangeVerdict(near, limit), 'inside');
    assert.equal(rangeVerdict(lineRangeFrom(SITE, at(250_000), at(350_000)), limit), 'partial');
    assert.equal(rangeVerdict(lineRangeFrom(SITE, at(320_000), at(400_000)), limit), 'outside');
    const east = at(330_000), far = at(420_000);
    assert.equal(rangeVerdict(boxRangeFrom(SITE, { west: east.lng, east: far.lng, south: SITE.lat - 0.3, north: SITE.lat + 0.3 }), limit), 'outside');
    // A box around the station is as near as it gets.
    const around = boxRangeFrom(SITE, { west: SITE.lon - 0.1, east: SITE.lon + 0.1, south: SITE.lat - 0.1, north: SITE.lat + 0.1 });
    assert.equal(around.nearM, 0);
    assert.equal(rangeVerdict(around, limit), 'inside');
});

test('cropping keeps the gates a band can use and reads the same values from them', () => {
    const full = buildSweeps([{ ...sweep(0.5, 100), elevationId: 0 }, { ...sweep(19.5, 140), elevationId: 1 }]);
    const band = { nearM: 30_000, farM: 70_000 };
    const cropped = full.map((s) => ({ ...s, field: cropField(s.field, band, SITE.elevationMeters, 20.5, 2000) }));
    assert.ok(cropped[0].field.gates < full[0].field.gates && cropped[0].field.data.length === cropped[0].field.rows * cropped[0].field.gates);
    // A 19.5 degree beam leaves the scene (20.5 km) near 58 km of ground range: its gates stop there, inside the band.
    const steep = cropped[1].field;
    const lastSlant = steep.firstGateMeters + (steep.gates - 1) * steep.gateSpacingMeters;
    assert.ok(lastSlant < 70_000 && lastSlant > 55_000, `last kept gate at ${lastSlant} m`);
    for (const distance of [32_000, 50_000, 68_000]) {
        const p = destination({ lat: SITE.lat, lng: SITE.lon }, distance, 135);
        assert.equal(polarColumn(cropped, SITE, p.lat, p.lng).values[0], polarColumn(full, SITE, p.lat, p.lng).values[0]);
    }
    assert.equal(cropField(full[0].field, { nearM: 0, farM: 1e6 }, 0, 100, 0), full[0].field, 'nothing to crop returns the same field');
    assert.equal(cropped[0].field.data.length < full[0].field.data.length / 2, true);
});

test('bands pad the shapes\' span, stay inside the radar and are covered by a wider one', () => {
    const band = padBand([{ nearM: 100_000, farM: 140_000 }], 300_000, 0.25);
    assert.deepEqual([band.nearM, band.farM], [90_000, 150_000]);
    assert.equal(padBand([{ nearM: 10_000, farM: 290_000 }], 300_000, 0.25).farM, 300_000);
    assert.equal(padBand([{ nearM: 5_000, farM: 20_000 }], 300_000, 0.25).nearM, 1250);
    assert.ok(bandCovers(band, { nearM: 95_000, farM: 145_000 }));
    assert.ok(!bandCovers(band, { nearM: 80_000, farM: 145_000 }));
});

// The store, with a fake pipeline that hands out its handlers.
function storeWith() {
    const subscriptions = [];
    const pipeline = {
        requestVolume: (request, handlers) => {
            const sub = { request, handlers, cancelled: false, cancel() { this.cancelled = true; } };
            subscriptions.push(sub);
            return sub;
        },
    };
    const timers = [];
    let now = 0;
    let acquired = 0, released = 0;
    const store = new StationVolumeStore({
        acquire: () => { acquired++; return pipeline; }, release: () => { released++; },
        now: () => now, setTimer: (cb, ms) => { const t = { cb, ms }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; },
    });
    return { store, subscriptions, timers, advance: (ms) => { now += ms; }, counts: () => ({ acquired, released }) };
}
const BAND = { nearM: 0, farM: 300_000 };
const revisionOf = (elevationId, elevation, moment = 'REF') => ({ type: 'revision', elevationId, moment, component: 'S', revision: 1, provisional: false, field: field({ moment, elevation, cut: elevationId + 1 }) });

test('store: elevations are kept as decoded, change notices are throttled and the end goes out at once', () => {
    const { store, subscriptions, timers, advance } = storeWith();
    const seen = [];
    store.subscribe((s) => seen.push(s.version));
    const session = store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], BAND);
    const handlers = subscriptions[0].handlers;
    advance(2000);
    handlers.onVcp({ elevations: [{ moments: ['REF'] }, { moments: ['REF'] }] });
    handlers.onRevision(revisionOf(0, 0.5));
    assert.deepEqual(seen, [1], 'the first elevation is announced at once');
    handlers.onRevision(revisionOf(1, 1.5));
    assert.deepEqual(seen, [1], 'the second waits for the refresh interval');
    assert.equal(timers.length, 1);
    assert.equal(session.detail, 'Reading elevation 2 of 2');
    handlers.onDone({});
    assert.deepEqual(seen, [1, 2]);
    assert.equal(session.done, true);
    assert.deepEqual(session.sweeps('REF').map((s) => s.field.elevation), [0.5, 1.5]);
    assert.equal(session.sweeps('REF'), session.sweeps('REF'), 'the same array until something changes');
});

test('store: a kept volume is reused, a different one cancels the download still running', () => {
    const { store, subscriptions, counts } = storeWith();
    const first = store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], BAND);
    subscriptions[0].handlers.onDone({});
    assert.equal(store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], BAND), first);
    assert.equal(subscriptions.length, 1);
    // Dual-pol needs more moments than the kept volume holds: a new download.
    const dual = store.open('KTLX', SITE, vol('20261013-000100'), ['ZDR', 'REF'], BAND);
    assert.notEqual(dual, first);
    assert.equal(dual.key, sessionKey('KTLX', '20261013-000100', ['REF', 'ZDR'], BAND));
    // Moving on to another volume cancels the one still arriving.
    store.open('KTLX', SITE, vol('20261013-000500'), ['REF'], BAND);
    assert.equal(subscriptions[1].cancelled, true);
    assert.equal(counts().acquired, 1);
    store.release();
    assert.equal(subscriptions[2].cancelled, true);
    assert.deepEqual(counts(), { acquired: 1, released: 1 });
    assert.equal(store.size, 0);
});

test('store: a kept volume is reused only when its band covers the new shape', () => {
    const { store, subscriptions } = storeWith();
    const first = store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], { nearM: 50_000, farM: 150_000 });
    subscriptions[0].handlers.onDone({});
    assert.equal(store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], { nearM: 60_000, farM: 140_000 }), first);
    assert.notEqual(store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], { nearM: 40_000, farM: 140_000 }), first);
});

test('store: gates outside the band are cropped as they arrive', () => {
    const { store, subscriptions } = storeWith();
    const session = store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], { nearM: 20_000, farM: 40_000 });
    const whole = sweep(0.5, 100).field;
    subscriptions[0].handlers.onRevision({ type: 'revision', elevationId: 0, moment: 'REF', component: 'S', revision: 1, provisional: false, field: whole });
    const kept = session.sweeps('REF')[0].field;
    assert.ok(kept.gates < whole.gates);
    assert.ok(session.bytes < whole.data.byteLength / 2 + whole.azimuthLut.byteLength + whole.azimuths.byteLength);
});

test('store: an error leaves the session readable and finished', () => {
    const { store, subscriptions } = storeWith();
    const session = store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], BAND);
    subscriptions[0].handlers.onError('HTTP 404', false);
    assert.equal(session.error, 'HTTP 404');
    assert.equal(session.done, true);
    // A failed session is not reused.
    assert.notEqual(store.open('KTLX', SITE, vol('20261013-000100'), ['REF'], BAND), session);
});
