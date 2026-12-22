import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GoesBandCache } from '@edgewarn/web-utils/goes/feed';
import { goesTileStore } from '../src/utils/helpers/sourceStores.ts';
import { GoesJobRunner } from '../src/utils/goes/jobRunner.ts';
import { GoesTileCache } from '../src/utils/goes/tileCache.ts';

// Rad is 60 x 90 int16 in 13-row shuffle+deflate chunks; fill 4095 (tests/fixtures/goes/make-abi-fixture.py).
const FIXTURE = new Uint8Array(readFileSync(new URL('./fixtures/goes/abi-mini.nc', import.meta.url)));
const H = 60, W = 90, FILL = 4095;
const code = (r, c) => ((r === 0 && c === 0) || (r === H - 1 && c === W - 1) ? FILL : (r * 37 + c * 11) % 4095);
const URL_A = 'https://noaa-goes19.example/abi-a.nc';

/** Fake S3 honouring Range. `gate` can hold responses until released; every request is recorded. */
function fakeS3({ status = 206, delay = null } = {}) {
    const calls = [];
    let inFlight = 0, maxInFlight = 0;
    const fetcher = async (url, init) => {
        init.signal?.throwIfAborted();
        const [, a, b] = /bytes=(\d+)-(\d*)/.exec(init.headers.Range);
        const call = { url, start: Number(a), end: Number(b) + 1, aborted: false };
        calls.push(call);
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        try {
            if (delay) {
                await new Promise((resolve, reject) => {
                    const t = setTimeout(resolve, delay);
                    init.signal?.addEventListener('abort', () => { clearTimeout(t); call.aborted = true; reject(new DOMException('aborted', 'AbortError')); });
                });
            }
            if (status !== 206) return new Response('missing', { status });
            return new Response(FIXTURE.slice(call.start, Math.min(FIXTURE.length, call.end)), { status: 206 });
        } finally { inFlight--; }
    };
    return { fetcher, calls, get maxInFlight() { return maxInFlight; } };
}

/** In-memory Cache Storage, optionally failing every put. */
function fakeCaches({ failPuts = false } = {}) {
    const stores = new Map();
    return {
        stores,
        async open(name) {
            if (!stores.has(name)) stores.set(name, new Map());
            const m = stores.get(name);
            return {
                async keys() { return [...m.keys()].map(url => ({ url })); },
                async match(req) { const r = m.get(req); return r ? r.clone() : undefined; },
                async put(req, res) { if (failPuts && !req.endsWith('index.json')) throw new Error('QuotaExceededError'); m.set(req, res.clone()); },
                async delete(req) { return m.delete(req); },
            };
        },
        async keys() { return [...stores.keys()]; },
        async delete(name) { return stores.delete(name); },
    };
}

function harness({ s3 = fakeS3(), storage = fakeCaches(), memoryBytes = 16 << 20, fetchConcurrency = 4, wholeFileBytes } = {}) {
    const messages = [];
    const cache = new GoesBandCache({ store: null, memoryBytes });
    const tiles = new GoesTileCache(goesTileStore({ maxBytes: 1 << 30, maxAgeMs: 3600_000, storage }));
    const runner = new GoesJobRunner({ post: (m) => messages.push(m), cache, tiles, fetcher: s3.fetcher, now: () => 0, fetchConcurrency, wholeFileBytes });
    return { runner, messages, s3, storage, cache };
}

const decode = (jobId, extra = {}) => ({ type: 'decode', jobId, url: URL_A, size: FIXTURE.length, variable: 'Rad', headBytes: 256 * 1024, level: 0, ty: 0, txs: [0], persist: false, ...extra });
const payloads = (storage) => [...storage.stores.values()].flatMap((m) => [...m.entries()]).filter(([url]) => url.startsWith('https://edgewarn-goes-tiles.invalid/'));
/** As if the file were too large to read whole, with only its first bytes read as the head. */
const LARGE = { wholeFileBytes: 0 };
const HEAD = 4096;
/** Requests for chunks: the head and the blocks metadata is read in all start on a 32 KB boundary. */
const chunkCalls = (s3) => s3.calls.filter((c) => c.start % (32 * 1024) !== 0);

