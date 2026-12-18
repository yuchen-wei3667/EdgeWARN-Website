import test from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_RETENTION_MS } from '../src/utils/helpers/expiringMap.ts';
import { PersistentResponseCache } from '../src/utils/helpers/persistentResponseCache.ts';
import { ModelMessageCache } from '../src/utils/models/messageCache.ts';
import { FakeCacheStorage } from './fixtures/mrms/fake-caches.mjs';

/** Counts Web Lock requests and `cache.match` calls for the duration of `body`. */
async function counting(storage, body) {
    const counts = { locks: 0, matches: 0 };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
        locks: { request(_name, action) { counts.locks++; return action(); } },
    } });
    const cache = storage.caches.get('test-cache'), match = cache.match.bind(cache);
    cache.match = async url => { counts.matches++; return match(url); };
    try { await body(counts); } finally {
        cache.match = match;
        if (original) Object.defineProperty(globalThis, 'navigator', original); else delete globalThis.navigator;
    }
}

const base = (storage, extra = {}) => ({ storage, name: 'test-cache', prefix: 'test-', maxBytes: 1000, maxAgeMs: CACHE_RETENTION_MS, now: () => Date.now(), ...extra });
const payloadUrls = storage => [...storage.caches.get('test-cache').entries.keys()].filter(url => !url.startsWith('https://edgewarn-cache-metadata.invalid/'));

test('lazy accounting: a get takes no lock, on a hit or a miss', async () => {
    const storage = new FakeCacheStorage();
    const cache = new PersistentResponseCache(base(storage, { lazyAccounting: true }));
    await cache.put('https://test/a', new Response(new Uint8Array(10)), 10);
    await counting(storage, async counts => {
        assert.ok(await cache.get('https://test/a'));
        assert.equal(await cache.get('https://test/missing'), null);
        assert.equal(counts.locks, 0);
    });
});

test('lazy accounting: a put at 150 stored entries does not match every entry', async () => {
    const storage = new FakeCacheStorage();
    const options = base(storage, { lazyAccounting: true, maxBytes: 1e6 });
    const seed = new PersistentResponseCache(options);
    for (let i = 0; i < 150; i++) await seed.put(`https://test/e${i}`, new Response(new Uint8Array(10)), 10);
    const cache = new PersistentResponseCache(options);
    await cache.get('https://test/e0'); // open; the scan of every entry runs behind it
    await cache.sweep(); // wait for that scan, so only the put is counted
    await counting(storage, async counts => {
        counts.matches = 0;
        await cache.put('https://test/new', new Response(new Uint8Array(10)), 10);
        assert.ok(counts.matches <= 3, `${counts.matches} matches for one put`);
    });
});

test('lazy accounting: over budget, the least recently used goes and the newest stays', async () => {
    const evicted = [];
    const storage = new FakeCacheStorage();
    let now = 1000;
    const cache = new PersistentResponseCache(base(storage, { lazyAccounting: true, maxBytes: 30, now: () => now, onEvict: reason => evicted.push(reason) }));
    for (const name of ['a', 'b', 'c']) { await cache.put(`https://test/${name}`, new Response(new Uint8Array(10)), 10); now++; }
    assert.ok(await cache.get('https://test/a')); // a is now the most recently used
    now++;
    await cache.put('https://test/d', new Response(new Uint8Array(10)), 10);
    assert.deepEqual(payloadUrls(storage).sort(), ['https://test/a', 'https://test/c', 'https://test/d']);
    assert.deepEqual(evicted, ['budget']);
});

