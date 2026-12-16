import test from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_RETENTION_MS } from '../src/utils/helpers/expiringMap.ts';
import { goesTileStore } from '../src/utils/helpers/sourceStores.ts';
import { GoesTileCache } from '../src/utils/goes/tileCache.ts';
import { GOES_TILE_CACHE_VERSION } from '../src/config/goes.ts';
import { FakeCacheStorage } from './fixtures/mrms/fake-caches.mjs';

const W = 514;
const make = (storage, now = () => 1000) => new GoesTileCache(goesTileStore({ storage, maxBytes: 64 << 20, maxAgeMs: CACHE_RETENTION_MS, now }));
const payloadBytes = (storage) => [...storage.caches.values()].flatMap((c) => [...c.entries])
    .filter(([url]) => url.startsWith('https://edgewarn-goes-tiles.invalid/')).reduce((n, [, b]) => n + b.byteLength, 0);

/** 12-bit codes on a smooth field with fill in one corner, like a decoded ABI tile. */
function bandTile() {
    const codes = new Uint16Array(W * W);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) codes[y * W + x] = x < 20 && y < 20 ? 65535 : Math.round(2000 + 900 * Math.sin(x / 40) * Math.cos(y / 55));
    return codes;
}

test('band and fused tiles come back bit for bit, with their size and meta, and are stored smaller', async () => {
    const storage = new FakeCacheStorage();
    const cache = make(storage);
    const codes = bandTile();
    const grid = { width: 2500, height: 1500, fill: 65535 };
    assert.ok(await cache.put('band', codes.slice().buffer, 'u16', W, W, grid));
    const rgba = new Uint8Array(W * W * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 6) & 255));
    assert.ok(await cache.put('fused', rgba.slice().buffer, 'rgba8', W, W));

    const band = await cache.get('band');
    assert.deepEqual(new Uint16Array(band.data), codes);
    assert.deepEqual([band.width, band.height, band.meta], [W, W, grid]);
    const fused = await cache.get('fused');
    assert.deepEqual(new Uint8Array(fused.data), rgba);
    assert.equal(fused.meta, null);
    assert.ok(payloadBytes(storage) < (codes.byteLength + rgba.byteLength) / 4, `stored ${payloadBytes(storage)} bytes`);
    assert.equal(await cache.get('absent'), null);
});

test('the input buffer may be transferred as soon as put returns', async () => {
    const cache = make(new FakeCacheStorage());
    const codes = bandTile();
    const buffer = codes.slice().buffer;
    const stored = cache.put('t', buffer, 'u16', W, W);
    structuredClone(buffer, { transfer: [buffer] }); // detaches it, as postMessage does
    assert.equal(buffer.byteLength, 0);
    assert.ok(await stored);
    assert.deepEqual(new Uint16Array((await cache.get('t')).data), codes);
});

test('kept tiles are gone after six hours, and opening the store deletes the old raw-bytes cache', async () => {
    let now = 1000;
    const storage = new FakeCacheStorage();
    await storage.open('goes-bands-v1');
    const cache = make(storage, () => now);
    assert.ok(await cache.put('t', new Uint16Array(16).buffer, 'u16', 4, 4));
    assert.deepEqual(await storage.keys(), [GOES_TILE_CACHE_VERSION]);
    now += CACHE_RETENTION_MS - 1;
    assert.ok(await cache.get('t'));
    now++;
    assert.equal(await cache.get('t'), null);
});

test('no Cache Storage keeps nothing and every read misses', async () => {
    const cache = make(null);
    assert.equal(await cache.put('t', new Uint16Array(4).buffer, 'u16', 2, 2), false);
    assert.equal(await cache.get('t'), null);
});
