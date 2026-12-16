import test from 'node:test';
import assert from 'node:assert/strict';
import { LightningClient } from '../src/utils/mrms/lightningClient.ts';
import { LIGHTNING_PRODUCTS, selectLightningCandidate } from '@edgewarn/web-utils/mrms';
import { mrmsKey } from '@edgewarn/web-utils/mrms';
import { CONUS_VOLUME_GRID } from '@edgewarn/web-utils/mrms';

const NOW = Date.UTC(2026, 9, 14, 18, 2);
const TS = '20261014-180100';
const location = { lat: 40, lon: -100 };

class Decoder extends EventTarget {
    requests = [];
    terminated = false;
    silent = false;
    failStage = null;
    postMessage(request) {
        this.requests.push(request);
        if (request.type !== 'window' || this.silent) return;
        queueMicrotask(() => {
            if (request.url.includes(this.failStage ?? 'never-fail')) {
                this.dispatchEvent(new MessageEvent('message', { data: { type: 'error', jobId: request.jobId, message: 'Decode failed' } }));
                return;
            }
            const { rows, cols } = request;
            const width = cols[1] - cols[0] + 1;
            const data = new Float32Array(width * (rows[1] - rows[0] + 1));
            const row = Math.round((CONUS_VOLUME_GRID.lat1 - location.lat) / CONUS_VOLUME_GRID.dj);
            const col = Math.round((location.lon - CONUS_VOLUME_GRID.lon1) / CONUS_VOLUME_GRID.di);
            data[(row - rows[0]) * width + col - cols[0]] = request.url.includes('Probability') ? 60 : 0.001;
            this.dispatchEvent(new MessageEvent('message', { data: { type: 'window', jobId: request.jobId, rows, cols,
                grid: { ...CONUS_VOLUME_GRID, refTime: '2026-10-14T18:01:00Z' }, data: data.buffer } }));
        });
    }
    terminate() { this.terminated = true; }
}

function listings(options = {}) {
    const requested = [];
    const fetcher = async (url, init) => {
        assert.equal(init.signal.aborted, false);
        const prefix = new URL(url).searchParams.get('prefix');
        requested.push(prefix);
        const product = LIGHTNING_PRODUCTS.find(product => prefix.includes(product.id));
        if (options.failProbability && product.stage.startsWith('probability')) throw new TypeError('Offline');
        const timestamp = options.timestamp ?? TS;
        const key = mrmsKey(product.id, timestamp);
        const body = key.startsWith(prefix) ? `<Contents><Key>${key}</Key></Contents>` : '';
        return new Response(`<ListBucketResult>${body}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    };
    return { requested, fetcher };
}

test('all four products use window requests and unchanged scans reuse decoded samples', async () => {
    const worker = new Decoder();
    const source = listings();
    const client = new LightningClient(worker, location, source.fetcher);
    try {
        const result = await client.refresh(NOW, new AbortController().signal);
        assert.equal(result.readings.length, 4);
        assert.deepEqual(result.errors, []);
        assert.equal(selectLightningCandidate(result.readings, NOW).stage, 'activity5');
        assert.equal(worker.requests.filter(request => request.type === 'window').length, 4);
        assert.ok(worker.requests.every(request => request.rows[1] - request.rows[0] < 100 && request.cols[1] - request.cols[0] < 120));
        await client.refresh(NOW + 30_000, new AbortController().signal);
        assert.equal(worker.requests.length, 4);
    } finally { client.dispose(); }
    assert.equal(worker.terminated, true);
});

test('probability listing failures do not suppress either NLDN stage', async () => {
    const worker = new Decoder();
    const client = new LightningClient(worker, location, listings({ failProbability: true }).fetcher);
    try {
        const result = await client.refresh(NOW, new AbortController().signal);
        assert.equal(result.errors.length, 2);
        assert.deepEqual(result.readings.map(reading => reading.stage).sort(), ['activity15', 'activity5']);
    } finally { client.dispose(); }
});

test('a corrupt 5-minute scan still permits fresh 15-minute observed activity', async () => {
    const worker = new Decoder();
    worker.failStage = 'NLDN_CG_005min';
    const client = new LightningClient(worker, location, listings().fetcher);
    try {
        const result = await client.refresh(NOW, new AbortController().signal);
        assert.equal(result.errors.length, 1);
        assert.equal(selectLightningCandidate(result.readings, NOW).stage, 'activity15');
    } finally { client.dispose(); }
});

test('fresh cached evidence survives partial failure but expires by source time', async () => {
    const worker = new Decoder();
    let online = true;
    const source = listings();
    const client = new LightningClient(worker, location, (...args) => {
        if (!online) return Promise.reject(new TypeError('Offline'));
        return source.fetcher(...args);
    });
    try {
        await client.refresh(NOW, new AbortController().signal);
        online = false;
        assert.equal((await client.refresh(NOW + 30_000, new AbortController().signal)).readings.length, 4);
        const expired = await client.refresh(NOW + 7 * 60_000, new AbortController().signal);
        assert.deepEqual(expired.readings, []);
        assert.equal(expired.errors.length, 4);
    } finally { client.dispose(); }
});

test('hour-boundary listing finds the previous hour without accepting stale scans', async () => {
    const worker = new Decoder();
    const source = listings({ timestamp: '20261014-175959' });
    const client = new LightningClient(worker, location, source.fetcher);
    try {
        const result = await client.refresh(NOW, new AbortController().signal);
        assert.equal(result.readings.length, 4);
        assert.ok(source.requested.some(prefix => prefix.endsWith('-17')));
        assert.ok(source.requested.some(prefix => prefix.endsWith('-18')));
    } finally { client.dispose(); }
    const staleWorker = new Decoder();
    const staleClient = new LightningClient(staleWorker, location, listings({ timestamp: '20261014-175000' }).fetcher);
    try {
        const result = await staleClient.refresh(NOW, new AbortController().signal);
        assert.deepEqual(result.readings, []);
        assert.equal(staleWorker.requests.length, 0);
    } finally { staleClient.dispose(); }
});

test('cancellation cancels pending decoder jobs and settles refresh', async () => {
    const worker = new Decoder();
    const source = listings();
    worker.silent = true;
    const client = new LightningClient(worker, location, source.fetcher);
    const controller = new AbortController();
    const refreshing = client.refresh(NOW, controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(worker.requests.length, 4);
    controller.abort();
    const result = await refreshing;
    assert.equal(result.errors.length, 4);
    assert.equal(worker.requests.filter(request => request.type === 'cancel').length, 4);
    client.dispose();
});

test('worker failure rejects pending work so callers can recreate the decoder', async () => {
    const worker = new Decoder();
    worker.silent = true;
    const client = new LightningClient(worker, location, listings().fetcher);
    const refreshing = client.refresh(NOW, new AbortController().signal);
    await new Promise(resolve => setImmediate(resolve));
    worker.dispatchEvent(new Event('error'));
    await assert.rejects(refreshing, /Lightning decoder failed/);
    await assert.rejects(client.refresh(NOW, new AbortController().signal), /Lightning decoder failed/);
    client.dispose();
});
