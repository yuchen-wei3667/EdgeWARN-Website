import assert from 'node:assert/strict';
import test from 'node:test';
import { SoundingRunner } from '../../src/utils/sounding/soundingRunner.ts';
import { analyzeSounding } from '@edgewarn/web-utils/met';
import { HRRR, NORMAN, VALID_21Z, VALID_22Z, replayFetch } from './omFixture.mjs';

/** The worker's message loop over the recorded HRRR read: requests in, responses out, nothing else posted. */
const INIT = HRRR.initMs;
const column = (id, extra = {}) => ({ type: 'column', id, model: 'hrrr', ...NORMAN, run: INIT, validTimes: [VALID_21Z], ...extra });

function harness() {
    const replay = replayFetch();
    const out = [];
    const runner = new SoundingRunner({ post: (m) => out.push(m), fetch: replay.fetch });
    const last = (type, id) => out.filter((m) => m.type === type && m.id === id).at(-1);
    return { runner, out, last, replay };
}

test('a column request answers with the series and progress along the way', async () => {
    const { runner, out, last } = harness();
    await runner.handle(column(1));
    const answer = last('column', 1);
    assert.equal(answer.cached, false);
    assert.equal(answer.series.columns.length, 1);
    assert.ok(answer.series.columns[0].p instanceof Float32Array);
    const phases = out.filter((m) => m.type === 'progress').map((m) => m.phase);
    assert.ok(phases.includes('resolve') && phases.includes('fetch'));
    assert.equal(out.at(-1).type, 'column', 'the answer is the last thing posted');
});

test('the same run, cell and times a second time comes from the cache with no request', async () => {
    const { runner, last, replay } = harness();
    await runner.handle(column(1));
    const requests = replay.state.requests;
    await runner.handle(column(2));
    const again = last('column', 2);
    assert.equal(again.cached, true);
    assert.equal(replay.state.requests, requests);
    assert.deepEqual(Array.from(again.series.columns[0].t), Array.from(last('column', 1).series.columns[0].t));
});

test('a nearby point in the same cell shares the entry, and a new valid time reads only that file', async () => {
    const { runner, last, replay } = harness();
    await runner.handle(column(1));
    await runner.handle(column(2, { lat: NORMAN.lat - 0.005, lon: NORMAN.lon + 0.002 }));
    assert.equal(last('column', 2).cached, true, 'a few hundred metres away is the same 3 km cell');
    replay.state.log.length = 0;
    await runner.handle(column(3, { validTimes: [VALID_22Z] }));
    const files = new Set(replay.state.log.map((l) => l.split(' ')[0]).filter((f) => f.endsWith('.om')));
    // The terrain of the cell is already in the byte cache.
    assert.deepEqual([...files], ['2026-10-29T2200.om']);
    const third = last('column', 3);
    assert.deepEqual(third.series.columns.map((c) => c.validMs), [VALID_22Z], 'the answer holds the time asked for');
});

test('unsupported models and missing data come back as typed errors', async () => {
    const { runner, last } = harness();
    await runner.handle(column(1, { model: 'nbm' }));
    assert.equal(last('error', 1).kind, 'unsupported');
    await runner.handle(column(2, { validTimes: [VALID_21Z + 30 * 60_000] }));
    assert.equal(last('error', 2).kind, 'unavailable');
    assert.match(last('error', 2).message, /does not list/);
});

test('a nearest request answers a time the run does not list (a map frame) with the closest step, and says so', async () => {
    const { runner, last } = harness();
    await runner.handle(column(1, { validTimes: [VALID_21Z + 2 * 60_000], nearest: true }));
    const { series } = last('column', 1);
    assert.deepEqual(series.columns.map((c) => c.validMs), [VALID_21Z]);
    assert.match(series.notes.join('\n'), /does not list 2026-10-29 21:02Z; showing 2026-10-29 21:00Z/);
});

test('cancelling a request posts nothing for it', async () => {
    const { runner, out } = harness();
    const pending = runner.handle(column(1));
    await runner.handle({ type: 'cancel', id: 1 });
    await pending;
    assert.deepEqual(out.filter((m) => m.id === 1 && m.type !== 'progress'), []);
    // The runner is still usable.
    await runner.handle(column(2));
    assert.equal(out.at(-1).type, 'column');
});

test('a series that crosses the worker boundary still reads as a series', async () => {
    const { runner, last } = harness();
    await runner.handle(column(1));
    const copy = structuredClone(last('column', 1));
    const c = copy.series.columns[0];
    assert.ok(c.p instanceof Float32Array && c.p.length === c.t.length);
    assert.ok(analyzeSounding(c).thermo.pw > 0);
});
