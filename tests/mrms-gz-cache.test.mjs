import test from 'node:test';
import assert from 'node:assert/strict';
import { GzCache, MrmsHttpError } from '@edgewarn/web-utils/mrms';
import { mrmsGzStore } from '../src/utils/helpers/sourceStores.ts';
import { FakeCacheStorage, makeFetch, until } from './fixtures/mrms/fake-caches.mjs';
import { seededValues } from './fixtures/mrms/grib2-builder.mjs';

const bytes = (n, seed = 1) => Uint8Array.from(seededValues(n, 8, seed));
const A = 'https://x/a.grib2.gz', B = 'https://x/b.grib2.gz', C = 'https://x/c.grib2.gz';
const read = async (stream) => { const out = []; for await (const c of stream) out.push(...c); return Uint8Array.from(out); };
/** The package's cache over the site's Cache Storage store, with the store's evictions counted beside the cache's own stats. */
const make = (storage, over = {}) => {
    const evicted = { evictions: 0, expired: 0 };
    const store = mrmsGzStore({ maxBytes: 1e9, maxAgeMs: 1e9, storage, ...over, onEvict: (reason) => { evicted[reason === 'budget' ? 'evictions' : 'expired']++; } });
    const cache = new GzCache({ store });
    return {
        open: (url, opts) => cache.open(url, opts),
        get stats() { return { ...cache.stats, ...evicted }; },
        get totalBytes() { return store.totalBytes; },
        get disabled() { return cache.disabled; },
    };
};

test('a miss goes to the network and fills the cache; the next open is served from disk', async () => {
    const storage = new FakeCacheStorage();
    const file = bytes(20000);
    const { fetcher, calls } = makeFetch(new Map([[A, file]]));
    const cache = make(storage);
    const first = await cache.open(A, { fetcher });
    assert.equal(first.fromCache, false);
    assert.deepEqual(await read(first.body), file);
    await until(() => cache.stats.puts === 1);
    const second = await cache.open(A, { fetcher });
    assert.equal(second.fromCache, true);
    assert.deepEqual(await read(second.body), file);
    assert.equal(calls.length, 1);
    assert.equal(cache.stats.hits, 1);
});

test('the cache keeps downloading after the decoder stops reading early', async () => {
    const storage = new FakeCacheStorage();
    const file = bytes(60000, 3);
    const { fetcher } = makeFetch(new Map([[A, file]]), { chunk: 1000 });
    const cache = make(storage);
    const opened = await cache.open(A, { fetcher });
    const reader = opened.body.getReader();
    await reader.read();
    await reader.cancel(); // early termination after the last wanted row
    await until(() => cache.stats.puts === 1);
    const again = await cache.open(A, { fetcher });
    assert.equal(again.fromCache, true);
    assert.deepEqual(await read(again.body), file);
});

test('evicts least-recently-used files past the byte budget', async () => {
    const storage = new FakeCacheStorage();
    let t = 1000;
    const files = new Map([[A, bytes(1000, 1)], [B, bytes(1000, 2)], [C, bytes(1000, 3)]]);
    const { fetcher } = makeFetch(files);
    const cache = make(storage, { maxBytes: 2500, now: () => t });
    for (const url of [A, B]) { await read((await cache.open(url, { fetcher })).body); await until(() => cache.stats.puts === (url === A ? 1 : 2)); t += 10; }
    t += 10;
    assert.equal((await cache.open(A, { fetcher })).fromCache, true); // touch A so B is the oldest
    await read((await cache.open(C, { fetcher })).body);
    await until(() => cache.stats.evictions === 1);
    const raw = storage.caches.get('mrms-gz-v1');
    assert.ok(raw.entries.has(A) && raw.entries.has(C) && !raw.entries.has(B));
    assert.ok(cache.totalBytes <= 2500);
});

test('files older than the max age are dropped and refetched', async () => {
    const storage = new FakeCacheStorage();
    let t = 0;
    const { fetcher, calls } = makeFetch(new Map([[A, bytes(500)]]));
    const cache = make(storage, { maxAgeMs: 6 * 3600_000, now: () => t });
    await read((await cache.open(A, { fetcher })).body);
    await until(() => cache.stats.puts === 1);
    t = 5 * 3600_000;
    assert.equal((await cache.open(A, { fetcher })).fromCache, true);
    t = 6 * 3600_000 + 1;
    const stale = await cache.open(A, { fetcher });
    assert.equal(stale.fromCache, false);
    await read(stale.body);
    assert.equal(calls.length, 2);
    assert.equal(cache.stats.expired, 1);
});

