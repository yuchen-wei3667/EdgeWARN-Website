import assert from 'node:assert/strict';
import test from 'node:test';

import { bindingFor, mayRun, SHORTCUTS, SOUNDING_SHORTCUTS, VIEWER_SHORTCUTS } from '../src/components/Map/keyboard/shortcutRegistry.ts';

const press = (key, extra = {}) => ({ key, repeat: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, ...extra });
const keysOf = (defs) => defs.flatMap((def) => def.keys.map((key) => key.toLowerCase()));

test('no key means two things on the /sounding page, and no id repeats', () => {
    const keys = keysOf(SOUNDING_SHORTCUTS);
    assert.deepEqual(keys.filter((key, k) => keys.indexOf(key) !== k), []);
    const ids = SOUNDING_SHORTCUTS.map((def) => def.id);
    assert.deepEqual(ids.filter((id, k) => ids.indexOf(id) !== k), []);
});

test('the /sounding page answers to L C P E D ? 1-4 R, Space and the arrows', () => {
    const keys = new Set(keysOf(SOUNDING_SHORTCUTS));
    for (const key of ['l', 'c', 'p', 'e', 'd', '?', '1', '2', '3', '4', 'r', ' ', 'arrowleft', 'arrowright', 'escape']) assert.ok(keys.has(key), key);
    assert.equal(bindingFor(press('1'), SOUNDING_SHORTCUTS).id, 'sounding.parcel.sb');
    assert.equal(bindingFor(press('4'), SOUNDING_SHORTCUTS).id, 'sounding.parcel.eff');
    assert.equal(bindingFor(press('R'), SOUNDING_SHORTCUTS).id, 'sounding.reset');
    assert.equal(bindingFor(press(' '), SOUNDING_SHORTCUTS).id, 'timeline.play');
    assert.equal(bindingFor(press('ArrowRight'), SOUNDING_SHORTCUTS).id, 'timeline.forward');
    assert.equal(bindingFor(press('l', { ctrlKey: true }), SOUNDING_SHORTCUTS), null);
});

test('the viewer gained K for the sounding and nothing else collides with it', () => {
    const keys = keysOf(VIEWER_SHORTCUTS);
    assert.deepEqual(keys.filter((key, k) => keys.indexOf(key) !== k), []);
    assert.equal(bindingFor(press('k'), VIEWER_SHORTCUTS).id, 'viewer.sounding');
    assert.equal(bindingFor(press('K'), VIEWER_SHORTCUTS).id, 'viewer.sounding');
    assert.equal(VIEWER_SHORTCUTS.find((def) => def.id === 'viewer.sounding').desktopOnly, true);
});

test('the map and the model viewer do not list the sounding page keys, and the map has no K', () => {
    assert.ok(!SHORTCUTS.some((def) => def.id.startsWith('sounding.') || def.id === 'viewer.sounding'));
    assert.ok(!VIEWER_SHORTCUTS.some((def) => def.id.startsWith('sounding.')));
    assert.equal(bindingFor(press('k'), SHORTCUTS), null);
    // L is the viewer's own Locations key, not the sounding page's Location key.
    assert.equal(bindingFor(press('l'), VIEWER_SHORTCUTS).id, 'viewer.locations');
});

test('typing in a field keeps the letters, and Space stays with a focused button', () => {
    const field = { tagName: 'INPUT', parentElement: null, getAttribute: () => null, hasAttribute: () => false };
    const button = { tagName: 'BUTTON', parentElement: null, getAttribute: () => null, hasAttribute: () => false };
    const parcel = SOUNDING_SHORTCUTS.find((def) => def.id === 'sounding.parcel.ml');
    assert.equal(mayRun(parcel, press('2'), field), false);
    assert.equal(mayRun(parcel, press('2'), null), true);
    const play = SOUNDING_SHORTCUTS.find((def) => def.id === 'timeline.play');
    assert.equal(mayRun(play, press(' '), button), false);
});
