import test from 'node:test';
import assert from 'node:assert/strict';
import { VolumeDataClient } from '../src/components/Map/layers/mrmsVolume/VolumeDataClient.ts';
import { MrmsJobRunner } from '../src/utils/mrms/jobRunner.ts';
import { MrmsHttpError } from '@edgewarn/web-utils/mrms';
import { rectCols, rectRows } from '@edgewarn/web-utils/mrms';
import { buildPngGrib, chunkedStream, seededValues } from './fixtures/mrms/grib2-builder.mjs';

class FakeWorker {
    constructor(all) { this.sent = []; this.terminated = false; this.onmessage = null; this.onerror = null; all.push(this); }
    postMessage(m) { this.sent.push(m); }
    terminate() { this.terminated = true; }
    reply(m) { this.onmessage?.({ data: m }); }
}

function harness(extra = {}) {
    const workers = [];
    const timers = [];
    const client = new VolumeDataClient({
        createWorker: () => new FakeWorker(workers),
        setTimer: (cb, ms) => { const t = { cb, ms, cleared: false }; timers.push(t); return t; },
        clearTimer: (t) => { t.cleared = true; },
        retryDelayMs: 0,
        ...extra,
    });
    const jobs = () => workers.flatMap((w) => w.sent.filter((m) => m.type === 'window').map((m) => ({ w, m }))).sort((a, b) => a.m.jobId - b.m.jobId);
    const cancels = () => workers.flatMap((w) => w.sent.filter((m) => m.type === 'cancel'));
    const finish = ({ w, m }) => {
        const n = (m.rows[1] - m.rows[0] + 1) * (m.cols[1] - m.cols[0] + 1);
        w.reply({ type: 'window', jobId: m.jobId, grid: {}, rows: m.rows, cols: m.cols, data: new Float32Array(n).fill(m.jobId).buffer });
        w.reply({ type: 'done', jobId: m.jobId, rowsRead: 0, bytesRead: 0, ms: 0, fromCache: false });
    };
    return { client, workers, timers, jobs, cancels, finish };
}

/** Finish one running job (not matching `skip`) so a queued retry gets a free slot. */
const freeSlot = (h, skip) => {
    const job = h.jobs().find(({ m }) => !m.finished && !m.failed && !m.url.includes(skip));
    job.m.finished = true;
    h.finish(job);
};

const rect = (r0, c0, size = 40) => ({ r0, r1: r0 + size - 1, c0, c1: c0 + size - 1 });
const req = (over = {}) => ({
    field: 'reflectivity', scan: '20261012-200037', needed: rect(1010, 3010, 20), padded: rect(1000, 3000, 40),
    owner: 'line', generation: 1, ...over,
});
const levelKm = (region, jobUrl) => region.levels.find((l) => jobUrl.includes(l.productId + '_')).levelKm;

test('requests the coarse levels first and keeps at most six downloads in flight', () => {
    const h = harness();
    const region = h.client.request(req());
    const first = h.jobs();
    assert.equal(first.length, 6);
    assert.equal(h.workers.length, 2);
    assert.deepEqual(first.map(({ m }) => levelKm(region, m.url)), [0.5, 3, 6, 10, 14, 19]);
    assert.ok(h.workers.every((w) => w.sent.length === 3));
    // finishing one starts the next, never exceeding six
    h.finish(first[0]);
    assert.equal(h.jobs().length, 7);
    assert.equal(h.client.inFlight, 6);
    assert.equal(h.client.stats.peakInFlight, 6);
    assert.equal(region.loaded, 1);
    assert.equal(region.levels.length, 33);
});

test('a window job carries the region rows, columns and the level sentinels', () => {
    const h = harness();
    h.client.request(req());
    const { m } = h.jobs()[0];
    assert.deepEqual(m.rows, [1000, 1039]);
    assert.deepEqual(m.cols, [3000, 3039]);
    assert.ok(m.sentinels.includes(-99));
    assert.match(m.url, /\/CONUS\/MergedReflectivityQC_00\.50\/20261012\/MRMS_MergedReflectivityQC_00\.50_20261012-200037\.grib2\.gz$/);
});

test('loads all 33 levels, stores the data and marks the region done', () => {
    const h = harness();
    const region = h.client.request(req());
    for (let safety = 0; safety < 100 && !region.done; safety++) {
        const pending = h.jobs().filter(({ m }) => !m.finished);
        for (const job of pending) { job.m.finished = true; h.finish(job); }
    }
    assert.equal(region.done, true);
    assert.equal(region.loaded, 33);
    assert.equal(h.jobs().length, 33);
    assert.equal(region.data[0].length, rectRows(region.rect) * rectCols(region.rect));
});

test('a redraw inside the loaded region makes no new jobs; one outside starts a new region', () => {
    const h = harness();
    const region = h.client.request(req());
    const before = h.jobs().length;
    const again = h.client.request(req({ needed: rect(1005, 3005, 30), generation: 2 }));
    assert.equal(again, region);
    assert.equal(h.jobs().length, before);
    const other = h.client.request(req({ needed: rect(1300, 3300, 20), padded: rect(1290, 3290, 40), generation: 3 }));
    assert.notEqual(other, region);
    assert.ok(h.jobs().length > before);
});