function checkTile(tile, level = 0) {
    const s = 2 ** level;
    const codes = new Uint16Array(tile.data);
    for (let j = 0; j < Math.ceil(H / s); j += 3) {
        for (let i = 0; i < Math.ceil(W / s); i += 4) {
            const got = codes[(j + 1) * tile.width + (i + 1)];
            if (level === 0) assert.equal(got, code(j, i), `(${i}, ${j})`);
            else {
                let sum = 0, n = 0;
                for (let y = j * s; y < Math.min(H, (j + 1) * s); y++) for (let x = i * s; x < Math.min(W, (i + 1) * s); x++) if (code(y, x) !== FILL) { sum += code(y, x); n++; }
                assert.equal(got, n ? Math.round(sum / n) : FILL, `level ${level} (${i}, ${j})`);
            }
        }
    }
}

test('a small file is read whole once, cut into tiles, and later jobs need no network', async () => {
    const { runner, messages, s3 } = harness();
    await runner.handle(decode(1));
    const tile = messages.find((m) => m.type === 'tile');
    assert.deepEqual(tile.key, { level: 0, tx: 0, ty: 0 });
    assert.equal(tile.grid.width, W);
    assert.equal(tile.grid.fill, FILL);
    checkTile(tile);
    assert.deepEqual(s3.calls.map((c) => [c.start, c.end]), [[0, FIXTURE.length]], 'one request for metadata and pixels alike');
    assert.deepEqual(messages.at(-1).type, 'done');

    const before = s3.calls.length;
    await runner.handle(decode(2, { level: 2 }));
    assert.equal(s3.calls.length, before, 'metadata and bytes both come from caches');
    checkTile(messages.filter((m) => m.type === 'tile').at(-1), 2);
    assert.equal(messages.at(-1).fromCache, true);
});

test('a large file is read by chunk, and a pan back over the same rows makes no request', async () => {
    const { runner, messages, s3 } = harness(LARGE);
    await runner.handle(decode(1, { headBytes: HEAD }));
    checkTile(messages.find((m) => m.type === 'tile'));
    assert.ok(!s3.calls.some((c) => c.start === 0 && c.end === FIXTURE.length), 'never read whole');
    assert.equal(chunkCalls(s3).length, 1, 'chunks next to each other share one request');
    const first = s3.calls.length;
    await runner.handle(decode(2, { headBytes: HEAD }));
    assert.equal(s3.calls.length, first);
});

test('jobs that need the same bytes at the same time share one download', async () => {
    for (const over of [{}, LARGE]) {
        const { runner, messages, s3 } = harness({ s3: fakeS3({ delay: 5 }), storage: null, ...over });
        await Promise.all([0, 1, 2].map((level) => runner.handle(decode(level + 1, { level, headBytes: HEAD }))));
        assert.equal(messages.filter((m) => m.type === 'done').length, 3);
        for (const tile of messages.filter((m) => m.type === 'tile')) checkTile(tile, tile.key.level);
        const asked = s3.calls.map((c) => `${c.start}-${c.end}`);
        assert.deepEqual(asked, [...new Set(asked)], 'no range is asked for twice');
    }
});

