import assert from 'node:assert/strict';
import test from 'node:test';
import { getDataset } from '@edgewarn/web-utils/models';
import { viewerSteps } from '../src/utils/models/viewerFrames.ts';
import { parseViewerParams, serializeViewerParams } from '../src/utils/models/viewerParams.ts';
import { combinedSteps, comparisonParams, latestPublishedStepIndex, parseComparison, resizePanels, timeIndex } from '../src/components/ModelViewer/viewerComparison.ts';
import { syncViewerCameras } from '../src/components/ModelViewer/viewerCameras.ts';

const INIT = Date.UTC(2026, 9, 25, 12);
const HOUR = 3_600_000;
const base = { model: 'hrrr', product: 'mean', run: 'latest', field: getDataset('hrrr').defaultField, leadMinutes: 60, view: { lat: 40, lon: -75, zoom: 5 } };
const first = parseComparison(new URLSearchParams(), base).panels[0];

test('slower panels hold the preceding forecast between steps and advance at the next step', () => {
    const steps = [0, 3, 6, 9].map(hours => ({ validMs: INIT + hours * HOUR, minutes: hours * 60, published: true }));
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(hour => latestPublishedStepIndex(steps, INIT + hour * HOUR)), [0, 0, 0, 1, 1, 1, 2]);
    assert.equal(latestPublishedStepIndex(steps, INIT + 2.9 * HOUR), 0, 'a nearer future frame must not be used');
    assert.equal(latestPublishedStepIndex(steps, INIT + 12 * HOUR), 3, 'the last published frame remains available');
});

test('frame holding uses published valid times, including different runs and subhourly intervals', () => {
    const steps = [0, 15, 30, 45].map(minutes => ({ validMs: INIT + HOUR + minutes * 60_000, minutes, published: minutes !== 30 }));
    assert.equal(latestPublishedStepIndex(steps, INIT + HOUR + 35 * 60_000), 1);
    assert.equal(latestPublishedStepIndex(steps, INIT + HOUR + 45 * 60_000), 3);
    assert.equal(latestPublishedStepIndex(steps, INIT), -1, 'do not backfill with a future run');
    assert.equal(latestPublishedStepIndex(steps, null), -1);
    assert.equal(latestPublishedStepIndex([], INIT), -1);
    assert.equal(latestPublishedStepIndex(steps.map(step => ({ ...step, published: false })), INIT + 10 * HOUR), -1);
});

test('comparison timeline combines actual valid times across differing cycles and cadences', () => {
    const hourly = viewerSteps(getDataset('hrrr'), { initMs: INIT, published: 19 }, first.field);
    const quarter = viewerSteps(getDataset('hrrr-subh'), { initMs: INIT + HOUR, published: 5 }, first.field);
    const gfs = viewerSteps(getDataset('gfs'), { initMs: INIT - 6 * HOUR, published: 385 }, first.field);
    const merged = combinedSteps([hourly, quarter, gfs]);
    assert.deepEqual(merged.map(s => s.validMs), [...new Set([...hourly, ...quarter, ...gfs].map(s => s.validMs))].sort((a, b) => a - b));
    const minute15 = INIT + HOUR + 15 * 60_000;
    assert.ok(merged.some(s => s.validMs === minute15));
    assert.equal(hourly.find(s => s.validMs === minute15), undefined, 'an hourly panel has no exact match');
    assert.equal(merged.find(s => s.validMs === INIT).published, true);
    assert.equal(merged.at(-1).validMs, gfs.at(-1).validMs);
});

test('publication is merged with OR; disjoint ranges retain their gap', () => {
    const steps = combinedSteps([
        [{ validMs: INIT, minutes: 0, published: false }, { validMs: INIT + HOUR, minutes: 60, published: false }],
        [{ validMs: INIT, minutes: 360, published: true }, { validMs: INIT + 24 * HOUR, minutes: 1800, published: true }],
    ]);
    assert.deepEqual(steps.map(s => s.published), [true, false, true]);
    assert.equal(steps.length, 3);
    assert.equal(timeIndex(steps, INIT + HOUR, true), 0);
    assert.equal(timeIndex(steps, INIT + 12 * HOUR, true), 0, 'earlier wins ties');
    assert.equal(timeIndex([], INIT), -1);
});

