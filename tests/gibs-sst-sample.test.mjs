import test from 'node:test';
import assert from 'node:assert/strict';

import { lonLatToTile, sstValueForPixel } from '../src/utils/gibs/sstSample.ts';

test('a pixel on the ramp maps to the stop whose colour it is', () => {
    assert.equal(sstValueForPixel(45, 0, 28), 0);
    assert.equal(sstValueForPixel(255, 131, 0), 25.2);
    assert.equal(sstValueForPixel(110, 3, 0), 31.8);
});

test('land and off-ramp pixels report no value', () => {
    // GIBS writes land as transparent black.
    assert.equal(sstValueForPixel(0, 0, 0, 0), null);
    assert.equal(sstValueForPixel(255, 255, 255), null);
    assert.equal(sstValueForPixel(0, 0, 255), null);
});

test('a surface point lands in the right tile, with fractions across it', () => {
    assert.deepEqual(lonLatToTile(0, 0, 1), { x: 1, y: 1, fx: 0, fy: 0 });
    const tile = lonLatToTile(40.496, -105.864, 7);
    assert.equal(tile.x, 26);
    assert.equal(tile.y, 48);
    assert.ok(tile.fx > 0 && tile.fx < 1);
    assert.ok(tile.fy > 0 && tile.fy < 1);
});

test('the poles clamp into the last row instead of running past the grid', () => {
    assert.equal(lonLatToTile(90, 179.999, 5).y, 0);
    assert.equal(lonLatToTile(-90, 179.999, 5).y, 31);
});
