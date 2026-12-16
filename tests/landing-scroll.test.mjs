import assert from 'node:assert/strict';
import test from 'node:test';
import { scrollProgress, stepAt, stepPosition } from '../src/components/Landing/scene/scroll.ts';
import { frameEase } from '../src/components/Landing/scene/shared.ts';

test('scroll progress runs 0 to 1 after the lead and holds outside the track', () => {
    assert.equal(scrollProgress(-100, 1000), 0);
    assert.equal(scrollProgress(500, 1000), 0.5);
    assert.equal(scrollProgress(2000, 1000), 1);
    assert.equal(scrollProgress(250, 1000, 0.25), 0);
    assert.equal(scrollProgress(625, 1000, 0.25), 0.5);
});

test('the continuous position is a whole number mid-step and rounds to the step', () => {
    for (const step of [0, 1, 2, 3]) {
        const middle = (step + 0.5) / 4;
        assert.equal(stepPosition(middle, 4), step);
        assert.equal(stepAt(middle, 4), step);
    }
    assert.equal(stepPosition(0, 4), 0);
    assert.equal(stepPosition(1, 4), 3);
    assert.equal(stepAt(1, 4), 3);
    assert.equal(stepPosition(0.5, 4), 1.5);
});

test('easing covers the same distance in the same time at 60 Hz and 120 Hz', () => {
    const remaining = (hz, frames) => {
        let left = 1, last = 0;
        for (let i = 1; i <= frames; i++) {
            const time = (i * 1000) / hz;
            left *= 1 - frameEase(0.14, time, last);
            last = time;
        }
        return left;
    };
    // the first frame of a run counts as one 60 Hz frame at either rate, so compare the frames after it
    assert.ok(Math.abs(remaining(60, 31) / remaining(60, 1) - remaining(120, 61) / remaining(120, 1)) < 1e-9);
    assert.ok(frameEase(0.14, 100_000, 1) < 1);
});
