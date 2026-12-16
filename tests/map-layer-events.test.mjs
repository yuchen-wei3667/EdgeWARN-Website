import test from 'node:test';
import assert from 'node:assert/strict';
import { MapLayerEvents } from '../src/components/Map/layers/tiles/layerEvents.ts';

function fakeMap() {
    const moves = new Set();
    const canvas = new EventTarget();
    return {
        moves, canvas,
        on: (type, fn) => { assert.equal(type, 'move'); moves.add(fn); },
        off: (type, fn) => { assert.equal(type, 'move'); moves.delete(fn); },
        getCanvas: () => canvas,
        move() { for (const fn of [...moves]) fn(); },
    };
}

test('context loss is flagged and prevented, and restore runs the layer handler', () => {
    const map = fakeMap();
    let restored = 0;
    const events = new MapLayerEvents({ onContextRestored: () => { restored++; events.contextLost = false; } });
    events.attach(map);
    assert.equal(map.moves.size, 0, 'a layer without onSettled does not follow moves');
    const lost = new Event('webglcontextlost', { cancelable: true });
    map.canvas.dispatchEvent(lost);
    assert.equal(lost.defaultPrevented, true);
    assert.equal(events.contextLost, true);
    map.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(restored, 1);
    assert.equal(events.contextLost, false);
    events.detach(map);
    map.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    map.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(events.contextLost, false, 'detached listeners no longer fire');
    assert.equal(restored, 1);
});

test('moves run onMove at once and onSettled once the camera is still', async () => {
    const map = fakeMap();
    const log = [];
    const events = new MapLayerEvents({
        onSettled: () => log.push('settled'), settleMs: () => 5, onMove: () => log.push('move'), onContextRestored: () => {},
    });
    events.attach(map);
    map.move();
    map.move();
    assert.deepEqual(log, ['move', 'move']);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(log, ['move', 'move', 'settled'], 'a burst of moves settles once');
    map.move();
    events.cancelSettle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(log, ['move', 'move', 'settled', 'move'], 'a cancelled settle never runs');
    events.detach(map);
    assert.equal(map.moves.size, 0);
});
