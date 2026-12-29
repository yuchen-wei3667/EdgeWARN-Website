import assert from 'node:assert/strict';
import test from 'node:test';
import { paceRepaints } from '../../src/components/ModelViewer/export/paceRepaints.ts';

/** A map whose draws are counted and whose GPU finishes only when told to. */
function pacedMap(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const listeners = { render: [], idle: [] };
    const fire = type => listeners[type].forEach(fn => fn());
    let busy = false;
    const gl = {
        TIMEOUT_EXPIRED: 1, SYNC_GPU_COMMANDS_COMPLETE: 2, isContextLost: () => false, flush() {}, deleteSync() {},
        fenceSync: () => { busy = true; return {}; }, clientWaitSync: () => busy ? 1 : 0,
    };
    const map = { draws: 0, getCanvas: () => ({ getContext: () => gl }), on: (type, fn) => listeners[type].push(fn), triggerRepaint() { map.draws++; fire('render'); } };
    const current = paceRepaints(map);
    return { map, current, idle: () => fire('idle'), finish: () => { busy = false; t.mock.timers.tick(10); } };
}

test('redraws asked for while the GPU is drawing become one, once it has finished', t => {
    const { map, finish } = pacedMap(t);
    map.triggerRepaint();
    for (let i = 0; i < 5; i++) map.triggerRepaint();
    t.mock.timers.tick(100);
    assert.equal(map.draws, 1, 'the GPU is still on the first draw');
    finish();
    assert.equal(map.draws, 2);
    finish();
    assert.equal(map.draws, 2, 'nothing more was asked for');
    map.triggerRepaint();
    assert.equal(map.draws, 3, 'an idle GPU draws at once');
});

test('the canvas is current from the map going idle until something asks for a redraw, drawn yet or not', t => {
    const { map, current, idle, finish } = pacedMap(t);
    assert.equal(current(), false);
    map.triggerRepaint();
    assert.equal(current(), false);
    idle();
    assert.equal(current(), true);
    map.triggerRepaint();
    assert.equal(current(), false, 'a held redraw already makes it stale');
    finish();
    assert.equal(current(), false);
    idle();
    assert.equal(current(), true);
});
