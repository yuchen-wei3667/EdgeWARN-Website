import test from 'node:test';
import assert from 'node:assert/strict';
import { subscribeStyleRecovery } from '../src/components/Map/maplibre/styleRecovery.ts';
import { isStyleReady } from '../src/components/Map/maplibre/geojsonUtils.ts';

test('parsed styles remain writable while restored sources are loading', () => {
    assert.equal(isStyleReady({ getStyle: () => ({ version: 8, sources: {}, layers: [] }), isStyleLoaded: () => false }), true);
    assert.equal(isStyleReady({ getStyle: () => undefined }), false);
});

function fakeMap(ready = true) {
    const listeners = new Map();
    return {
        ready,
        isStyleLoaded() { return this.ready; },
        on(event, fn) {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event).add(fn);
        },
        off(event, fn) { listeners.get(event)?.delete(fn); },
        emit(event) { for (const fn of listeners.get(event) ?? []) fn(); },
        listenerCount() { return [...listeners.values()].reduce((n, set) => n + set.size, 0); },
    };
}

test('paint and source events never start recovery, even while sources are loading', async () => {
    const map = fakeMap(false);
    let calls = 0;
    const stop = subscribeStyleRecovery(map, () => calls++);
    for (let i = 0; i < 100; i++) map.emit('styledata');
    map.ready = true;
    map.emit('sourcedata');
    await Promise.resolve();
    assert.equal(calls, 0);
    stop();
});

test('style replacement waits for readiness and recovers once without feedback', async () => {
    const map = fakeMap(false);
    let calls = 0;
    const stop = subscribeStyleRecovery(map, () => {
        calls++;
        map.emit('styledata');
        map.emit('sourcedata');
    });
    map.emit('style.load');
    await Promise.resolve();
    assert.equal(calls, 0);
    map.ready = true;
    map.emit('sourcedata');
    map.emit('styledata');
    await Promise.resolve();
    map.emit('load');
    await Promise.resolve();
    assert.equal(calls, 1);
    map.emit('style.load');
    await Promise.resolve();
    assert.equal(calls, 2);
    stop();
});

test('initial load recovers when subscription missed style.load', async () => {
    const map = fakeMap();
    let calls = 0;
    const stop = subscribeStyleRecovery(map, () => calls++);
    map.emit('load');
    await Promise.resolve();
    assert.equal(calls, 1);
    stop();
});

test('cleanup cancels queued recovery and removes all listeners', async () => {
    const map = fakeMap();
    let calls = 0;
    const stop = subscribeStyleRecovery(map, () => calls++);
    map.emit('style.load');
    stop();
    await Promise.resolve();
    assert.equal(calls, 0);
    assert.equal(map.listenerCount(), 0);
});

test('initial: runs at once on a usable style', async () => {
    const map = fakeMap(true);
    let calls = 0;
    const stop = subscribeStyleRecovery(map, () => calls++, { initial: true });
    await Promise.resolve();
    assert.equal(calls, 1);
    stop();
});

test('initial: waits for a loading style instead of touching it (NOHRSC "Style is not done loading")', async () => {
    const map = fakeMap(false);
    let calls = 0;
    const stop = subscribeStyleRecovery(map, () => {
        assert.equal(map.isStyleLoaded(), true, 'recover ran before the style was usable');
        calls++;
    }, { initial: true });
    await Promise.resolve();
    assert.equal(calls, 0);
    map.ready = true;
    map.emit('sourcedata');
    await Promise.resolve();
    assert.equal(calls, 1);
    stop();
});

test('the NOHRSC hook adds its sources only through style recovery', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/components/Map/maplibre/useNOHRSCMapLibreLayer.ts', import.meta.url), 'utf8');
    const effect = source.slice(source.indexOf('export function useNOHRSCMapLibreLayer'));
    assert.match(effect, /subscribeStyleRecovery\(map, handleStyle, \{ initial: true \}\)/);
    // syncWmsSubLayer adds sources; outside handleStyle it would run mid-load.
    const outside = effect.replace(/const handleStyle = \(\) => \{[\s\S]*?\n        \};/, '');
    assert.doesNotMatch(outside, /syncWmsSubLayer\(/);
});