test('new panels copy the active panel; shrinking preserves hidden selections and resets hidden focus', () => {
    const second = { ...first, model: 'gfs', showIsobars: true };
    const expanded = resizePanels([first, second], 4, 1);
    assert.deepEqual(expanded.panels, [first, second, second, second]);
    assert.notEqual(expanded.panels[2], second);
    const smaller = resizePanels(expanded.panels, 2, 3);
    assert.equal(smaller.active, 0);
    assert.deepEqual(resizePanels(smaller.panels, 4, 0).panels, expanded.panels);
});

test('split URLs round-trip independent selections, overlays, valid time and hidden panels', () => {
    const panels = [first, { ...first, model: 'refs', product: 'sprd', run: INIT, showBarbs: true }, { ...first, model: 'gfs', showIsobars: true }, first];
    const query = comparisonParams(base, 2, panels, 1, INIT + HOUR);
    const legacy = parseViewerParams(query);
    assert.equal(legacy.ok, true);
    const back = parseComparison(query, legacy.state);
    assert.equal(back.layout, 2);
    assert.equal(back.active, 1);
    assert.equal(back.validMs, INIT + HOUR);
    assert.deepEqual(back.panels, panels);
    assert.deepEqual(back.notes, []);
});

test('single-panel URLs retain legacy serialization and ignore split-specific parameters', () => {
    const query = comparisonParams(base, 1, [first], 0, INIT);
    assert.equal(query.toString(), serializeViewerParams(base).toString());
    query.set('panel1', 'model=gfs');
    query.set('valid', String(INIT));
    const back = parseComparison(query, base);
    assert.deepEqual(back.panels, [first]);
    assert.equal(back.validMs, null);
});

test('invalid split panel parameters use safe defaults and expose notices', () => {
    const back = parseComparison(new URLSearchParams({ layout: '4', active: '9', valid: 'bad', panel2: 'model=nope', panel3: 'model=gfs&field=NOPE' }), base);
    assert.equal(back.active, 0);
    assert.equal(back.validMs, null);
    assert.deepEqual(back.panels[1], first);
    assert.equal(back.panels[2].field, getDataset('gfs').defaultField);
    assert.equal(back.notes.length, 2);
});

function fakeMap() {
    const listeners = new Set();
    return {
        camera: { center: [-75, 40], zoom: 5, bearing: 0, pitch: 0 }, jumps: 0, listeners,
        getCenter() { return { lng: this.camera.center[0], lat: this.camera.center[1] }; },
        getZoom() { return this.camera.zoom; }, getBearing() { return this.camera.bearing; }, getPitch() { return this.camera.pitch; },
        jumpTo(camera) { this.camera = camera; this.jumps++; for (const move of listeners) move(); },
        on(_event, listener) { listeners.add(listener); }, off(_event, listener) { listeners.delete(listener); },
    };
}

test('movement from any of four panels updates every peer once, without feedback', () => {
    const maps = Array.from({ length: 4 }, fakeMap);
    let changes = 0;
    const stop = syncViewerCameras(maps, null, () => changes++);
    maps.forEach((source, i) => {
        const camera = { center: [-100 + i, 35 + i], zoom: 4 + i, pitch: i, bearing: i * 10 };
        source.jumpTo(camera);
        maps.forEach(map => assert.deepEqual(map.camera, camera));
    });
    assert.equal(changes, 4);
    assert.ok(maps.every(map => map.jumps === 5));
    stop();
    assert.ok(maps.every(map => map.listeners.size === 0));
    maps[0].jumpTo({ center: [0, 0], zoom: 1, pitch: 0, bearing: 0 });
    assert.notDeepEqual(maps[0].camera, maps[1].camera);
});

test('remounting panels inherits the saved shared camera', () => {
    const camera = { center: [140, -20], zoom: 3, bearing: 0, pitch: 0 };
    const maps = [fakeMap(), fakeMap()];
    const stop = syncViewerCameras(maps, camera, () => assert.fail('initialization should not notify movement'));
    maps.forEach(map => assert.deepEqual(map.camera, camera));
    stop();
});