test('lazy accounting: read times are written by the next put and decide the order after a sweep', async () => {
    const storage = new FakeCacheStorage();
    let now = 1000;
    const options = base(storage, { lazyAccounting: true, maxBytes: 30, now: () => now });
    const cache = new PersistentResponseCache(options);
    for (const name of ['a', 'b', 'c']) { await cache.put(`https://test/${name}`, new Response(new Uint8Array(10)), 10); now += 10; }
    now += 10;
    assert.ok(await cache.get('https://test/a'));
    const lastUsed = async name => (await (await storage.caches.get('test-cache').match(`https://edgewarn-cache-metadata.invalid/${encodeURIComponent(`https://test/${name}`)}`)).json()).lastUsed;
    assert.equal(await lastUsed('a'), 1000, 'a read writes nothing to disk');
    now += 10;
    await cache.put('https://test/b', new Response(new Uint8Array(10)), 10); // flushes the recorded read of a
    assert.equal(await lastUsed('a'), 1040);
    now += 10;
    await cache.sweep();
    await cache.put('https://test/d', new Response(new Uint8Array(10)), 10);
    assert.deepEqual(payloadUrls(storage).sort(), ['https://test/a', 'https://test/b', 'https://test/d'], 'c was least recently used');
});

test('lazy accounting: an expired entry reads as a miss and is deleted by the next put', async () => {
    const storage = new FakeCacheStorage();
    let now = 1000;
    const cache = new PersistentResponseCache(base(storage, { lazyAccounting: true, now: () => now }));
    await cache.put('https://test/old', new Response(new Uint8Array(10)), 10);
    now += CACHE_RETENTION_MS;
    assert.equal(await cache.get('https://test/old'), null);
    assert.ok(payloadUrls(storage).includes('https://test/old'), 'a read deletes nothing');
    await cache.put('https://test/new', new Response(new Uint8Array(10)), 10);
    assert.deepEqual(payloadUrls(storage), ['https://test/new']);
});

test('lazy accounting: a hit is one match, and the stored time comes back on the response', async () => {
    const storage = new FakeCacheStorage();
    let now = 1000;
    const cache = new PersistentResponseCache(base(storage, { lazyAccounting: true, now: () => now }));
    await cache.put('https://test/a', new Response(new Uint8Array(10)), 10);
    now += 5;
    await counting(storage, async counts => {
        const hit = await cache.get('https://test/a');
        assert.equal(counts.matches, 1);
        assert.equal(hit.headers.get('x-edgewarn-cache-stored-at'), '1000');
    });
});

test('lazy accounting: an entry stored before payloads carried their time is still read, from its metadata', async () => {
    const storage = new FakeCacheStorage();
    const cache = new PersistentResponseCache(base(storage, { lazyAccounting: true }));
    await cache.put('https://test/old', new Response(new Uint8Array(10)), 10);
    storage.caches.get('test-cache').headers.set('https://test/old', new Headers()); // as an older build wrote it
    const hit = await cache.get('https://test/old');
    assert.ok(hit);
    assert.ok(Number(hit.headers.get('x-edgewarn-cache-stored-at')) > 0);
});

test('lazy accounting: the first read does not wait for the scan of every entry', async () => {
    const storage = new FakeCacheStorage();
    const seed = new PersistentResponseCache(base(storage, { lazyAccounting: true }));
    await seed.put('https://test/a', new Response(new Uint8Array(10)), 10);
    const store = storage.caches.get('test-cache');
    let release;
    const keys = store.keys.bind(store);
    store.keys = async () => { await new Promise(r => { release = r; }); return keys(); };
    const cache = new PersistentResponseCache(base(storage, { lazyAccounting: true }));
    assert.ok(await cache.get('https://test/a'), 'served while the scan is still waiting on keys()');
    store.keys = keys;
    release?.();
    await cache.sweep();
});

test('default accounting: a get takes one lock request and a put reconciles every entry', async () => {
    const storage = new FakeCacheStorage();
    const cache = new PersistentResponseCache(base(storage, { maxBytes: 1e6 }));
    for (let i = 0; i < 20; i++) await cache.put(`https://test/e${i}`, new Response(new Uint8Array(10)), 10);
    await counting(storage, async counts => {
        counts.locks = 0;
        assert.ok(await cache.get('https://test/e0'));
        assert.equal(counts.locks, 1);
        counts.matches = 0;
        await cache.put('https://test/new', new Response(new Uint8Array(10)), 10);
        assert.ok(counts.matches >= 20, `${counts.matches} matches: the default path still reconciles`);
    });
});

test('model cache: a put returns before the disk write and an aborted read writes nothing', async () => {
    const storage = new FakeCacheStorage();
    const cache = new ModelMessageCache({ storage, memoryBytes: 1e6, maxBytes: 1e6, maxAgeMs: CACHE_RETENTION_MS });
    await cache.get('open');
    const abort = new AbortController();
    cache.put('live', new Uint8Array(8));
    cache.put('aborted', new Uint8Array(8), abort.signal);
    abort.abort();
    assert.equal(cache.stats.puts, 0, 'the write is behind the caller');
    await cache.flush();
    assert.equal(cache.stats.puts, 1);
    const stored = [...storage.caches.values()].flatMap(c => [...c.entries.keys()]).filter(url => url.startsWith('https://model-msg.invalid/'));
    assert.deepEqual(stored, [`https://model-msg.invalid/${encodeURIComponent('live')}`]);
    assert.ok(await cache.get('aborted'), 'the memory copy of an aborted read is still usable');
});

test('model cache: more than 16 waiting writes drop the oldest and count it', async () => {
    const storage = new FakeCacheStorage();
    const cache = new ModelMessageCache({ storage, memoryBytes: 1e6, maxBytes: 1e6, maxAgeMs: CACHE_RETENTION_MS });
    await cache.get('open');
    for (let i = 0; i < 25; i++) cache.put(`k${i}`, new Uint8Array(4));
    await cache.flush();
    // The first put starts writing at once; the 24 behind it fill the queue of 16.
    assert.equal(cache.stats.droppedWrites, 8);
    assert.equal(cache.stats.puts, 17);
});

test('model cache: a full write queue drops look-ahead bytes before the cursor frame\'s, the oldest among equals', async () => {
    const storage = new FakeCacheStorage();
    const cache = new ModelMessageCache({ storage, memoryBytes: 1e6, maxBytes: 1e6, maxAgeMs: CACHE_RETENTION_MS });
    await cache.get('open');
    cache.put('first', new Uint8Array(4), undefined, 2); // starts writing at once
    for (let i = 0; i < 16; i++) cache.put(`look${i}`, new Uint8Array(4), undefined, 2 + i / 100);
    cache.put('cursor-a', new Uint8Array(4), undefined, 0);
    cache.put('cursor-b', new Uint8Array(4), undefined, 0.5);
    cache.put('look-late', new Uint8Array(4), undefined, 2.9); // least urgent of all: dropped itself
    await cache.flush();
    const stored = new Set([...storage.caches.values()].flatMap(c => [...c.entries.keys()])
        .filter(url => url.startsWith('https://model-msg.invalid/')).map(url => decodeURIComponent(url.slice('https://model-msg.invalid/'.length))));
    assert.equal(cache.stats.droppedWrites, 3);
    assert.ok(stored.has('cursor-a') && stored.has('cursor-b'), 'the cursor frame\'s writes are kept');
    assert.ok(!stored.has('look-late'), 'the incoming least urgent write is the one dropped');
    assert.ok(!stored.has('look15') && !stored.has('look14'), 'then the least urgent waiting ones go');
    assert.ok(stored.has('look0') && stored.has('first'));
});
