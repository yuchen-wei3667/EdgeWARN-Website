import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_FIELDS, inputsFor, isVectorField } from '@edgewarn/web-utils/models';
import { getDataset, VIEWER_MODEL_IDS } from '@edgewarn/web-utils/models';
import { modelFrameId } from '../src/utils/models/protocol.ts';
import { MODEL_STREAMLINE_STYLE } from '../src/config/modelFieldToolStyle.ts';
import {
    arrowImage, separationAt, streamlineCoverage, streamlineFeatures, streamlineFrame, streamlineView, canTraceStreamlines,
} from '../src/components/ModelViewer/fieldTools/streamlineView.ts';
import {
    addCorner, AREA_HISTOGRAM_BINS, AREA_PERCENTILES, areaKey, boxDraft, closeDraft, draftFeatures, draftPolygon, EMPTY_DRAFT, formatStat, removeCorner, summarizeSamples, viewBox,
} from '../src/components/ModelViewer/fieldTools/areaStats.ts';

/** A model of the registry with a deterministic product and pressure-level winds, found by its config rather than its name. */
const deterministic = VIEWER_MODEL_IDS.find((id) => !getDataset(id).ensemble && MODEL_FIELDS.some((f) => isVectorField(f, id) && inputsFor(f, id)[0].level === '500 mb'));
const fieldAt = (model, level, vector) => MODEL_FIELDS.find((f) => f.models.includes(model) && !f.overlay && isVectorField(f, model) === vector && inputsFor(f, model)[0].level === level);

test('streamlines trace a wind field itself, never a scalar at its level', () => {
    const wind500 = fieldAt(deterministic, '500 mb', true);
    const scalar500 = fieldAt(deterministic, '500 mb', false);
    assert.ok(wind500 && scalar500);
    assert.equal(canTraceStreamlines(wind500.id, deterministic, 'mean'), true);
    assert.equal(canTraceStreamlines(scalar500.id, deterministic, 'mean'), false);
    assert.equal(canTraceStreamlines('no such field', deterministic, 'mean'), false);
});

test('spread, chance and computed means of a wind are not traced; members are', () => {
    for (const id of VIEWER_MODEL_IDS) {
        const dataset = getDataset(id);
        if (!dataset.ensemble) continue;
        const wind = fieldAt(id, '850 mb', true);
        if (!wind) continue;
        assert.equal(canTraceStreamlines(wind.id, id, 'sprd'), false, id);
        assert.equal(canTraceStreamlines(wind.id, id, 'exceed'), false, id);
        if (dataset.ensembles.includes('member')) assert.equal(canTraceStreamlines(wind.id, id, 'member'), true, id);
        if (dataset.ensemble.stats === 'computed') assert.equal(canTraceStreamlines(wind.id, id, 'mean'), false, id);
    }
});

test('the streamline frame is the wind frame itself, and none for a scalar or a comparison', () => {
    const wind500 = fieldAt(deterministic, '500 mb', true);
    const frame = { model: deterministic, product: 'mean', fieldId: wind500.id, initMs: 1e12, minutes: 180 };
    assert.equal(modelFrameId(streamlineFrame(frame)), modelFrameId(frame));
    assert.equal(streamlineFrame({ ...frame, fieldId: fieldAt(deterministic, '500 mb', false).id }), null);
    assert.equal(streamlineFrame({ ...frame, compare: { operands: [] } }), null);
    assert.equal(streamlineFrame(null), null);
});

test('separation is a fixed spacing on screen, within its bounds, halving with each zoom step', () => {
    const z4 = separationAt(4, 40);
    const z5 = separationAt(5, 40);
    assert.ok(Math.abs(z4 / z5 - 2) < 0.1, `${z4} ${z5}`);
    assert.equal(separationAt(0, 0), MODEL_STREAMLINE_STYLE.maxSeparationKm);
    assert.equal(separationAt(18, 40), MODEL_STREAMLINE_STYLE.minSeparationKm);
    assert.ok(separationAt(6, 60) < separationAt(6, 20), 'a pixel covers less ground nearer the pole');
});

