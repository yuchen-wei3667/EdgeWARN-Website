import test from 'node:test';
import assert from 'node:assert/strict';
import { getDataset } from '@edgewarn/web-utils/models';
import {
    formatRunId, parseLeadHours, parseRunId, parseViewerParams, serializeViewerParams,
} from '../../src/utils/models/viewerParams.ts';
import {
    leadLabel, nearestPublishedIndex, nearestStepIndex, playbackWindow, stepFrom, viewerFrame, viewerSteps,
} from '../../src/utils/models/viewerFrames.ts';

const q = (obj) => new URLSearchParams(obj);
const INIT = Date.UTC(2026, 9, 25, 12);
const FULL = { initMs: INIT, published: 385 };

// ── URL state ──

test('no parameters: the first viewer model on its defaults', () => {
    const r = parseViewerParams(q({}));
    assert.equal(r.ok, true);
    assert.deepEqual(r.state, { model: 'hrrr', product: 'mean', run: 'latest', field: 'HRRR_TMP_2M', leadMinutes: null, view: null });
    assert.deepEqual(r.notes, []);
});

test('a full link round-trips', () => {
    const state = { model: 'gfs', product: 'mean', run: INIT, field: 'HRRR_REFC', leadMinutes: 1440, view: { lat: 38.5, lon: -97.25, zoom: 4.5 } };
    const text = serializeViewerParams(state).toString();
    assert.equal(text, 'model=gfs&run=2026102512&field=HRRR_REFC&fh=24&lat=38.500&lon=-97.250&zoom=4.50');
    const back = parseViewerParams(new URLSearchParams(text));
    assert.deepEqual(back, { ok: true, state, notes: [] });
});

test('defaults are left out of a link', () => {
    const text = serializeViewerParams({ model: 'refs', product: 'mean', run: 'latest', field: getDataset('refs').defaultField, leadMinutes: null, view: null }).toString();
    assert.equal(text, 'model=refs');
    assert.match(serializeViewerParams({ model: 'refs', product: 'sprd', run: 'latest', field: getDataset('refs').defaultField, leadMinutes: 375, view: null }).toString(), /product=sprd.*fh=6\.25/);
});

test('an unknown model is an error naming the ones there are', () => {
    const r = parseViewerParams(q({ model: 'nope' }));
    assert.equal(r.ok, false);
    assert.match(r.message, /^Unknown model "nope"\. Available: .*GFS \(gfs\)/);
});

test('a bad field, run, product or position is dropped with a note and the defaults stand', () => {
    const r = parseViewerParams(q({ model: 'gfs', field: 'NO_SUCH', run: '2026102513', product: 'sprd', fh: 'soon', lat: '95', lon: '10' }));
    assert.equal(r.ok, true);
    assert.deepEqual([r.state.field, r.state.run, r.state.product, r.state.leadMinutes, r.state.view], ['HRRR_TMP_2M', 'latest', 'mean', null, null]);
    assert.equal(r.notes.length, 5);
});

test('old field names resolve, and a field the model lacks is a note', () => {
    assert.equal(parseViewerParams(q({ model: 'gfs', field: 'Temperature 2m' })).state.field, 'HRRR_TMP_2M');
    assert.equal(parseViewerParams(q({ model: 'gfs', field: 'HRRR_DPT_500MB' })).notes.length, 1);
    assert.equal(parseViewerParams(q({ model: 'gfs', field: 'APCP_6H' })).state.field, 'APCP_6H');
});

test('run ids are real UTC hours of a cycle the model runs', () => {
    assert.equal(parseRunId('2026102512'), INIT);
    assert.equal(parseRunId('2026102525'), null);
    assert.equal(parseRunId('2026023012'), null);
    assert.equal(parseRunId('latest'), null);
    assert.equal(formatRunId(INIT), '2026102512');
    assert.equal(parseViewerParams(q({ model: 'gfs', run: '2026102513' })).state.run, 'latest', 'GFS does not run at 13Z');
    assert.equal(parseViewerParams(q({ model: 'gfs', run: '2026102518' })).state.run, Date.UTC(2026, 9, 25, 18));
});

test('lead times: 24, 24h, F24, F024, "F 24h" (a + in a query), 6.25', () => {
    for (const text of ['24', '24h', 'F24', 'F024', 'F 24h', 'F+24h', ' 24 ']) assert.equal(parseLeadHours(text), 1440, text);
    assert.equal(parseLeadHours('6.25'), 375);
    for (const text of ['', '-3', 'x', '24 hours']) assert.equal(parseLeadHours(text), null, text);
    assert.equal(parseViewerParams(new URLSearchParams('model=gfs&fh=F+24h')).state.leadMinutes, 1440);
});

test('zoom is clamped and defaults when absent', () => {
    assert.equal(parseViewerParams(q({ lat: '10', lon: '20', zoom: '99' })).state.view.zoom, 22);
    assert.equal(parseViewerParams(q({ lat: '10', lon: '20' })).state.view.zoom, 3);
});

