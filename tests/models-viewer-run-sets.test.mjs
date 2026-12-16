import assert from 'node:assert/strict';
import test from 'node:test';

import { getDataset } from '@edgewarn/web-utils/models';
import {
    DPROGDT_DEFAULT, DPROGDT_MAX, STAMPS_PER_PAGE, dprogdtLimit, dprogdtLookups, dprogdtMegabytes, dprogdtSet, gridColumns, leadFloorMinutes,
    parseRunSet, runSetUnavailable, stampPage, stampsFor, writeRunSet,
} from '../src/components/ModelViewer/runSets/runSets.ts';

const HOUR = 3_600_000;
const INIT = Date.UTC(2026, 11, 2, 12);
const hrrr = getDataset('hrrr');
const gefs = getDataset('gefs');
const ifsEns = getDataset('ecmwf-ifs-ens');

/** A run of `dataset` at `initMs`, published through file `published - 1` (complete by default). */
function run(dataset, initMs, published) {
    const maxSteps = dataset.runSteps(new Date(initMs).getUTCHours());
    return { initMs, maxSteps, published: published ?? maxSteps + 1 };
}
const hourly = (count, from = INIT) => Array.from({ length: count }, (_, k) => run(hrrr, from - k * HOUR));

// ── link ──

test('a run set reads from and writes to the link, leaving the default count out', () => {
    assert.equal(parseRunSet(new URLSearchParams('')), null);
    assert.equal(parseRunSet(new URLSearchParams('set=other')), null);
    assert.deepEqual(parseRunSet(new URLSearchParams('set=dprogdt')), { kind: 'dprogdt', count: DPROGDT_DEFAULT });
    assert.deepEqual(parseRunSet(new URLSearchParams('set=dprogdt&runs=6')), { kind: 'dprogdt', count: 6 });
    assert.deepEqual(parseRunSet(new URLSearchParams('set=dprogdt&runs=9')), { kind: 'dprogdt', count: DPROGDT_DEFAULT }, 'out of range falls back');
    assert.deepEqual(parseRunSet(new URLSearchParams('set=dprogdt&runs=2.5')), { kind: 'dprogdt', count: DPROGDT_DEFAULT });
    assert.deepEqual(parseRunSet(new URLSearchParams('set=stamps')), { kind: 'stamps' });

    assert.equal(writeRunSet(new URLSearchParams('model=hrrr'), { kind: 'dprogdt', count: 4 }).toString(), 'model=hrrr&set=dprogdt');
    assert.equal(writeRunSet(new URLSearchParams(), { kind: 'dprogdt', count: 5 }).toString(), 'set=dprogdt&runs=5');
    assert.equal(writeRunSet(new URLSearchParams('set=dprogdt&runs=5'), { kind: 'stamps' }).toString(), 'set=stamps');
    assert.equal(writeRunSet(new URLSearchParams('model=gefs&set=stamps'), null).toString(), 'model=gefs');
    for (const mode of [{ kind: 'dprogdt', count: 2 }, { kind: 'dprogdt', count: 6 }, { kind: 'stamps' }]) {
        assert.deepEqual(parseRunSet(writeRunSet(new URLSearchParams(), mode)), mode);
    }
});

// ── dprog/dt ──

test('dprog/dt lists the newest runs that reach the valid time, each at its own lead', () => {
    const valid = INIT + 6 * HOUR;
    const set = dprogdtSet(hrrr, [...hourly(6)].reverse(), valid, { count: 4, fieldId: hrrr.defaultField, pin: 'latest' });
    assert.deepEqual(set.map(e => e.run.initMs), [INIT, INIT - HOUR, INIT - 2 * HOUR, INIT - 3 * HOUR]);
    assert.deepEqual(set.map(e => e.minutes), [360, 420, 480, 540]);
    assert.ok(set.every(e => e.validMs === valid));
    assert.deepEqual(set.map(e => e.label), ['F06 from 12Z', 'F07 from 11Z', 'F08 from 10Z', 'F09 from 09Z']);
});

test('dprog/dt skips a run whose step is not out and a run too short to reach the time', () => {
    const valid = INIT + 6 * HOUR;
    const runs = [run(hrrr, INIT, 3), ...hourly(20, INIT - HOUR)];
    const set = dprogdtSet(hrrr, runs, valid, { count: 6, fieldId: hrrr.defaultField, pin: 'latest' });
    assert.equal(set[0].run.initMs, INIT - HOUR, 'the newest run has only reached F02');
    assert.equal(set.length, 6);
    // 18-hour cycles stop short; the 06Z run (48 hours) still reaches F24.
    const far = dprogdtSet(hrrr, hourly(24), INIT + 12 * HOUR, { count: 6, fieldId: hrrr.defaultField, pin: 'latest' });
    assert.deepEqual(far.map(e => e.minutes / 60), [12, 13, 14, 15, 16, 17]);
    const late = dprogdtSet(hrrr, hourly(24), INIT + 17 * HOUR, { count: 6, fieldId: hrrr.defaultField, pin: 'latest' });
    assert.deepEqual(late.map(e => e.minutes / 60), [17, 18, 23, 29, 35], 'past 12Z and 11Z only the 48-hour cycles reach it');
});