test('the view is clipped to a regional coverage, wraps to one world and rounds so a nudge keeps its key', () => {
    const coverage = [-134, 21, -61, 53];
    const view = streamlineView({ west: -150, south: 10, east: -90, north: 60 }, 4, coverage);
    assert.deepEqual(view.bounds, { west: -134, south: 21, east: -90, north: 53 });
    const nudged = streamlineView({ west: -150.001, south: 10.002, east: -90.001, north: 60 }, 4, coverage);
    assert.equal(nudged.key, view.key);
    assert.equal(streamlineView({ west: 10, south: 10, east: 40, north: 30 }, 4, coverage), null);
    // A second world copy of the same place.
    assert.deepEqual(streamlineView({ west: 210, south: 30, east: 240, north: 40 }, 5, null).bounds, { west: -150, south: 30, east: -120, north: 40 });
    // A grid across the antimeridian (east above 180) meets a view that crosses it.
    const across = streamlineView({ west: 170, south: 50, east: 200, north: 70 }, 4, [156, 41, 244, 77]);
    assert.deepEqual(across.bounds, { west: 170, south: 50, east: 200, north: 70 });
    // Zoomed far out on a global model: the whole world, short of the poles.
    assert.deepEqual(streamlineView({ west: -400, south: -90, east: 400, north: 90 }, 0, null).bounds, { west: -180, south: -85, east: 180, north: 85 });
    assert.deepEqual(streamlineCoverage(deterministic) === null, getDataset(deterministic).capabilities.coverage === 'global');
});

test('lines become GeoJSON with their mean speed', () => {
    const fc = streamlineFeatures([{ coordinates: [[-95, 38], [-94, 38.5], [-93, 39]], speeds: [4, 5, 6] }]);
    assert.equal(fc.features.length, 1);
    assert.deepEqual(fc.features[0].geometry.coordinates[2], [-93, 39]);
    assert.equal(fc.features[0].properties.speed, 5);
});

test('the arrowhead points along +x: filled at its base, empty past its tip and at the corners', () => {
    const size = 18;
    const { width, height, data } = arrowImage(size, [255, 255, 255, 255], [0, 0, 0, 200]);
    assert.equal(width, size);
    assert.equal(height, size);
    const alpha = (x, y) => data[(y * size + x) * 4 + 3];
    assert.equal(alpha(6, 9), 255, 'inside');
    assert.equal(alpha(17, 9), 0, 'past the tip');
    assert.equal(alpha(1, 1), 0, 'corner');
    assert.equal(alpha(15, 2), 0, 'beside the tip');
    // Wider at the base than near the tip.
    const across = (x) => Array.from({ length: size }, (_, y) => alpha(x, y) > 0).filter(Boolean).length;
    assert.ok(across(5) > across(13));
});

test('an outline takes corners while open, closes with three or more, and becomes one closed ring', () => {
    let draft = EMPTY_DRAFT;
    draft = addCorner(draft, [-100, 35]);
    draft = addCorner(draft, [-90, 35]);
    assert.equal(closeDraft(draft), null);
    assert.equal(draftPolygon(draft), null);
    draft = addCorner(draft, [-95, 42]);
    draft = addCorner(draft, [-97, 41]);
    draft = removeCorner(draft);
    const closed = closeDraft(draft);
    assert.ok(closed.closed);
    assert.deepEqual(draftPolygon(closed), { type: 'Polygon', coordinates: [[[-100, 35], [-90, 35], [-95, 42], [-100, 35]]] });
    // A closed outline takes no more corners.
    assert.equal(addCorner(closed, [0, 0]), closed);
    assert.equal(removeCorner(closed), closed);
});