test('a version bump purges older caches on startup', async () => {
    const storage = new FakeCacheStorage();
    await storage.open('mrms-gz-v0');
    await storage.open('unrelated-cache');
    const cache = make(storage);
    await cache.open(A, { fetcher: makeFetch(new Map([[A, bytes(10)]])).fetcher });
    assert.ok(!storage.caches.has('mrms-gz-v0'));
    assert.ok(storage.caches.has('unrelated-cache'), 'other apps caches are left alone');
});

test('per-file metadata survives a restart, so eviction and age keep working', async () => {
    const storage = new FakeCacheStorage();
    const { fetcher } = makeFetch(new Map([[A, bytes(700)]]));
    const one = make(storage);
    await read((await one.open(A, { fetcher })).body);
    await until(() => one.stats.puts === 1);
    await new Promise((r) => setTimeout(r, 10));
    const two = make(storage);
    assert.equal((await two.open(A, { fetcher })).fromCache, true);
    await until(() => two.totalBytes === 700); // the scan of stored files runs behind the first lookup
});

test('a lookup does not wait for another file being written', async () => {
    const storage = new FakeCacheStorage();
    const { fetcher } = makeFetch(new Map([[A, bytes(700)]]));
    const cache = make(storage);
    await read((await cache.open(A, { fetcher })).body);
    await until(() => cache.stats.puts === 1);
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    // A lock nobody ever gets: whatever asks for it waits forever.
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: () => new Promise(() => {}) } } });
    try {
        assert.equal((await cache.open(A, { fetcher })).fromCache, true);
        assert.equal((await make(storage).open(A, { fetcher })).fromCache, true, 'nor does the first lookup of a new worker');
    } finally {
        if (original) Object.defineProperty(globalThis, 'navigator', original); else delete globalThis.navigator;
    }
});

test('a cache write failure falls back to network-only for that file', async () => {
    const storage = new FakeCacheStorage();
    const cache = make(storage);
    const { fetcher, calls } = makeFetch(new Map([[A, bytes(3000)]]));
    (await storage.open('mrms-gz-v1')).failPut = true;
    const opened = await cache.open(A, { fetcher });
    assert.deepEqual((await read(opened.body)).length, 3000);
    await until(() => cache.stats.putFailures === 1);
    const next = await cache.open(A, { fetcher });
    assert.equal(next.fromCache, false);
    await read(next.body);
    assert.equal(calls.length, 2);
});

test('missing or throwing Cache Storage means network-only, never a failure', async () => {
    const file = bytes(2000);
    for (const storage of [null, (() => { const s = new FakeCacheStorage(); s.throwOnOpen = true; return s; })()]) {
        const { fetcher, calls } = makeFetch(new Map([[A, file]]));
        const cache = make(storage);
        for (let i = 0; i < 2; i++) {
            const opened = await cache.open(A, { fetcher });
            assert.equal(opened.fromCache, false);
            assert.deepEqual(await read(opened.body), file);
        }
        assert.equal(calls.length, 2);
        assert.equal(cache.disabled, true);
    }
});

test('HTTP errors reject with the status and are not cached', async () => {
    const storage = new FakeCacheStorage();
    const cache = make(storage);
    const { fetcher } = makeFetch(new Map());
    await assert.rejects(cache.open(A, { fetcher }), (e) => e instanceof MrmsHttpError && e.status === 404);
    assert.equal(storage.caches.get('mrms-gz-v1').entries.size, 0);
});

test('an aborted download is never stored as a partial file', async () => {
    const storage = new FakeCacheStorage();
    const cache = make(storage);
    const { fetcher } = makeFetch(new Map([[A, bytes(50000)]]), { chunk: 500 });
    const ac = new AbortController();
    const opened = await cache.open(A, { fetcher, signal: ac.signal });
    const reader = opened.body.getReader();
    await reader.read();
    ac.abort();
    await reader.read().catch(() => {});
    await until(() => cache.stats.putFailures === 1);
    assert.ok(!storage.caches.get('mrms-gz-v1').entries.has(A));
});
