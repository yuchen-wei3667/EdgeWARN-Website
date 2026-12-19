import assert from 'node:assert/strict';
import test from 'node:test';
import { createWheelSteps } from '../src/components/WhatsNew/wheelSteps.ts';

// The wheel over the "What's new" modal: it scrolls the notes, and moves between versions once they have no room.

const tick = (now, over = {}) => ({ now, delta: 60, inNotes: true, notesCanScroll: false, ...over });

test('a flick that scrolled the notes stops at their end, and the next one moves a version', () => {
    const step = createWheelSteps();
    assert.equal(step(tick(0, { notesCanScroll: true })), 'scroll');
    for (let now = 16; now < 1000; now += 16) assert.equal(step(tick(now)), 0, `stepped at ${now} ms`);
    assert.equal(step(tick(1300)), 1);
});

test('notes with nothing to scroll step at once, then wait before the next version', () => {
    const step = createWheelSteps();
    assert.equal(step(tick(0)), 1);
    assert.equal(step(tick(100)), 0);
    assert.equal(step(tick(400, { delta: -60 })), -1);
});

test('the wheel over the version rail moves versions even right after the notes scrolled', () => {
    const step = createWheelSteps();
    step(tick(0, { notesCanScroll: true }));
    assert.equal(step(tick(16, { inNotes: false })), 1);
});

test('small movements add up within one gesture only', () => {
    const step = createWheelSteps();
    assert.equal(step(tick(0, { delta: 30 })), 0);
    assert.equal(step(tick(50, { delta: 30 })), 1);
    assert.equal(step(tick(1000, { delta: 30 })), 0);
    assert.equal(step(tick(1500, { delta: 30 })), 0);
});