test('the outline draws its edges to the pointer while open, and the area once closed', () => {
    const open = { corners: [[-100, 35], [-90, 35]], closed: false };
    const parts = (fc) => fc.features.map((f) => f.properties.part);
    const drawn = draftFeatures(open, [-95, 40]);
    assert.deepEqual(parts(drawn), ['draft', 'corner', 'corner']);
    assert.deepEqual(drawn.features[0].geometry.coordinates.at(-1), [-95, 40]);
    assert.equal(drawn.features[1].properties.first, true);
    assert.deepEqual(parts(draftFeatures({ corners: [[-100, 35]], closed: false }, null)), ['corner']);
    const closed = closeDraft({ corners: [...open.corners, [-95, 42]], closed: false });
    assert.deepEqual(parts(draftFeatures(closed, [-95, 40])), ['area', 'corner', 'corner', 'corner']);
});

test('the visible map becomes a box, across the antimeridian or around the world', () => {
    assert.deepEqual(viewBox({ west: -110, south: 30, east: -80, north: 45 }), { west: -110, south: 30, east: -80, north: 45 });
    assert.deepEqual(viewBox({ west: 170, south: 50, east: 200, north: 70 }), { west: 170, south: 50, east: -160, north: 70 });
    assert.deepEqual(viewBox({ west: -300, south: -95, east: 300, north: 95 }), { west: -180, south: -90, east: 180, north: 90 });
    assert.deepEqual(viewBox({ west: 0, south: 0, east: 180, north: 10 }), { west: 0, south: 0, east: 180, north: 10 });
    // Drawn as an outline that runs on past 180, so it does not wrap the other way round the world.
    assert.deepEqual(boxDraft({ west: 170, south: 50, east: -160, north: 70 }).corners[1], [200, 50]);
});

test('areas key by their rounded corners', () => {
    const box = { west: -110, south: 30, east: -80, north: 45 };
    assert.equal(areaKey(box), areaKey({ ...box, west: -110.00001 }));
    assert.notEqual(areaKey(box), areaKey({ ...box, west: -110.01 }));
    const polygon = draftPolygon(closeDraft({ corners: [[-100, 35], [-90, 35], [-95, 42]], closed: false }));
    assert.notEqual(areaKey(polygon), areaKey(box));
    assert.match(areaKey(polygon), /^-100\.0000 35\.0000,/);
});

test('statistics come out in display units, area-weighted, with coverage at or above the threshold', () => {
    // Four cells in °C, one twice the area of the others.
    const samples = { values: new Float64Array([0, 10, 20, 30]), weightsKm2: new Float64Array([1, 1, 1, 2]), cells: new Uint32Array([0, 1, 2, 3]), missing: 1 };
    const toF = (c) => c * 9 / 5 + 32;
    const { stats, histogram, coverage } = summarizeSamples(samples, toF, 60);
    assert.equal(stats.count, 4);
    assert.equal(stats.missing, 1);
    assert.equal(stats.areaKm2, 5);
    assert.equal(stats.min, 32);
    assert.equal(stats.max, 86);
    assert.ok(Math.abs(stats.mean - toF((0 + 10 + 20 + 60) / 5)) < 1e-9);
    assert.deepEqual(Object.keys(stats.percentiles).map(Number), [...AREA_PERCENTILES]);
    // 68 and 86 °F are at or above 60 °F: 3 of 5 km².
    assert.ok(Math.abs(coverage - 0.6) < 1e-9);
    assert.equal(histogram.counts.length, AREA_HISTOGRAM_BINS);
    assert.equal(histogram.counts.reduce((a, b) => a + b, 0), 4);
    // The worker's samples are not changed in place.
    assert.equal(samples.values[3], 30);
    assert.equal(summarizeSamples(samples, (v) => v, null).coverage, null);
    const none = summarizeSamples({ values: new Float64Array(0), weightsKm2: new Float64Array(0), cells: new Uint32Array(0), missing: 3 }, (v) => v, 5);
    assert.equal(none.stats.count, 0);
    assert.equal(none.histogram, null);
});

test('statistics print with fewer decimals as they grow', () => {
    assert.equal(formatStat(null), '–');
    assert.equal(formatStat(NaN), '–');
    assert.equal(formatStat(0), '0');
    assert.equal(formatStat(0.01234), '0.012');
    assert.equal(formatStat(5.678), '5.68');
    assert.equal(formatStat(-12.34), '-12.3');
    assert.equal(formatStat(5640.2), '5,640');
});