// ── Steps and frames ──

test('GFS is hourly to 120 h, then every 3 hours: 209 cells', () => {
    const steps = viewerSteps(getDataset('gfs'), FULL, 'HRRR_TMP_2M');
    assert.equal(steps.length, 209);
    assert.equal(steps[0].minutes, 0);
    assert.equal(steps[1].minutes, 60);
    assert.equal(steps[121].minutes, 123 * 60);
    assert.ok(steps.every((s) => s.published));
    assert.equal(steps[24].validMs, INIT + 24 * 3_600_000);
});

test('pending steps are marked by how far the run is published', () => {
    const steps = viewerSteps(getDataset('gfs'), { initMs: INIT, published: 7 }, 'HRRR_TMP_2M');
    assert.deepEqual([steps.filter((s) => s.published).length, steps[6].published, steps[7].published], [7, true, false]);
    assert.equal(viewerSteps(getDataset('gfs'), { initMs: INIT, published: 0 }, 'HRRR_TMP_2M').some((s) => s.published), false);
});

test('a windowed field has no analysis, and a thinned field only its own steps', () => {
    const gfs = getDataset('gfs');
    assert.equal(viewerSteps(gfs, FULL, 'APCP_TOTAL')[0].minutes, 60);
    const six = viewerSteps(gfs, FULL, 'APCP_6H');
    assert.equal(six[0].minutes, 360);
    assert.ok(six.every((s) => s.minutes % 360 === 0));
    assert.equal(six.at(-1).minutes, 384 * 60);
});

test('a 15-minute model addresses its steps by file, so a step is published when its file is', () => {
    const subh = getDataset('hrrr-subh');
    const steps = viewerSteps(subh, { initMs: INIT, published: 2 }, 'HRRR_TMP_2M');
    assert.equal(steps.length, 73);
    assert.deepEqual(steps.filter((s) => s.published).map((s) => s.minutes), [0, 15, 30, 45, 60]);
});

test('NBM is hourly to F048, then three-hourly, then six-hourly', () => {
    const steps = viewerSteps(getDataset('nbm'), { initMs: INIT, published: 265 }, 'HRRR_TMP_2M');
    const gaps = new Set(steps.slice(1).map((s, k) => s.minutes - steps[k].minutes));
    assert.deepEqual([...gaps].sort((a, b) => a - b), [60, 180, 360]);
    assert.equal(steps[0].minutes, 60, 'NBM publishes no analysis');
});

test('stepping skips what is not published and stops at the ends', () => {
    const steps = viewerSteps(getDataset('gfs'), { initMs: INIT, published: 5 }, 'HRRR_TMP_2M');
    assert.equal(stepFrom(steps, 0, 1), 1);
    assert.equal(stepFrom(steps, 4, 1), null);
    assert.equal(stepFrom(steps, 0, -1), null);
    assert.equal(stepFrom(steps, 3, -1), 2);
});

test('nearest step and nearest published step', () => {
    const steps = viewerSteps(getDataset('gfs'), { initMs: INIT, published: 5 }, 'HRRR_TMP_2M');
    assert.equal(nearestStepIndex(steps, 7 * 60), 7, 'an hourly step sits at 420 min');
    assert.equal(nearestStepIndex(steps, 122 * 60 + 30), 121, 'a time between 120 and 123 h takes the nearer');
    assert.equal(nearestPublishedIndex(steps, 90 * 60), 4, 'only the first five hours are published');
    assert.equal(nearestPublishedIndex(viewerSteps(getDataset('gfs'), { initMs: INIT, published: 0 }, 'HRRR_TMP_2M'), 0), null);
    assert.equal(nearestStepIndex([], 0), -1);
});

test('lead labels', () => {
    assert.equal(leadLabel(0), 'F+000');
    assert.equal(leadLabel(1440), 'F+024');
    assert.equal(leadLabel(375), 'F+006:15');
    assert.equal(leadLabel(384 * 60), 'F+384');
});

test('the viewer builds pipeline frames from the run and step', () => {
    assert.deepEqual(viewerFrame('gfs', 'mean', 'HRRR_TMP_2M', INIT, 1440), { model: 'gfs', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: INIT, minutes: 1440 });
});

test('playback loads the next published steps and wraps to the first', () => {
    const steps = viewerSteps(getDataset('gfs'), { initMs: INIT, published: 4 }, 'HRRR_TMP_2M');
    assert.deepEqual(playbackWindow(steps, 1, 3), [2, 3, 0]);
    assert.deepEqual(playbackWindow(steps, 3, 3), [0, 1, 2]);
    assert.deepEqual(playbackWindow(steps, 2, 2), [3, 0]);
    assert.deepEqual(playbackWindow(viewerSteps(getDataset('gfs'), { initMs: INIT, published: 0 }, 'HRRR_TMP_2M'), 0, 3), []);
});
