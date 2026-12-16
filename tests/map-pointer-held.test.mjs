import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createPointerTracker } from '../src/components/Map/keyboard/pointerHeld.ts';

test('one finger lifting does not release while another is still down', () => {
    const tracker = createPointerTracker();
    tracker.down(1);
    tracker.down(2);
    tracker.up(1);
    assert.equal(tracker.held(), true);
    tracker.up(2);
    assert.equal(tracker.held(), false);
});

test('a pointer-up for a pointer never seen does nothing', () => {
    const tracker = createPointerTracker();
    tracker.up(7);
    assert.equal(tracker.held(), false);
});

test('reset clears every pointer, for blur and context menus that never send a pointer-up', () => {
    const tracker = createPointerTracker();
    tracker.down(1);
    tracker.down(2);
    tracker.reset();
    assert.equal(tracker.held(), false);
});

test('the module listens for blur and context menus, and tracks pointer ids', () => {
    const source = readFileSync(new URL('../src/components/Map/keyboard/pointerHeld.ts', import.meta.url), 'utf8');
    assert.match(source, /addEventListener\('blur', \(\) => tracker\.reset\(\)\)/);
    assert.match(source, /addEventListener\('contextmenu', \(\) => tracker\.reset\(\), true\)/);
    assert.match(source, /tracker\.down\(event\.pointerId\)/);
    assert.match(source, /tracker\.up\(event\.pointerId\)/);
});
