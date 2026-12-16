import assert from 'node:assert/strict';
import test from 'node:test';
import { ColumnCache } from '../../src/utils/sounding/sources/cache.ts';

const column = (validMs) => ({
    validMs, p: Float32Array.of(1000, 900), z: Float32Array.of(0, 1000), t: Float32Array.of(20, 10), td: Float32Array.of(10, 0),
    u: new Float32Array(2), v: new Float32Array(2), surface: { p: 1000, z: 0, t: 20, td: 10, u: 0, v: 0 },
});
const series = (initMs, i, validTimes, extra = {}) => ({
    model: 'hrrr', initMs, cell: { i, j: 5, lat: 35, lon: -97 }, type: 'open-meteo', columns: validTimes.map(column),
    validTimes: [1, 2, 3], complete: true, provenance: { urls: ['a'], bytes: 10 }, notes: [], ...extra,
});

test('a key names the source, model, run and snapped cell', () => {
    assert.equal(ColumnCache.keyOf(series(100, 7, [1])), 'open-meteo|hrrr|100|7,5');
    assert.equal(ColumnCache.key('open-meteo', 'hrrr', 100, 7, 5), ColumnCache.keyOf(series(100, 7, [1])));
});

test('reading more valid times of the same series merges columns in time order and adds the bytes', () => {
    const cache = new ColumnCache(4);
    cache.put(series(100, 7, [3, 1], { provenance: { urls: ['a'], bytes: 10 } }));
    const stored = cache.put(series(100, 7, [2], { provenance: { urls: ['b'], bytes: 5 } }));
    assert.deepEqual(stored.columns.map((c) => c.validMs), [1, 2, 3]);
    assert.deepEqual(stored.provenance, { urls: ['a', 'b'], bytes: 15 });
    const key = ColumnCache.keyOf(stored);
    assert.ok(cache.columnAt(key, 2) && cache.columnAt(key, 3));
    assert.equal(cache.columnAt(key, 9), undefined);
    assert.equal(cache.size, 1);
});

test('the least recently used series leaves first, and a read counts as use', () => {
    const cache = new ColumnCache(2);
    const [a, b, c] = [1, 2, 3].map((i) => cache.put(series(100, i, [1])));
    const keyA = ColumnCache.keyOf(a);
    assert.equal(cache.get(keyA), undefined, 'a was the oldest and left');
    assert.ok(cache.get(ColumnCache.keyOf(b)), 'reading b makes it the newest');
    cache.put(series(100, 4, [1]));
    assert.equal(cache.get(ColumnCache.keyOf(c)), undefined, 'c is now the oldest');
    assert.ok(cache.get(ColumnCache.keyOf(b)));
    assert.equal(cache.size, 2);
});

test('a different run or cell is a different entry', () => {
    const cache = new ColumnCache(8);
    cache.put(series(100, 7, [1]));
    cache.put(series(200, 7, [1]));
    cache.put(series(100, 8, [1]));
    assert.equal(cache.size, 3);
});
