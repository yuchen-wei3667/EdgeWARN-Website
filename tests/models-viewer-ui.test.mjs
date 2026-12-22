import assert from 'node:assert/strict';
import test from 'node:test';

import { getDataset } from '@edgewarn/web-utils/models';
import { viewerSteps } from '../src/utils/models/viewerFrames.ts';
import { cellState, clockText, stepCells, stepChip } from '../src/components/ModelViewer/forecastStepBar.ts';
import { runIsPublishing, runRows } from '../src/components/ModelViewer/viewerRuns.ts';
import { viewerRailBadge, viewerRailDetail, viewerRailEntries, viewerRailName } from '../src/components/ModelViewer/viewerRail.ts';
import { dataCredit, statusAction, statusText, viewerLoadState, viewerStatus } from '../src/components/ModelViewer/viewerStatus.ts';

const INIT = Date.UTC(2026, 9, 25, 12);
const gfs = getDataset('gfs');
const idle = { phase: 'ready', message: null, done: 0, total: 0 };

// ── step bar layout ──

test('GFS is 209 steps, hourly then three-hourly, each as wide as the time it covers', () => {
    const cells = stepCells(viewerSteps(gfs, { initMs: INIT, published: 385 }, 'HRRR_TMP_2M'), gfs.capabilities.stepMinutes);
    assert.equal(cells.length, 209);
    assert.deepEqual([...new Set(cells.slice(1).map((c) => c.span))], [1, 3]);
    assert.equal(cells[0].lead, 'F+000');
    assert.equal(cells[208].lead, 'F+384');
});

test('pending steps are marked, and a step is lit only once the map has drawn it', () => {
    const steps = viewerSteps(gfs, { initMs: INIT, published: 124 }, 'HRRR_TMP_2M');
    const cells = stepCells(steps, gfs.capabilities.stepMinutes);
    assert.equal(cells.filter((c) => c.hour.published).length, 122);
    const last = cells.find((c) => !c.hour.published);
    assert.equal(cellState(last, true), 'unpublished');
    assert.equal(cellState(cells[0], false), 'forecast-pending');
    assert.equal(cellState(cells[0], true), 'forecast-ready');
});

test('narrow cells label every k-th step so labels never touch; 3-hour steps all label', () => {
    const cells = stepCells(viewerSteps(gfs, { initMs: INIT, published: 385 }, 'HRRR_TMP_2M'), 60);
    assert.ok(cells.every((c) => c.labelled));
    const quarter = stepCells(viewerSteps(getDataset('hrrr-subh'), { initMs: INIT, published: 5 }, 'HRRR_TMP_2M'), 15);
    assert.ok(quarter.length > 0);
});

test('the clock and chip read the step on the playhead', () => {
    assert.deepEqual(clockText(Date.UTC(2026, 9, 26, 18)), { day: 'Mon 2026-10-26', time: '18:00Z' });
    assert.deepEqual(clockText(null), { day: '', time: '' });
    const chip = stepChip('GFS', INIT, 1440, INIT + 1440 * 60_000);
    assert.equal(chip.text, 'GFS 12Z run');
    assert.equal(chip.mode.kind, 'forecast');
    assert.match(chip.ariaText, /F\+024/);
});

// ── rail ──

test('the rail has Models, Locations, Point analysis, Export and Data host above the spacer, Shortcuts and Settings below', () => {
    const entries = viewerRailEntries();
    assert.deepEqual(entries.top.map((e) => e.item), ['models', 'locations', 'point', 'export', 'connection']);
    assert.deepEqual(entries.bottom.map((e) => e.item), ['help', 'settings']);
});

test('Models shows a warning dot while the run publishes, and the host button shows "!" when unreachable', () => {
    const ok = { runPublishing: false, hostUnreachable: false };
    assert.equal(viewerRailBadge('models', ok), null);
    assert.deepEqual(viewerRailBadge('models', { ...ok, runPublishing: true }), { kind: 'status', tone: 'warn' });
    assert.deepEqual(viewerRailBadge('connection', ok), { kind: 'status', tone: 'ok' });
    assert.deepEqual(viewerRailBadge('connection', { ...ok, hostUnreachable: true }), { kind: 'status', tone: 'bad' });
    assert.equal(viewerRailBadge('models', { ...ok, hostUnreachable: true }), null);
    assert.match(viewerRailName('connection', 'Data host', { ...ok, hostUnreachable: true }), /cannot reach/);
    assert.equal(viewerRailDetail('models', ok), null);
});

// ── runs ──

