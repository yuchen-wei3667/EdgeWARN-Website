import test from 'node:test';
import assert from 'node:assert/strict';
import { NexradFramePipeline, NEXRAD_PRIORITY, frameKeyOf } from '../src/components/Map/layers/nexrad/NexradFramePipeline.ts';
import { NexradGpuFrameStore } from '../src/components/Map/layers/nexrad/NexradGpuFrameStore.ts';
import { isStaleRevision } from '../src/utils/nexrad/protocol.ts';
import { nexradBudgets } from '../src/config/nexrad.ts';

class FakeWorker {
    constructor() { this.sent = []; this.onmessage = null; this.onerror = null; this.terminated = false; }
    postMessage(m) { this.sent.push(m); }
    terminate() { this.terminated = true; }
    reply(data) { this.onmessage({ data }); }
    get jobs() { return this.sent.filter((m) => m.type === 'job').map((m) => m.job); }
}
const vol = (id) => ({ id, source: 'archive', archiveKey: `k/${id}`, complete: true });
const req = (id, priority = NEXRAD_PRIORITY.preload, moment = 'REF', angle = 0.5) => ({ site: 'KTLX', volume: vol(id), moment, angle, priority });
const make = (workerCount = 1) => {
    const workers = [];
    const pipeline = new NexradFramePipeline({ workerCount, createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    return { pipeline, workers };
};
const field = (rows = 4, gates = 6, extra = {}) => ({
    moment: 'REF', cut: 1, rows, gates, wordSize: 8, scale: 2, offset: 66, firstGateMeters: 2125, gateSpacingMeters: 250,
    data: new Uint8Array(rows * gates), azimuths: new Float32Array(rows), azimuthLut: new Uint16Array(3600), elevation: 0.5, scanTimeMs: 0, complete: true, ...extra,
});
const revision = (jobId, n, provisional, extra = {}) => ({ type: 'revision', jobId, volumeId: 'v', elevationId: 0, moment: 'REF', component: provisional ? 'S' : 'D', revision: n, provisional, field: field(), ...extra });

test('one job per worker; queue runs by priority then arrival', () => {
    const { pipeline, workers } = make(1);
    pipeline.request(req('20261013-000100'), {});
    pipeline.request(req('20261013-000200', NEXRAD_PRIORITY.preload), {});
    pipeline.request(req('20261013-000300', NEXRAD_PRIORITY.shown), {});
    pipeline.request(req('20261013-000400', NEXRAD_PRIORITY.neighbour), {});
    const [w] = workers;
    assert.deepEqual(w.jobs.map((j) => j.volumeId), ['20261013-000100']);
    const order = [];
    for (let i = 0; i < 3; i++) {
        const running = w.jobs[w.jobs.length - 1];
        w.reply({ type: 'done', jobId: running.jobId, bytesRead: 1, chunksRead: 0 });
        order.push(w.jobs[w.jobs.length - 1].volumeId);
    }
    assert.deepEqual(order, ['20261013-000300', '20261013-000400', '20261013-000200']);
});

test('two workers run two jobs at once', () => {
    const { pipeline, workers } = make(2);
    pipeline.request(req('20261013-000100'), {});
    pipeline.request(req('20261013-000200'), {});
    pipeline.request(req('20261013-000300'), {});
    assert.equal(workers.length, 2);
    assert.deepEqual(workers.map((w) => w.jobs.length), [1, 1]);
    assert.equal(pipeline.pending, 3);
});

test('a request for a running or queued frame joins it and replays the revision it already has', () => {
    const { pipeline, workers } = make(1);
    const a = [];
    pipeline.request(req('20261013-000100'), { onRevision: (r) => a.push(['a', r.revision]) });
    const job = workers[0].jobs[0];
    workers[0].reply(revision(job.jobId, 1, true));
    const b = [];
    pipeline.request(req('20261013-000100'), { onRevision: (r) => b.push(['b', r.revision]) });
    assert.equal(workers[0].jobs.length, 1);
    assert.deepEqual(b, [['b', 1]]);
    workers[0].reply(revision(job.jobId, 2, false));
    assert.deepEqual(a, [['a', 1], ['a', 2]]);
    assert.deepEqual(b, [['b', 1], ['b', 2]]);
});

test('a stale S revision after D is dropped; progress and done are routed', () => {
    const { pipeline, workers } = make(1);
    const seen = [];
    let done = null;
    pipeline.request(req('20261013-000100'), { onRevision: (r) => seen.push(r.revision), onProgress: (p) => seen.push('p' + p.fraction), onDone: (s) => { done = s; } });
    const job = workers[0].jobs[0];
    workers[0].reply(revision(job.jobId, 2, false));
    workers[0].reply(revision(job.jobId, 1, true));
    workers[0].reply({ type: 'progress', jobId: job.jobId, volumeId: 'v', elevationId: 0, cut: 2, component: 'D', angle: 0.5, fraction: 0.5 });
    workers[0].reply({ type: 'done', jobId: job.jobId, bytesRead: 123, chunksRead: 0 });
    assert.deepEqual(seen, [2, 'p0.5']);
    assert.equal(done.bytesRead, 123);
    assert.equal(isStaleRevision(2, 1), true);
    assert.equal(isStaleRevision(undefined, 1), false);
});

test('cancelling the last subscriber cancels a running job and frees the worker', () => {
    const { pipeline, workers } = make(1);
    const s1 = pipeline.request(req('20261013-000100'), {});
    const s2 = pipeline.request(req('20261013-000100'), {});
    pipeline.request(req('20261013-000200'), {});
    s1.cancel();
    assert.equal(workers[0].sent.filter((m) => m.type === 'cancel').length, 0);
    s2.cancel();
    assert.equal(workers[0].sent.filter((m) => m.type === 'cancel').length, 1);
    assert.deepEqual(workers[0].jobs.map((j) => j.volumeId), ['20261013-000100', '20261013-000200']);
});

test('keepOnly drops queued frames nobody wants (product or angle changed)', () => {
    const { pipeline, workers } = make(1);
    pipeline.request(req('20261013-000100'), {});
    pipeline.request(req('20261013-000200'), {});
    pipeline.request(req('20261013-000300'), {});
    pipeline.keepOnly(new Set([frameKeyOf('KTLX', '20261013-000300', 'REF', 0.5)]));
    workers[0].reply({ type: 'done', jobId: workers[0].jobs[0].jobId, bytesRead: 0, chunksRead: 0 });
    assert.deepEqual(workers[0].jobs.map((j) => j.volumeId), ['20261013-000100', '20261013-000300']);
});

test('errors reach the subscriber and free the worker; volumes without a source fail at once', async () => {
    const { pipeline, workers } = make(1);
    const errors = [];
    pipeline.request(req('20261013-000100'), { onError: (m, u) => errors.push([m, u]) });
    pipeline.request(req('20261013-000200'), {});
    workers[0].reply({ type: 'error', jobId: workers[0].jobs[0].jobId, message: 'bad', unreadable: true });
    assert.deepEqual(errors, [['bad', true]]);
    assert.equal(workers[0].jobs.length, 2);
    let missing = null;
    pipeline.request({ site: 'KTLX', volume: { id: 'x', source: 'missing', complete: false }, moment: 'REF', angle: 0.5, priority: 0 }, { onError: (m) => { missing = m; } });
    await Promise.resolve();
    assert.match(missing, /no data source/);
});

test('dispose ends workers', () => {
    const { pipeline, workers } = make(2);
    pipeline.request(req('20261013-000100'), {});
    pipeline.dispose();
    assert.equal(workers[0].terminated, true);
});

// --- GPU store
const fakeUploader = () => {
    const live = new Set();
    let n = 0;
    return { live, upload: () => { const h = ++n; live.add(h); return h; }, release: (h) => { assert.ok(live.delete(h), 'double release'); } };
};
const sized = (bytes) => field(1, bytes - 7200);

test('store: D replaces S in one step, releases the S texture, and rejects stale S', () => {
    const up = fakeUploader();
    const store = new NexradGpuFrameStore({ budgetBytes: 1e9, uploader: up });
    assert.equal(store.put('a', 0, 1, true, field(720, 1832)).accepted, true);
    const s = store.peek('a');
    assert.equal(s.provisional, true);
    assert.equal(store.put('a', 0, 2, false, field(720, 1192)).accepted, true);
    assert.equal(up.live.size, 1);
    assert.equal(store.peek('a').field.gates, 1192);
    assert.equal(store.peek('a').provisional, false);
    assert.equal(store.put('a', 0, 1, true, field(720, 1832)).accepted, false);
    assert.equal(up.live.size, 1);
    assert.equal(store.bytes, 720 * 1192 + 7200);
});

test('store: byte budget evicts least recently used, never pinned or shown frames', () => {
    const up = fakeUploader();
    const store = new NexradGpuFrameStore({ budgetBytes: 30_000, uploader: up });
    store.setShown('c');
    for (const k of ['a', 'b', 'c']) store.put(k, 0, 1, false, sized(10_000));
    store.pin(['a']);
    store.get('b');
    const result = store.put('d', 0, 1, false, sized(10_000));
    assert.deepEqual(result.evicted, ['b']);
    assert.ok(!result.evicted.includes('a'));
    assert.ok(!result.evicted.includes('c'));
    assert.ok(store.bytes <= 30_000);
    assert.equal(up.live.size, store.size);
});

test('store: only the shown frame keeps a CPU copy', () => {
    const up = fakeUploader();
    const store = new NexradGpuFrameStore({ budgetBytes: 1e9, uploader: up });
    store.setShown('a');
    store.put('a', 0, 1, false, field());
    store.put('b', 0, 1, false, field());
    assert.ok(store.peek('a').cpu);
    assert.equal(store.peek('b').cpu, null);
    assert.equal(store.setShown('b'), false);
    assert.equal(store.peek('a').cpu, null);
    store.attachCpu('b', field());
    assert.ok(store.peek('b').cpu);
});

test('store: 30 final DBZH frames fit the desktop budget; provisional S frames are evicted before pinned ones', () => {
    const budget = nexradBudgets(false).gpuFrameBytes;
    const up = fakeUploader();
    const store = new NexradGpuFrameStore({ budgetBytes: budget, uploader: up });
    for (let i = 0; i < 30; i++) store.put(`f${i}`, 0, 2, false, field(720, 1192));
    assert.equal(store.size, 30);
    assert.ok(store.bytes < budget);
    const phone = nexradBudgets(true);
    const small = new NexradGpuFrameStore({ budgetBytes: phone.gpuFrameBytes, uploader: fakeUploader() });
    for (let i = 0; i < 20; i++) small.put(`s${i}`, 0, 1, true, field(720, 1832));
    assert.ok(small.bytes <= phone.gpuFrameBytes);
    assert.ok(small.size < 20);
});

const level3Vol = (id, extra = {}) => ({ id, source: 'level3', complete: true, ...extra });

test('a Level III volume is read from Level III for the moments it carries, Level II for the rest', () => {
    const { pipeline, workers } = make(1);
    const volume = level3Vol('20261013-000100', { archiveKey: 'k/a' });
    pipeline.request({ site: 'KTLX', volume, moment: 'VEL', angle: 0.5, priority: NEXRAD_PRIORITY.shown }, {});
    pipeline.request({ site: 'KTLX', volume, moment: 'SW', angle: 0.5, priority: NEXRAD_PRIORITY.shown }, {});
    workers[0].reply({ type: 'done', jobId: workers[0].jobs[0].jobId, bytesRead: 1, chunksRead: 0 });
    assert.deepEqual(workers[0].jobs.map((j) => j.source), [{ kind: 'level3' }, { kind: 'archive', key: 'k/a' }]);
});

test('a Level III volume with no Level II file or chunks fails SW and PHI as unreadable', () => {
    const { pipeline } = make(1);
    const errors = [];
    pipeline.request({ site: 'KTLX', volume: level3Vol('20261013-000100'), moment: 'PHI', angle: 0.5, priority: NEXRAD_PRIORITY.shown }, { onError: (m, unreadable) => errors.push([m, unreadable]) });
    return Promise.resolve().then(() => assert.deepEqual(errors, [['This volume has no data source', true]]));
});

test('the all-elevations job on a Level III volume reads its Level II file, else its chunks', () => {
    const { pipeline, workers } = make(2);
    pipeline.requestVolume({ site: 'KTLX', volume: level3Vol('20261013-000100', { archiveKey: 'k/a', chunkId: 4, chunks: [] }), moments: ['REF'], priority: NEXRAD_PRIORITY.shown }, {});
    pipeline.requestVolume({ site: 'KTLX', volume: level3Vol('20261013-000200', { chunkId: 5, chunks: [] }), moments: ['REF'], priority: NEXRAD_PRIORITY.shown }, {});
    assert.deepEqual(workers.flatMap((w) => w.jobs).map((j) => j.source.kind), ['archive', 'chunks']);
});

test('Level III frames are keyed apart from Level II ones, so a volume that finishes is read again', () => {
    assert.equal(frameKeyOf('KTLX', 'v', 'VEL', 0.5), 'KTLX|v|VEL|0.50');
    assert.equal(frameKeyOf('KTLX', 'v', 'VEL', 0.5, true), 'KTLX|v|VEL|0.50|L3');
    const { pipeline, workers } = make(2);
    const handlers = {};
    pipeline.request({ site: 'KTLX', volume: { id: 'v', source: 'chunks', chunkId: 4, chunks: [], complete: true }, moment: 'VEL', angle: 0.5, priority: NEXRAD_PRIORITY.shown }, handlers);
    pipeline.request({ site: 'KTLX', volume: level3Vol('v'), moment: 'VEL', angle: 0.5, priority: NEXRAD_PRIORITY.shown }, handlers);
    assert.deepEqual(workers.flatMap((w) => w.jobs).map((j) => j.source.kind), ['chunks', 'level3']);
});

test('budgets: phones get one worker and smaller caches', () => {
    assert.equal(nexradBudgets(true).workers, 1);
    assert.equal(nexradBudgets(false, 8).workers, 2);
    assert.equal(nexradBudgets(false, 2).workers, 1);
    assert.ok(nexradBudgets(true).gpuFrameBytes < nexradBudgets(false).gpuFrameBytes);
});
