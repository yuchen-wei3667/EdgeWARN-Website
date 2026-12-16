import test from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_RETENTION_MS, ExpiringMap } from '../src/utils/helpers/expiringMap.ts';
import { CACHE_BUDGET_SWEEP_MS, PersistentResponseCache } from '../src/utils/helpers/persistentResponseCache.ts';
import { ModelMessageCache } from '../src/utils/models/messageCache.ts';
import { FakeCacheStorage } from './fixtures/mrms/fake-caches.mjs';
import { readPlayedEASAlerts, recordPlayedEASAlerts } from '../src/utils/alerts/eas-playback-history.ts';
import { ResidentTileCache } from '../src/components/Map/layers/tiles/ResidentTileCache.ts';
import { NexradGpuFrameStore } from '../src/components/Map/layers/nexrad/NexradGpuFrameStore.ts';

const rawSize = cache => Object.getOwnPropertyDescriptor(Map.prototype, 'size').get.call(cache);
const payloads = storage => [...storage.caches.values()].flatMap(cache => [...cache.entries]).filter(([url]) => !url.startsWith('https://edgewarn-cache-metadata.invalid/'));

// Exercise timers themselves: no read is made to trigger lazy cleanup.
test('memory entries are removed automatically at six hours, even when repeatedly read or touched', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const expired = [];
    const cache = new ExpiringMap({ onExpire: value => expired.push(value) });
    cache.set('a', 1);
    t.mock.timers.tick(CACHE_RETENTION_MS - 1);
    assert.equal(cache.get('a'), 1);
    cache.touch('a');
    t.mock.timers.tick(1);
    assert.equal(rawSize(cache), 0);
    assert.deepEqual(expired, [1]);
});

test('overwriting renews expiry and an earlier deadline reschedules cleanup', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const cache = new ExpiringMap();
    cache.set('a', 1);
    t.mock.timers.tick(100);
    cache.set('a', 2);
    cache.set('short', 3, 10);
    t.mock.timers.tick(10);
    assert.equal(rawSize(cache), 1);
    t.mock.timers.tick(CACHE_RETENTION_MS - 10);
    assert.equal(rawSize(cache), 0);
});

const drain = async () => { for (let turn = 0; turn < 60; turn++) await new Promise(resolve => setImmediate(resolve)); };
const stored = storage => payloads(storage).reduce((n, [, bytes]) => n + bytes.length, 0);

test('concurrent cache instances and restarts account for every stored payload', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const storage = new FakeCacheStorage();
    const options = { storage, memoryBytes: 0, maxBytes: 100, maxAgeMs: CACHE_RETENTION_MS };
    for (let round = 0; round < 3; round++) {
        const a = new ModelMessageCache(options), b = new ModelMessageCache(options);
        await Promise.all([a.get('init'), b.get('init')]);
        a.put(`a${round}`, new Uint8Array(80)); b.put(`b${round}`, new Uint8Array(80));
        await Promise.all([a.flush(), b.flush()]);
        // Each instance accounts for its own writes; the sweep sees every instance's entries.
        t.mock.timers.tick(CACHE_BUDGET_SWEEP_MS);
        await drain();
        assert.ok(stored(storage) <= 100);
    }
});

test('two live instances overshoot the disk budget at most until the 15-minute sweep, which evicts across both', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const storage = new FakeCacheStorage();
    const options = { storage, memoryBytes: 0, maxBytes: 100, maxAgeMs: CACHE_RETENTION_MS };
    const a = new ModelMessageCache(options), b = new ModelMessageCache(options);
    await Promise.all([a.get('init'), b.get('init')]);
    a.put('a0', new Uint8Array(80)); b.put('b0', new Uint8Array(80));
    await Promise.all([a.flush(), b.flush()]);
    assert.equal(stored(storage), 160, 'neither instance sees the other\'s entry, so both writes stay');
    t.mock.timers.tick(CACHE_BUDGET_SWEEP_MS - 1);
    await drain();
    assert.equal(stored(storage), 160, 'no sweep before the interval');
    // Later writes do not push the sweep back.
    a.put('a1', new Uint8Array(10));
    await a.flush();
    t.mock.timers.tick(1);
    await drain();
    assert.ok(stored(storage) <= 100, 'the sweep brought the cache under budget');
    assert.ok(a.stats.evictions + b.stats.evictions > 0);
});

