import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { wantedSpcKeys } from '../src/components/Map/maplibre/useSPCMapLibreLayer.ts';

const all = { categorical: true, tornado: true, hail: true, wind: true };

test('only the active day is wanted, so scrolling days never leaves the previous one drawn', () => {
    const day1 = wantedSpcKeys(1, all);
    const day2 = wantedSpcKeys(2, all);
    assert.ok(day1.length > 0 && day2.length > 0);
    assert.ok(day1.every((key) => key.startsWith('day1')));
    assert.ok(day2.every((key) => !day1.includes(key)));
    assert.deepEqual(wantedSpcKeys(null, all), []);
});

test('types switched off, or that a day does not have, are not wanted', () => {
    assert.deepEqual(wantedSpcKeys(1, { categorical: true, tornado: false, hail: false, wind: false }), ['day1categorical']);
    assert.ok(wantedSpcKeys(4, all).every((key) => key.startsWith('day4')));
});

test('the hook removes every loaded key that is no longer wanted, and drops late fetches', () => {
    const hook = readFileSync(new URL('../src/components/Map/maplibre/useSPCMapLibreLayer.ts', import.meta.url), 'utf8');
    assert.match(hook, /if \(match && !wanted\.has\(key\)\) removeKey\(/);
    assert.match(hook, /!wantedRef\.current\.has\(key\)\) return;/);
});