test('cancelling one of two jobs on a download leaves the other its bytes; cancelling both aborts it', async () => {
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const s3 = fakeS3({ delay: 40 });
    const { runner, messages } = harness({ s3, storage: null, ...LARGE, memoryBytes: 0 });
    // Metadata first, so that only the pixels are left to download.
    await runner.handle({ type: 'meta', reqId: 1, url: URL_A, size: FIXTURE.length, variable: 'Rad', headBytes: FIXTURE.length, whole: false });
    const both = [runner.handle(decode(1)), runner.handle(decode(2, { level: 1 }))];
    await pause(60);
    runner.handle({ type: 'cancel', jobId: 1 });
    await Promise.all(both);
    assert.deepEqual(messages.filter((m) => m.type === 'done').map((m) => m.jobId), [2]);
    assert.ok(!s3.calls.some((c) => c.aborted));

    const alone = runner.handle(decode(3));
    await pause(60);
    runner.handle({ type: 'cancel', jobId: 3 });
    // Asked for again straight after: the new job must not join the request being aborted.
    const again = runner.handle(decode(4));
    await Promise.all([alone, again]);
    assert.equal(messages.filter((m) => m.type === 'error').length, 0);
    assert.equal(messages.at(-1).jobId, 4);
    assert.equal(messages.at(-1).type, 'done');
});

test('scrubbing past small files not opened yet aborts their downloads and keeps to the fetch limit', async () => {
    const s3 = fakeS3({ delay: 40 });
    const { runner, messages } = harness({ s3, storage: null, fetchConcurrency: 2 });
    const passed = [1, 2, 3, 4, 5].map((id) => runner.handle(decode(id, { url: `https://noaa-goes19.example/f${id}.nc` })));
    await new Promise((r) => setTimeout(r, 10));
    for (const jobId of [1, 2, 3, 4, 5]) runner.handle({ type: 'cancel', jobId });
    const shown = runner.handle(decode(6));
    await Promise.all([...passed, shown]);
    assert.ok(s3.maxInFlight <= 2, `${s3.maxInFlight} at once`);
    assert.ok(s3.calls.every((c) => c.aborted === (c.url !== URL_A)), 'only the frame on screen finishes');
    assert.deepEqual(messages.filter((m) => m.type === 'done').map((m) => m.jobId), [6]);
});

test('disk keeps decoded tiles, not file bytes, and a kept row needs no request at all', async () => {
    const storage = fakeCaches();
    const { runner, messages } = harness({ storage, memoryBytes: 0 });
    await runner.handle(decode(1, { persist: true, level: 1 }));
    await new Promise((r) => setTimeout(r, 50)); // puts are not awaited by the job
    const kept = payloads(storage);
    assert.equal(kept.length, 1, 'one tile, no file bytes');
    assert.ok(kept[0][0].includes(encodeURIComponent('|Rad|1/0/0')));
    const decoded = messages.find((m) => m.type === 'tile');

    // Fresh runner over the same storage: the tile and its grid come from disk; the file is never opened.
    const s3 = fakeS3();
    const again = harness({ storage, s3, memoryBytes: 0 });
    await again.runner.handle(decode(5, { persist: true, level: 1 }));
    assert.equal(s3.calls.length, 0);
    const tile = again.messages.find((m) => m.type === 'tile');
    assert.deepEqual(tile.grid, decoded.grid);
    assert.deepEqual([tile.width, tile.height, tile.key], [decoded.width, decoded.height, decoded.key]);
    checkTile(tile, 1);
    assert.deepEqual(again.messages.at(-1), { type: 'done', jobId: 5, bytesRead: 0, fromCache: true, ms: 0 });
    assert.equal(again.runner.stats.tileHits, 1);
});

test('writes wait until no job runs, and a fused tile sent to keep reads back exactly', async () => {
    const storage = fakeCaches();
    const { runner } = harness({ storage, s3: fakeS3({ delay: 30 }), memoryBytes: 0 });
    const job = runner.handle(decode(1, { persist: true }));
    const key = 'GOES_RGB_TrueColor@C|20261215-180117|0/0/0';
    const rgba = new Uint8Array(16 * 16 * 4).map((_, i) => i % 251);
    runner.handle({ type: 'keep', key, data: rgba.slice().buffer, width: 16, height: 16 });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(payloads(storage).length, 0, 'nothing is deflated while a job runs');
    await job;
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(payloads(storage).length, 2, 'the band tile and the fused tile');
    const reader = new GoesTileCache(goesTileStore({ maxBytes: 1 << 30, maxAgeMs: 3600_000, storage }));
    const kept = await reader.get(key);
    assert.deepEqual(new Uint8Array(kept.data), rgba);
    assert.deepEqual([kept.width, kept.height], [16, 16]);
});

