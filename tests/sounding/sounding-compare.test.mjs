import assert from 'node:assert/strict';
import test from 'node:test';
import { columnAtValidTime, expectedRequests, planComparison } from '../../src/utils/sounding/compare.ts';
import { OmColumnSource } from '../../src/utils/sounding/sources/omPointReader.ts';
import { parseAnalysisContext } from '../../src/utils/analysisContext.ts';
import { HRRR, NORMAN, VALID_21Z, VALID_22Z, replayFetch } from './omFixture.mjs';

test('the primary comes first, repeats and the primary itself are dropped, and each supported model gets its own cell and distance', () => {
    const plan = planComparison('hrrr', ['ecmwf-ifs', 'hrrr', 'ecmwf-ifs', 'ecmwf-aifs'], NORMAN);
    assert.deepEqual(plan.entries.map((e) => e.model), ['hrrr', 'ecmwf-ifs', 'ecmwf-aifs']);
    assert.ok(plan.entries.every((e) => e.ok));
    const [hrrr, ifs] = plan.entries;
    assert.deepEqual([hrrr.cell.i, hrrr.cell.j], [901, 407]);
    assert.ok(hrrr.distanceKm < 3 && ifs.distanceKm < 20, `${hrrr.distanceKm} km, ${ifs.distanceKm} km`);
    assert.ok(hrrr.distanceKm !== ifs.distanceKm, 'each model has its own nearest cell');
    assert.equal(plan.refusal, null);
});

test('an unsupported model stays in the list with its reason', () => {
    const plan = planComparison('hrrr', ['nbm', 'refs'], NORMAN);
    const nbm = plan.entries.find((e) => e.model === 'nbm');
    assert.equal(nbm.ok, false);
    assert.match(nbm.reason, /no pressure levels/);
    assert.equal(plan.entries.find((e) => e.model === 'refs').ok, false);
    assert.equal(planComparison('hrrr', [], { lat: 51.5, lon: -0.1 }).entries[0].reason.includes('outside'), true);
});

test('models beyond the allowed number are named, not silently ignored', () => {
    const plan = planComparison('hrrr', ['ecmwf-ifs', 'ecmwf-aifs', 'rrfs', 'gfs'], NORMAN);
    assert.equal(plan.entries.length, 4);
    assert.deepEqual(plan.dropped, ['gfs']);
    assert.equal(planComparison('hrrr', ['ecmwf-ifs', 'ecmwf-aifs'], NORMAN, 1).dropped[0], 'ecmwf-aifs');
});

test('the expected request count follows the measured model: two a variable plus a few', () => {
    // Measured against S3: HRRR (37 levels) 385 requests, IFS (12 levels) 129.
    assert.ok(Math.abs(expectedRequests(37) - 385) <= 8, `${expectedRequests(37)}`);
    assert.ok(Math.abs(expectedRequests(12) - 129) <= 8, `${expectedRequests(12)}`);
});

test('a comparison that would make too many requests is refused with the number', () => {
    // hrrr-subh borrows hrrr's 37 levels, so two CAM-sized reads and two global ones are about 1 030 requests: over the ceiling.
    const plan = planComparison('hrrr', ['hrrr-subh', 'ecmwf-ifs', 'ecmwf-aifs'], NORMAN);
    assert.match(plan.refusal ?? '', /about \d+ requests to Open-Meteo \(the limit is 1000\); remove a model/);
    assert.ok(plan.expectedRequests > 1000);
    assert.equal(planComparison('hrrr', ['ecmwf-ifs', 'ecmwf-aifs'], NORMAN).refusal, null);
});

test('a model with no step at the valid time says so, and an exact time returns its column', async () => {
    const { fetch } = replayFetch();
    const series = await new OmColumnSource({ fetch }).readSeries({ model: 'hrrr', ...NORMAN, run: HRRR.initMs, validTimes: [VALID_21Z] }, { signal: new AbortController().signal });
    assert.equal(columnAtValidTime(series, VALID_21Z).column.validMs, VALID_21Z);
    assert.deepEqual(columnAtValidTime(series, VALID_22Z), { note: 'No step at 22:00Z' });
    assert.deepEqual(columnAtValidTime(series, VALID_21Z + 30 * 60_000), { note: 'No step at 21:30Z' });
    assert.deepEqual(columnAtValidTime(null, VALID_21Z), { note: 'No step at 21:00Z' });
});

test('the context carries at most three extra models to the comparison', () => {
    const q = new URLSearchParams('lat=35&lon=-97&model=hrrr&cmp=gfs,rrfs,ecmwf-ifs,ecmwf-aifs,aigfs');
    const { ctx } = parseAnalysisContext(q);
    assert.equal(ctx.compare.length, 3);
});
