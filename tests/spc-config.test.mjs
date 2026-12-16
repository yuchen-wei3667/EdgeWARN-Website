import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSpcConfig } from '../src/utils/spcConfig.ts';

const categorical = { categorical: true, tornado: false, hail: false, wind: false };
const off = { categorical: false, tornado: false, hail: false, wind: false };

test('enabling any SPC hazard clears categorical', () => {
    for (const hazard of ['tornado', 'hail', 'wind']) {
        assert.deepEqual(resolveSpcConfig(categorical, { ...categorical, [hazard]: true }), { ...off, [hazard]: true });
    }
});

test('enabling categorical clears all SPC hazards', () => {
    const hazards = { ...off, tornado: true, hail: true, wind: true };
    assert.deepEqual(resolveSpcConfig(hazards, { ...hazards, categorical: true }), categorical);
});

test('hazards can be combined and independently disabled', () => {
    const tornado = { ...off, tornado: true };
    const combined = { ...tornado, wind: true };
    assert.deepEqual(resolveSpcConfig(tornado, combined), combined);
    assert.deepEqual(resolveSpcConfig(combined, { ...combined, tornado: false }), { ...off, wind: true });
    assert.deepEqual(resolveSpcConfig(tornado, off), off);
    assert.deepEqual(resolveSpcConfig(categorical, off), off);
});