test('without persist nothing reaches disk, and a failing or missing Cache Storage still decodes', async () => {
    const storage = fakeCaches();
    const { runner } = harness({ storage });
    await runner.handle(decode(1));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(payloads(storage).length, 0);

    const broken = harness({ storage: fakeCaches({ failPuts: true }) });
    await broken.runner.handle(decode(1, { persist: true }));
    assert.equal(broken.messages.at(-1).type, 'done');
    checkTile(broken.messages.find((m) => m.type === 'tile'));
    const none = harness({ storage: null });
    await none.runner.handle(decode(1, { persist: true }));
    assert.equal(none.messages.at(-1).type, 'done', 'no Cache Storage at all still decodes');
});

test('band fetches in flight never exceed the configured concurrency', async () => {
    const s3 = fakeS3({ delay: 5 });
    const { runner, messages } = harness({ s3, fetchConcurrency: 2, memoryBytes: 0, storage: null });
    await Promise.all([1, 2, 3, 4, 5].map((id) => runner.handle(decode(id, { url: `https://noaa-goes19.example/f${id}.nc` }))));
    assert.equal(messages.filter((m) => m.type === 'done').length, 5);
    assert.ok(runner.stats.maxInFlight <= 2, `max in flight ${runner.stats.maxInFlight}`);
});

test('cancel aborts the fetch and the job sends no reply; HTTP errors say whether to retry', async () => {
    const s3 = fakeS3({ delay: 50 });
    const { runner, messages } = harness({ s3, storage: null });
    const run = runner.handle(decode(7));
    await new Promise((r) => setTimeout(r, 5));
    runner.handle({ type: 'cancel', jobId: 7 });
    await run;
    assert.equal(messages.filter((m) => m.jobId === 7).length, 0);

    const missing = harness({ s3: fakeS3({ status: 404 }), storage: null });
    await missing.runner.handle(decode(8));
    assert.deepEqual([missing.messages.at(-1).type, missing.messages.at(-1).retryable], ['error', false]);
    const busy = harness({ s3: fakeS3({ status: 503 }), storage: null });
    await busy.runner.handle(decode(9));
    assert.deepEqual([busy.messages.at(-1).type, busy.messages.at(-1).retryable], ['error', true]);
});

test('metadata queries return the grid, reading a small file whole only when its tiles come next', async () => {
    const { runner, messages, s3 } = harness();
    await runner.handle({ type: 'meta', reqId: 3, url: URL_A, size: FIXTURE.length, variable: 'Rad', headBytes: HEAD, whole: false });
    const reply = messages.at(-1);
    assert.equal(reply.type, 'meta');
    assert.equal(reply.error, null);
    assert.deepEqual([reply.grid.width, reply.grid.height, reply.grid.lon0], [W, H, -75]);
    assert.ok(Math.abs(reply.grid.dx - 5.6e-5) < 1e-9);
    assert.equal(chunkCalls(s3).length, 0);
    assert.ok(!s3.calls.some((c) => c.start === 0 && c.end === FIXTURE.length));
    await runner.handle({ type: 'meta', reqId: 4, url: URL_A, size: FIXTURE.length, variable: 'Nope', headBytes: HEAD, whole: false });
    assert.match(messages.at(-1).error, /not found/);

    const next = harness();
    await next.runner.handle({ type: 'meta', reqId: 5, url: URL_A, size: FIXTURE.length, variable: 'Rad', headBytes: HEAD, whole: true });
    await next.runner.handle(decode(1));
    assert.deepEqual(next.s3.calls.map((c) => [c.start, c.end]), [[0, FIXTURE.length]]);
});