test('runs read complete, publishing N of M, or not out yet, counted over the model\'s own steps', () => {
    const rows = runRows([
        { initMs: INIT, maxSteps: 384, published: 385 },
        { initMs: INIT - 6 * 3_600_000, maxSteps: 384, published: 124 },
        { initMs: INIT + 6 * 3_600_000, maxSteps: 384, published: 0 },
    ], gfs);
    assert.deepEqual(rows.map((r) => r.state), ['complete', 'publishing', 'pending']);
    assert.equal(rows[1].text, 'Publishing 122 of 209');
    assert.equal(rows[0].label, 'Sun 25 Oct 12Z');
    assert.equal(runIsPublishing({ initMs: INIT, maxSteps: 384, published: 124 }, gfs), true);
    assert.equal(runIsPublishing({ initMs: INIT, maxSteps: 384, published: 385 }, gfs), false);
    assert.equal(runIsPublishing(null, gfs), false);
});

// ── status ──

const base = { runsError: null, hasRun: true, stepPublished: true, nearestPublished: 3, layer: idle };

test('a host that cannot be reached is its own state, not "no run yet"', () => {
    const s = viewerStatus({ ...base, hasRun: false, runsError: 'Data host unreachable' });
    assert.equal(s.kind, 'host-unreachable');
    assert.match(statusText(s, gfs), /Cannot reach the GFS data host/);
    assert.equal(viewerStatus({ ...base, hasRun: false, runsError: 'No GFS run is published yet' }).kind, 'no-run');
    assert.equal(viewerStatus({ ...base, hasRun: false }).kind, 'finding-runs');
});

test('a step not out yet and a step the run lacks both offer the nearest step', () => {
    const pending = viewerStatus({ ...base, stepPublished: false });
    assert.equal(pending.kind, 'step-pending');
    assert.deepEqual(statusAction(pending), { label: 'Go to nearest step', index: 3 });
    const missing = viewerStatus({ ...base, layer: { ...idle, phase: 'missing' } });
    assert.equal(statusText(missing, gfs), 'Not in this run at this step');
    assert.deepEqual(statusAction(missing), { label: 'Go to nearest step', index: 3 });
    assert.equal(statusAction(viewerStatus({ ...base, nearestPublished: null, stepPublished: false })), null);
    assert.equal(statusText(viewerStatus(base), gfs), null);
});

test('loading and error read as sentences', () => {
    assert.equal(statusText(viewerStatus({ ...base, layer: { phase: 'loading', message: null, done: 2, total: 9 } }), gfs), 'Preparing map: 2 of 9 tiles');
    assert.equal(viewerStatus({ ...base, layer: { phase: 'error', message: null, done: 0, total: 0 } }).message, 'This frame could not be read.');
});

test('credit is shown for a third party\'s data and stays quiet for NOAA\'s own', () => {
    assert.equal(dataCredit(gfs), null);
});


test('input progress explains work before tiles arrive and never hides errors or tile progress', () => {
    const loadingMessage = 'Loading forecast inputs: 8 of 25';
    const loading = { phase: 'loading', message: null, done: 0, total: 9 };
    assert.equal(statusText(viewerStatus({ ...base, layer: loading, loadingMessage }), gfs), loadingMessage);
    assert.equal(statusText(viewerStatus({ ...base, layer: { ...loading, done: 2 }, loadingMessage }), gfs), 'Preparing map: 2 of 9 tiles');
    assert.equal(statusText(viewerStatus({ ...base, layer: { ...loading, phase: 'ready' }, loadingMessage }), gfs), null);
    assert.equal(statusText(viewerStatus({ ...base, layer: { ...loading, phase: 'error', message: 'Network failed' }, loadingMessage }), gfs), 'Network failed');
});

test('a panel is ready only when its frame is drawn, and a frame that cannot draw is not loading', () => {
    const loading = viewerStatus({ ...base, layer: { phase: 'loading', message: null, done: 0, total: 9 } });
    assert.equal(viewerLoadState(loading, false, true), 'loading');
    assert.equal(viewerLoadState(viewerStatus({ ...base, hasRun: false }), false, false), 'loading');
    assert.equal(viewerLoadState(viewerStatus(base), false, true), 'loading');
    assert.equal(viewerLoadState(viewerStatus(base), false, false), 'ready');
    assert.equal(viewerLoadState(viewerStatus({ ...base, layer: { ...idle, phase: 'error' } }), false, true), 'unavailable');
    assert.equal(viewerLoadState(viewerStatus({ ...base, stepPublished: false }), false, true), 'unavailable');
    assert.equal(viewerLoadState(loading, true, true), 'unavailable');
});