test('disk cleanup removes expired and unindexed legacy files without revisiting their keys', async () => {
    let now = 1000;
    const storage = new FakeCacheStorage();
    const options = { storage, name: 'test-cache', prefix: 'test-', maxBytes: 100, maxAgeMs: CACHE_RETENTION_MS, now: () => now };
    const raw = await storage.open('test-cache');
    await raw.put('https://test/legacy', new Response(new Uint8Array(10)));
    const first = new PersistentResponseCache(options);
    await first.put('https://test/fresh', new Response(new Uint8Array(20)), 20);
    assert.equal(raw.entries.has('https://test/legacy'), false);
    now += CACHE_RETENTION_MS;
    const restarted = new PersistentResponseCache(options);
    await restarted.get('https://test/unrelated');
    assert.equal(raw.entries.size, 0);
});

test('a disk cache timer removes idle payloads without requiring another lookup', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const storage = new FakeCacheStorage();
    const cache = new PersistentResponseCache({ storage, name: 'test-cache', prefix: 'test-', maxBytes: 100, maxAgeMs: CACHE_RETENTION_MS, now: () => Date.now() });
    await cache.put('https://test/file', new Response(new Uint8Array(20)), 20);
    t.mock.timers.tick(CACHE_RETENTION_MS);
    // Drain asynchronous Cache Storage operations launched by the timer.
    for (let turn = 0; turn < 30; turn++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(storage.caches.get('test-cache').entries.size, 0);
});

for (const [name, make] of [
    ['models', options => new ModelMessageCache(options)],
]) {
    test(`${name} memory hits expire at six hours, including bytes promoted from disk`, async () => {
        let now = 1000;
        const storage = new FakeCacheStorage();
        const options = { storage, memoryBytes: 10, maxBytes: 100, maxAgeMs: CACHE_RETENTION_MS, now: () => now };
        const original = make(options);
        await original.put('a', new Uint8Array(8), 0);
        await original.flush?.();
        now += CACHE_RETENTION_MS - 1;
        const restarted = make(options);
        assert.ok(await restarted.get('a'));
        assert.ok(await original.get('a'));
        now++;
        assert.equal(await original.get('a'), null);
        assert.equal(await restarted.get('a'), null);
    });
}

test('alert playback history is physically removed after six hours', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const data = new Map();
    const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
    recordPlayedEASAlerts(['alert'], storage);
    t.mock.timers.tick(CACHE_RETENTION_MS - 1);
    assert.equal(readPlayedEASAlerts(storage).has('alert'), true);
    t.mock.timers.tick(1);
    assert.deepEqual(JSON.parse([...data.values()][0]), {});
});

test('expired pinned raster tiles release arrays and notify GPU eviction listeners', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const cache = new ResidentTileCache();
    const evicted = [];
    cache.onEvict(tile => evicted.push(tile));
    const tile = { data: new ArrayBuffer(10), bytes: 10, pinned: true, lastUsed: 0 };
    cache.add('a', tile);
    t.mock.timers.tick(CACHE_RETENTION_MS);
    assert.equal(tile.data, null);
    assert.equal(cache.residentBytes, 0);
    assert.deepEqual(evicted, [tile]);
});

test('expired NEXRAD GPU frames release their textures even when pinned', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const released = [];
    const store = new NexradGpuFrameStore({ budgetBytes: 100, uploader: { upload: () => 'texture', release: handle => released.push(handle) } });
    store.setShown('frame');
    store.put('frame', 1, 1, false, { data: new Uint8Array(8), azimuths: new Float32Array(1), azimuthLut: new Uint16Array(1) });
    store.pin(['frame']);
    t.mock.timers.tick(CACHE_RETENTION_MS);
    assert.deepEqual(released, ['texture']);
    assert.equal(store.bytes, 0);
    assert.equal(store.peek('frame'), undefined);
});

test('Open-Meteo removes old locations and old versions, then cleans idle localStorage on expiry', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-10-28T12:00:00Z') });
    const { getOpenMeteoHourlyForecast } = await import('../src/utils/api/open-meteo-api.ts');
    const now = Date.now();
    const forecast = age => JSON.stringify({ timeZone: 'UTC', fetchedAt: new Date(now - age).toISOString(), hours: [{ time: new Date(now).toISOString() }] });
    const prefix = 'edgewarn-open-meteo-hourly-v3:';
    const data = new Map([
        [`${prefix}1.000,2.000`, forecast(CACHE_RETENTION_MS)],
        ['edgewarn-open-meteo-hourly-v2:3.000,4.000', forecast(0)],
        [`${prefix}5.000,6.000`, forecast(0)],
    ]);
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        get length() { return data.size; }, key: index => [...data.keys()][index] ?? null,
        getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key),
    } });
    t.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete globalThis.localStorage; });
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('a fresh forecast must not fetch'); });
    assert.ok(await getOpenMeteoHourlyForecast(5, 6));
    assert.equal(data.size, 1);
    assert.equal(fetch.mock.callCount(), 0);
    t.mock.timers.tick(CACHE_RETENTION_MS);
    assert.equal(data.size, 0);
});