test('a newer request of the same owner cancels stale jobs and drops the old region', () => {
    const h = harness();
    const old = h.client.request(req());
    const running = h.jobs().map(({ m }) => m.jobId);
    h.client.request(req({ needed: rect(1300, 3300, 20), padded: rect(1290, 3290, 40), generation: 2 }));
    assert.equal(old.cancelled, true);
    assert.deepEqual(h.cancels().map((c) => c.jobId).sort(), [...running].sort());
    // late answers for cancelled jobs are ignored
    h.finish(h.jobs()[0]);
    assert.equal(old.loaded, 0);
    // a different owner is left alone
    const box = h.client.request(req({ owner: 'box', generation: 1, field: 'zdr' }));
    assert.equal(box.cancelled, false);
});

test('regions of different owners and fields load side by side', () => {
    const h = harness();
    const a = h.client.request(req());
    const b = h.client.request(req({ owner: 'box', field: 'zdr' }));
    assert.equal(a.cancelled, false);
    assert.equal(b.cancelled, false);
    assert.equal(h.client.inFlight, 6);
});

test('the least recently used region is evicted when the cache budget is exceeded', () => {
    const perRegion = 33 * 40 * 40 * 4;
    const h = harness({ cacheBytes: perRegion * 2 + 1 });
    const complete = (region) => {
        for (let safety = 0; safety < 200 && !region.done; safety++) {
            for (const job of h.jobs().filter(({ m }) => !m.finished)) { job.m.finished = true; h.finish(job); }
        }
    };
    const a = h.client.request(req({ owner: 'a', needed: rect(1010, 3010, 20), padded: rect(1000, 3000, 40) }));
    complete(a);
    const b = h.client.request(req({ owner: 'b', needed: rect(1310, 3310, 20), padded: rect(1300, 3300, 40) }));
    complete(b);
    assert.equal(h.client.regionCount, 2);
    // touch a so b is the oldest
    assert.equal(h.client.find('reflectivity', a.scan, rect(1010, 3010, 20)), a);
    const c = h.client.request(req({ owner: 'c', needed: rect(1610, 3610, 20), padded: rect(1600, 3600, 40) }));
    complete(c);
    assert.ok(h.client.cachedBytes <= perRegion * 2 + 1);
    assert.equal(b.cancelled, true);
    assert.equal(a.cancelled, false);
    assert.equal(h.client.find('reflectivity', b.scan, rect(1310, 3310, 20)), null);
});

test('a 404 falls back to the level\'s own stamp, and a level with no file is marked missing', async () => {
    const asked = [];
    const h = harness({
        resolveLevelStamp: async (productId) => { asked.push(productId); return productId.endsWith('_05.00') ? '20261012-200046' : null; },
    });
    const region = h.client.request(req({ field: 'zdr', scan: '20261012-200040' }));
    const idx = (km) => region.levels.findIndex((l) => l.levelKm === km);
    const fail404 = (job) => { job.m.failed = true; job.w.reply({ type: 'error', jobId: job.m.jobId, message: 'MRMS request failed: HTTP 404 for u', retryable: false }); };
    const anchor = h.jobs().find(({ m }) => m.url.includes('_00.50_'));
    anchor.m.finished = true;
    h.finish(anchor);
    // level 3 km: 404 and no other stamp → missing
    fail404(h.jobs().find(({ m }) => m.url.includes('_03.00_')));
    await new Promise((r) => setImmediate(r));
    assert.equal(region.missing[idx(3)], true);
    // drive until 5 km is requested, fail it, expect a retry with the new stamp
    for (let i = 0; i < 40 && !h.jobs().some(({ m }) => m.url.includes('_05.00_')); i++) {
        for (const job of h.jobs().filter(({ m }) => !m.finished && !m.failed && !m.url.includes('_05.00_'))) { job.m.finished = true; h.finish(job); }
    }
    const five = h.jobs().find(({ m }) => m.url.includes('_05.00_'));
    fail404(five);
    await new Promise((r) => setImmediate(r));
    freeSlot(h, '_05.00_');
    const retry = h.jobs().filter(({ m }) => m.url.includes('_05.00_'));
    assert.equal(retry.length, 2);
    assert.match(retry[1].m.url, /20261012-200046/);
    assert.deepEqual(asked.sort(), ['MergedZdr_03.00', 'MergedZdr_05.00']);
});

