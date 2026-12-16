import assert from 'node:assert/strict';
import test from 'node:test';
import { GpuTileStore } from '../src/components/Map/layers/tiles/GpuTileStore.ts';

const tile = (frame, n) => ({ frame, n });
const filled = () => {
    const store = new GpuTileStore(t => `${t.frame}/${t.n}`);
    for (let n = 0; n < 10; n++) store.enqueue(tile('A', n));
    for (let n = 0; n < 4; n++) store.enqueue(tile('B', n));
    return store;
};

test('drainUploads with a preference takes the preferred frame first, then the rest in arrival order', () => {
    const store = filled();
    const out = store.drainUploads(6, t => t.frame === 'B');
    assert.deepEqual(out.map(t => `${t.frame}${t.n}`), ['B0', 'B1', 'B2', 'B3', 'A0', 'A1']);
    assert.equal(store.pendingUploads, 8);
    assert.deepEqual(store.drainUploads(3).map(t => `${t.frame}${t.n}`), ['A2', 'A3', 'A4'], 'the rest keep their order');
});

test('drainUploads without a preference is unchanged', () => {
    const store = filled();
    assert.deepEqual(store.drainUploads(6).map(t => `${t.frame}${t.n}`), ['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
    assert.equal(store.drainUploads().length, 8);
    assert.equal(store.pendingUploads, 0);
});

test('a preference that matches nothing changes nothing', () => {
    const store = filled();
    assert.deepEqual(store.drainUploads(2, () => false).map(t => `${t.frame}${t.n}`), ['A0', 'A1']);
});