test('a pinned run caps the set at that cycle', () => {
    const set = dprogdtSet(hrrr, hourly(8), INIT + 6 * HOUR, { count: 3, fieldId: hrrr.defaultField, pin: INIT - 2 * HOUR });
    assert.deepEqual(set.map(e => e.run.initMs), [INIT - 2 * HOUR, INIT - 3 * HOUR, INIT - 4 * HOUR]);
});

test('a field accumulated over the step skips the analysis', () => {
    const field = 'HRRR_MXUPHL_25KM';
    assert.equal(leadFloorMinutes(hrrr, field), 60);
    assert.equal(leadFloorMinutes(hrrr, hrrr.defaultField), undefined);
    const set = dprogdtSet(hrrr, hourly(4), INIT, { count: 4, fieldId: field, pin: 'latest' });
    assert.deepEqual(set.map(e => e.run.initMs), [INIT - HOUR, INIT - 2 * HOUR, INIT - 3 * HOUR]);
    assert.equal(dprogdtSet(hrrr, hourly(4), INIT, { count: 4, fieldId: hrrr.defaultField, pin: 'latest' })[0].minutes, 0);
});

test('older cycles are looked up only past the listing, with a spare or two for unpublished ones', () => {
    const valid = INIT + 6 * HOUR;
    const options = { count: 6, fieldId: hrrr.defaultField, pin: 'latest' };
    assert.deepEqual(dprogdtLookups(hrrr, [], valid, options), [], 'nothing before the listing lands');
    assert.deepEqual(dprogdtLookups(hrrr, hourly(6), valid, options), [INIT - 6 * HOUR, INIT - 7 * HOUR]);
    assert.deepEqual(dprogdtLookups(hrrr, hourly(12), valid, options), []);
    assert.deepEqual(dprogdtLookups(hrrr, hourly(6), valid, { ...options, count: 2, pin: INIT - 3 * HOUR }), [INIT - 6 * HOUR]);
});

test('a product computed from members limits how many runs fit the member budget', () => {
    assert.equal(dprogdtMegabytes(gefs, 'mean', 6), 0, 'a published mean is read whole');
    assert.equal(dprogdtLimit(gefs, 'mean'), DPROGDT_MAX);
    assert.equal(dprogdtLimit(hrrr, 'mean'), DPROGDT_MAX);
    assert.ok(dprogdtMegabytes(ifsEns, 'mean', 2) > dprogdtMegabytes(ifsEns, 'mean', 1));
    assert.ok(dprogdtLimit(ifsEns, 'mean') < 2);
    assert.match(runSetUnavailable('dprogdt', ifsEns, 'mean', false), /too many members/);
    assert.equal(runSetUnavailable('dprogdt', ifsEns, 'member', false), null);
});

// ── postage stamps ──

test('postage stamps lay out every member, control first, from the viewer\'s run', () => {
    const selected = run(gefs, INIT);
    const result = stampsFor(gefs, selected, INIT + 24 * HOUR, gefs.defaultField);
    assert.equal(result.ok, true);
    assert.equal(result.set.stamps.length, 31);
    assert.deepEqual(result.set.stamps.slice(0, 2), [{ member: 0, label: 'Control' }, { member: 1, label: 'Member 01' }]);
    assert.equal(result.set.stamps[7].label, 'Member 07');
    assert.equal(result.set.run.initMs, INIT);
    assert.equal(result.set.minutes, 24 * 60);
    // Between 3-hourly steps the last step at or before the time is held.
    assert.equal(stampsFor(gefs, selected, INIT + 25 * HOUR, gefs.defaultField).set.minutes, 24 * 60);
});

test('a deterministic model has no stamps, and the reason says why', () => {
    const result = stampsFor(hrrr, run(hrrr, INIT), INIT, hrrr.defaultField);
    assert.equal(result.ok, false);
    assert.match(result.reason, /deterministic/);
    assert.match(runSetUnavailable('stamps', hrrr, 'mean', false), /deterministic/);
    assert.equal(runSetUnavailable('stamps', gefs, 'mean', false), null);
    assert.match(runSetUnavailable('stamps', gefs, 'mean', true), /comparison/);
    assert.match(runSetUnavailable('dprogdt', getDataset('hafs-a'), 'mean', false), /storm-following/, 'its files are per storm');
    assert.deepEqual(stampsFor(gefs, null, INIT, gefs.defaultField), { ok: false, reason: 'Finding run…', waiting: true });
    assert.equal(stampsFor(gefs, run(gefs, INIT, 1), INIT - HOUR, gefs.defaultField).ok, false, 'before the run');
});

test('stamps are paged so no more maps are open at once than the cap', () => {
    const stamps = Array.from({ length: 31 }, (_, k) => k);
    const first = stampPage(stamps, 0);
    assert.equal(first.items.length, STAMPS_PER_PAGE);
    assert.deepEqual([first.first, first.last, first.pages], [1, 12, 3]);
    assert.deepEqual(stampPage(stamps, 2), { items: stamps.slice(24), page: 2, pages: 3, first: 25, last: 31 });
    assert.equal(stampPage(stamps, 9).page, 2, 'clamped to the last page');
    assert.equal(stampPage(stamps, -1).page, 0);
    assert.deepEqual(stampPage([], 0), { items: [], page: 0, pages: 1, first: 0, last: 0 });
});

test('grid columns keep maps near square', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 12].map(gridColumns), [1, 2, 3, 2, 3, 3, 4, 4]);
});