test('a retryable error is tried again, then the level is marked failed', async () => {
    const h = harness();
    const region = h.client.request(req());
    const job = () => h.jobs().filter(({ m }) => m.url.includes('_00.50_'));
    for (let attempt = 0; attempt < 3; attempt++) {
        const j = job().at(-1);
        j.m.failed = true;
        j.w.reply({ type: 'error', jobId: j.m.jobId, message: 'network', retryable: true });
        await new Promise((r) => setImmediate(r));
        h.timers.filter((t) => !t.cleared && t.ms === 0).forEach((t) => { t.cleared = true; t.cb(); });
        if (attempt < 2) freeSlot(h, '_00.50_');
    }
    assert.equal(job().length, 3);
    assert.equal(region.missing[0], true);
    assert.equal(region.failed, 1);
    assert.equal(region.error, 'network');
});

test('workers start lazily and are terminated after the window has been closed for a minute', () => {
    const h = harness();
    assert.equal(h.workers.length, 0);
    h.client.request(req());
    assert.equal(h.workers.length, 2);
    h.client.release();
    assert.equal(h.client.inFlight, 0);
    assert.equal(h.client.regionCount, 0);
    assert.ok(h.workers.every((w) => w.sent.some((m) => m.type === 'cancel')));
    const idle = h.timers.at(-1);
    assert.equal(idle.ms, 60_000);
    assert.equal(h.workers.some((w) => w.terminated), false);
    idle.cb();
    assert.ok(h.workers.every((w) => w.terminated));
    assert.equal(h.client.workerCount, 0);
});

test('reopening before the idle delay keeps the workers', () => {
    const h = harness();
    h.client.request(req());
    h.client.release();
    const idle = h.timers.at(-1);
    h.client.request(req({ generation: 5 }));
    assert.equal(idle.cleared, true);
    assert.equal(h.workers.length, 2);
    assert.equal(h.workers.some((w) => w.terminated), false);
});

test('the runner answers a window job with the rectangle, then done, and stops the download early', async () => {
    const ni = 300, nj = 1600;
    const values = seededValues(ni * nj, 16, 8);
    const file = buildPngGrib({ values, ni, nj, R: -1000, grid: { lat1: 54.995, lon1: 230.005, di: 0.01, dj: 0.01, lat2: 39, lon2: 233 } });
    const posted = [];
    let opened = null;
    const runner = new MrmsJobRunner({
        post: (m, t) => posted.push({ m, t }),
        open: async () => { opened = chunkedStream(file, 4096); return { body: opened.stream, fromCache: false }; },
        windowGrid: null,
    });
    await runner.handle({ type: 'window', jobId: 9, url: 'u', rows: [50, 59], cols: [20, 44], sentinels: [-999] });
    assert.deepEqual(posted.map((p) => p.m.type), ['window', 'done']);
    const { m, t } = posted[0];
    assert.equal(m.jobId, 9);
    assert.deepEqual(m.rows, [50, 59]);
    assert.equal(m.grid.ni, ni);
    assert.equal(t[0], m.data, 'the buffer is transferred');
    const data = new Float32Array(m.data);
    assert.equal(data.length, 10 * 25);
    assert.ok(Math.abs(data[0] - (values[50 * ni + 20] - 1000)) < 1e-3);
    assert.equal(opened.state.cancelled, true);
    assert.ok(opened.state.bytesDelivered < file.length / 4);
    assert.equal(runner.activeJobs, 0);
});

test('the runner rejects a grid that is not the CONUS mosaic grid, and reports a missing file as not retryable', async () => {
    const file = buildPngGrib({ values: new Array(20 * 10).fill(5), ni: 20, nj: 10, R: 0 });
    const posted = [];
    const runner = new MrmsJobRunner({ post: (m) => posted.push(m), open: async () => ({ body: chunkedStream(file, 512).stream, fromCache: false }) });
    await runner.handle({ type: 'window', jobId: 9, url: 'u', rows: [0, 3], cols: [0, 3], sentinels: [-999] });
    assert.equal(posted[0].type, 'error');
    assert.match(posted[0].message, /grid differs/i);
    assert.equal(posted[0].retryable, false);

    const missing = new MrmsJobRunner({ post: (m) => posted.push(m), open: async (url) => { throw new MrmsHttpError(404, url); } });
    await missing.handle({ type: 'window', jobId: 10, url: 'gone', rows: [0, 3], cols: [0, 3], sentinels: [] });
    assert.match(posted.at(-1).message, /HTTP 404/);
    assert.equal(posted.at(-1).retryable, false);
});

test('a cancelled window job gets no reply', async () => {
    const file = buildPngGrib({ values: seededValues(300 * 1600, 16, 2), ni: 300, nj: 1600, R: 0 });
    const posted = [];
    const runner = new MrmsJobRunner({
        post: (m) => posted.push(m),
        open: async (_url, { signal }) => {
            const { stream } = chunkedStream(file, 2048);
            signal.addEventListener('abort', () => stream.cancel().catch(() => {}));
            return { body: stream, fromCache: false };
        },
        windowGrid: null,
    });
    const run = runner.handle({ type: 'window', jobId: 4, url: 'u', rows: [0, 1500], cols: [0, 10], sentinels: [] });
    await runner.handle({ type: 'cancel', jobId: 4 });
    await run;
    assert.deepEqual(posted, []);
});