test('streaming MRMS cache writes do not block other downloads behind the storage lock', async () => {
    const storage = new FakeCacheStorage();
    const options = { storage, name: 'test-cache', prefix: 'test-', maxBytes: 100, maxAgeMs: CACHE_RETENTION_MS, now: () => Date.now() };
    const first = new PersistentResponseCache(options), second = new PersistentResponseCache(options);
    let finish;
    let signalPull;
    const pulling = new Promise(resolve => { signalPull = resolve; });
    const stream = new ReadableStream({ pull(controller) {
        signalPull();
        return new Promise(resolve => { finish = () => { controller.enqueue(new Uint8Array(20)); controller.close(); resolve(); }; });
    } }, { highWaterMark: 0 });
    const upload = first.put('https://test/stream', new Response(stream), () => 20);
    await pulling;
    let timer;
    const other = second.put('https://test/other', new Response(new Uint8Array(20)), 20);
    const completed = await Promise.race([other, new Promise(resolve => { timer = setTimeout(() => resolve(false), 200); })]);
    clearTimeout(timer);
    finish();
    await upload;
    await other;
    assert.equal(completed, true, 'an unfinished stream must not hold the mutation lock');
    assert.equal([...storage.caches.get('test-cache').entries.keys()].some(url => url.startsWith('https://edgewarn-cache-staging.invalid/')), false);
});

test('a model message is a miss after 15 minutes, in memory and on disk', async () => {
    const MAX_AGE = 15 * 60_000;
    let now = 1000;
    const storage = new FakeCacheStorage();
    const options = { storage, memoryBytes: 100, maxBytes: 100, maxAgeMs: MAX_AGE, now: () => now };
    const original = new ModelMessageCache(options);
    original.put('a', new Uint8Array(8));
    await original.flush();
    now += MAX_AGE - 1;
    assert.ok(await original.get('a'), 'memory hit just inside the age');
    assert.ok(await new ModelMessageCache(options).get('a'), 'disk hit just inside the age');
    now += 1;
    assert.equal(await original.get('a'), null, 'memory miss at 15 minutes');
    assert.equal(await new ModelMessageCache(options).get('a'), null, 'disk miss at 15 minutes');
});

test('a steady stream of 15-minute entries scans storage once per sweep interval, not once per expiry', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
    const storage = new FakeCacheStorage();
    let scans = 0;
    const open = storage.open.bind(storage);
    storage.open = async name => {
        const opened = await open(name);
        if (!opened.wrapped) {
            const keys = opened.keys.bind(opened);
            opened.keys = async () => { scans++; return keys(); };
            opened.wrapped = true;
        }
        return opened;
    };
    const cache = new ModelMessageCache({ storage, memoryBytes: 0, maxBytes: 1e9, maxAgeMs: CACHE_BUDGET_SWEEP_MS });
    await cache.get('init');
    await drain();
    const opened = scans;
    const minutes = 45;
    for (let second = 0; second < minutes * 60; second += 2) {
        cache.put(`m${second}`, new Uint8Array(8));
        await cache.flush();
        t.mock.timers.tick(2000);
        for (let turn = 0; turn < 40; turn++) await Promise.resolve();
    }
    await drain();
    // One sweep per interval, plus slack for a sweep in flight; an expiry-driven schedule ran hundreds.
    assert.ok(scans - opened <= minutes / (CACHE_BUDGET_SWEEP_MS / 60_000) + 1, `${scans - opened} scans in ${minutes} minutes`);
    assert.ok(scans - opened >= 1, 'the timed sweep still runs');
});

test('the 15-minute budget sweep also removes entries at their 15-minute age', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const storage = new FakeCacheStorage();
    const cache = new ModelMessageCache({ storage, memoryBytes: 0, maxBytes: 1000, maxAgeMs: CACHE_BUDGET_SWEEP_MS });
    await cache.get('init');
    cache.put('a', new Uint8Array(8));
    await cache.flush();
    t.mock.timers.tick(CACHE_BUDGET_SWEEP_MS);
    await drain();
    assert.equal(stored(storage), 0);
});
