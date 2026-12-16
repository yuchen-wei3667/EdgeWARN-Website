import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_CONFIGS, compileDataset, getDataset, findIdxEntry, activeStepList, chooseModelStep, countPublishedSteps, findNewestRun, HOUR_MS, listRecentRuns, modelFileUrl, runCycle, MODEL_PROBE_FANOUT } from '@edgewarn/web-utils/models';
import { parseIdx } from '@edgewarn/web-utils/grib2';
import { forecastDwellMultiplier, MODEL_FORECAST_DWELL_MAX_GAP_RATIO } from '../../src/config/models.ts';
import { indexAtOrBefore } from '../../src/components/Map/ui/timeline/timelineModel.ts';
import {
    buildForecastHours, buildTimelineSlots, FORECAST_HOUR_SLOTS, forecastSlotLayout, forecastSlotWeights,
} from '../../src/components/Map/ui/timeline/slots.ts';

const hrrrConfig = MODEL_CONFIGS.find((c) => c.id === 'hrrr');
const T = (s) => Date.parse(s);
const H = (n) => n * 60;

/** A model whose steps thin out like NBM's: hourly to 48 h, every 3 h to 192 h, every 6 h to 264 h. */
const THINNING = [
    { from: H(1), to: H(48), every: 60 },
    { from: H(51), to: H(192), every: 180 },
    { from: H(198), to: H(264), every: 360 },
];
const hourlyOnly = [{ from: H(1), to: H(48), every: 60 }];
const sixHourlyTail = [{ from: H(198), to: H(264), every: 360 }];
const synthetic = (extra = {}) => compileDataset({
    ...hrrrConfig,
    id: 'synthetic',
    objects: { sfc: { serves: ['sfc', 'prs'], url: ({ date, cycle, step }) => `syn.${date}/${cycle}/f${step}.grib2` } },
    gate: ['sfc'],
    cycles: [0, 6, 12, 18],
    time: { stepMinutes: 60, idxUnit: 'hour', firstStep: 1, fileIndex: { kind: 'forecast-hour' } },
    runs: [{ steps: THINNING }],
    fieldSteps: { HRRR_TMP_2M: hourlyOnly, HRRR_DPT_2M: sixHourlyTail },
    ...extra,
});
const syn = synthetic();

/** A bucket where a run has published every file index of its list below `count`. */
function bucket(dataset, counts) {
    const probes = [];
    const present = new Set();
    for (const [init, count] of counts) {
        for (const index of dataset.fileIndices(runCycle(init))) {
            if (index >= count) continue;
            for (const file of dataset.files) present.add(`${modelFileUrl(dataset, init, file, index)}.idx`);
        }
    }
    return { probes, probe: async (url) => { probes.push(url); return present.has(url); } };
}

test('a run lists the file indices it holds, whatever the gaps between them', () => {
    const indices = syn.fileIndices(12);
    assert.equal(indices.length, 108);
    assert.deepEqual([indices[0], indices[47], indices[48], indices[95], indices[96], indices[107]], [1, 48, 51, 192, 198, 264]);
    assert.equal(syn.runSteps(12), 264);
    assert.equal(syn.minStep, 1);
    // Valid times keep the minutes, indices are hours.
    assert.deepEqual([syn.stepsFor(12)[47], syn.stepsFor(12)[48]], [H(48), H(51)]);
});

test('published steps are found by binary search over the run\'s own indices', async () => {
    const init = T('2026-10-12T12:00Z');
    // 100 means every index below 100 that the run has: the last one is 99 (51 + 3 x 16).
    for (const [count, expected] of [[0, 0], [1, 0], [2, 2], [49, 49], [50, 49], [52, 52], [100, 100], [265, 265]]) {
        const { probe, probes } = bucket(syn, new Map([[init, count]]));
        assert.equal(await countPublishedSteps(syn, init, probe), expected, `count ${count}`);
        // Rounds of up to fanout + 1 positions replace single bisection probes: fewer round trips, more probes.
        assert.ok(probes.length <= (MODEL_PROBE_FANOUT + 1) * (Math.ceil(Math.log(108) / Math.log(MODEL_PROBE_FANOUT + 1)) + 1), `${count}: ${probes.length} probes`);
    }
    // A known lower bound skips the probes below it and lands on the same answer.
    const known = bucket(syn, new Map([[init, 100]]));
    assert.equal(await countPublishedSteps(syn, init, known.probe, undefined, 52), 100);
    assert.ok(known.probes.length <= 8);
});

test('the probes of a contiguous model are the ones it always made', async () => {
    const hrrr = getDataset('hrrr');
    const init = T('2026-10-12T12:00Z');
    const { probe, probes } = bucket(hrrr, new Map([[init, 30]]));
    assert.equal(await countPublishedSteps(hrrr, init, probe), 30);
    // First index, then bisection between 0 and the 49th index: 24, 36, 30, 27, 28, 29... never off the list.
    assert.equal(probes[0], `${modelFileUrl(hrrr, init, 'sfc', 0)}.idx`);
    assert.ok(probes.length <= 16);
});

test('only the cycles a model runs are searched and listed', async () => {
    const rrfs = getDataset('rrfs');
    const now = T('2026-10-12T14:50Z');
    const { probe, probes } = bucket(rrfs, new Map([[T('2026-10-12T09:00Z'), 5], [T('2026-10-12T06:00Z'), 85], [T('2026-10-12T03:00Z'), 85]]));
    const newest = await findNewestRun(now, probe, undefined, rrfs);
    assert.deepEqual([runCycle(newest.initMs), newest.published, newest.maxSteps], [9, 5, 84]);
    // 14:00, 13:00 ... 10:00 are not RRFS cycles: 12z is probed (not out), then 09z, and nothing between. The
    // window asks the next cycles back (06z) in the same round.
    const hours = new Set(probes.map((u) => /rrfs\.t(\d\d)z/.exec(u)[1]));
    assert.deepEqual([...hours].sort(), ['06', '09', '12']);
    const older = await listRecentRuns(newest, 3, probe, undefined, rrfs);
    assert.deepEqual(older.map((r) => [runCycle(r.initMs), r.published]), [[9, 5], [6, 85], [3, 85]]);
    assert.equal(older[1].initMs, newest.initMs - 3 * HOUR_MS, 'the previous cycle is 3 h earlier, not 1 h');
    // REFS runs every 6 hours.
    const refs = getDataset('refs');
    const { probe: refsProbe } = bucket(refs, new Map([[T('2026-10-12T12:00Z'), 3], [T('2026-10-12T06:00Z'), 61], [T('2026-10-12T00:00Z'), 61]]));
    const refsNewest = await findNewestRun(T('2026-10-12T13:30Z'), refsProbe, undefined, refs);
    const refsRuns = await listRecentRuns(refsNewest, 3, refsProbe, undefined, refs);
    assert.deepEqual(refsRuns.map((r) => runCycle(r.initMs)), [12, 6, 0]);
    // Crossing midnight.
    const early = await listRecentRuns({ initMs: T('2026-10-12T00:00Z'), maxSteps: 60, published: 1 }, 2, refsProbe, undefined, refs);
    assert.equal(early[1].initMs, T('2026-10-11T18:00Z'));
});

const newest = { initMs: T('2026-10-12T12:00Z'), maxSteps: 264, published: 265 };
const show = (src) => src && `${new Date(src.initMs).toISOString().slice(11, 13)}z +${src.minutes / 60}h`;
const ctx = (extra = {}) => ({ nowMs: T('2026-10-12T14:30Z'), newest, selected: newest, forecastOnly: false, ...extra });

test('a forecast time that is not one of the run\'s steps resolves to nothing, never to a neighbour', () => {
    const at = (hours) => newest.initMs + hours * HOUR_MS;
    assert.equal(show(chooseModelStep(at(48), ctx(), syn)), '12z +48h');
    assert.equal(show(chooseModelStep(at(51), ctx(), syn)), '12z +51h');
    assert.equal(chooseModelStep(at(49), ctx(), syn), null);
    assert.equal(chooseModelStep(at(50), ctx(), syn), null);
    assert.equal(show(chooseModelStep(at(198), ctx(), syn)), '12z +198h');
    assert.equal(chooseModelStep(at(199), ctx(), syn), null);
    assert.equal(chooseModelStep(at(265), ctx(), syn), null, 'past the end of the run');
    // A step the run has but has not published yet is also nothing.
    assert.equal(chooseModelStep(at(100), ctx({ selected: { ...newest, published: 60 } }), syn), null);
});

test('observed frames fall back to the previous cycle\'s first step when the model has no analysis', () => {
    // 13:00 is 1 h after the 12z run's init: its first step (+1 h) is exactly that valid time.
    assert.equal(show(chooseModelStep(T('2026-10-12T13:00Z'), ctx({ nowMs: T('2026-10-12T13:05Z') }), syn)), '12z +1h');
    // 08:30 predates the newest run: the covering cycle (06z) shows its first step.
    assert.equal(show(chooseModelStep(T('2026-10-12T08:30Z'), ctx(), syn)), '06z +1h');
    // A windowed field needs one step further.
    assert.equal(show(chooseModelStep(T('2026-10-12T08:30Z'), ctx({ forecastOnly: true }), syn)), '06z +2h');
});

test('a field published less often than the run has only its own steps', () => {
    const at = (hours) => newest.initMs + hours * HOUR_MS;
    // TMP is hourly to 48 h only; DPT only has the 6-hourly tail.
    assert.equal(show(chooseModelStep(at(10), ctx({ fieldId: 'HRRR_TMP_2M' }), syn)), '12z +10h');
    assert.equal(chooseModelStep(at(51), ctx({ fieldId: 'HRRR_TMP_2M' }), syn), null);
    assert.equal(chooseModelStep(at(10), ctx({ fieldId: 'HRRR_DPT_2M' }), syn), null);
    assert.equal(show(chooseModelStep(at(198), ctx({ fieldId: 'HRRR_DPT_2M' }), syn)), '12z +198h');
    // A field with no entry of its own has the whole run.
    assert.equal(show(chooseModelStep(at(51), ctx({ fieldId: 'HRRR_WIND_10M' }), syn)), '12z +51h');
    assert.deepEqual([syn.fieldSteps('HRRR_TMP_2M', 12).length, syn.fieldSteps('HRRR_DPT_2M', 12).length, syn.fieldSteps('HRRR_WIND_10M', 12)], [48, 12, null]);
});

test('the timeline offers the union of the steps of what is on', () => {
    assert.equal(activeStepList(syn, 12, []), null);
    assert.equal(activeStepList(syn, 12, ['HRRR_TMP_2M']).length, 48);
    assert.equal(activeStepList(syn, 12, ['HRRR_TMP_2M', 'HRRR_DPT_2M']).length, 60);
    assert.deepEqual(activeStepList(syn, 12, ['HRRR_TMP_2M', 'HRRR_DPT_2M']).slice(46, 50), [H(47), H(48), H(198), H(204)]);
    // One layer with the whole run makes it the whole run.
    assert.equal(activeStepList(syn, 12, ['HRRR_TMP_2M', 'HRRR_WIND_10M']), null);
    assert.equal(activeStepList(syn, 12, ['HRRR_TMP_2M', null]), null);
});

test('the forecast slots are exactly the run\'s steps, each as wide as the time it covers', () => {
    const run = { initMs: newest.initMs, maxSteps: 264, published: 265, stepMinutes: 60, steps: syn.stepsFor(12) };
    const after = T('2026-10-12T13:30Z');
    const hours = buildForecastHours(run, after, syn.fileIndexOf);
    assert.deepEqual(hours.slice(0, 2).map((h) => h.minutes), [H(2), H(3)], 'the first step after the newest observed frame');
    assert.equal(hours.at(-1).minutes, H(264));
    assert.equal(hours.length, 107, 'every step but the one already past');
    const span = (m) => hours.find((h) => h.minutes === H(m)).span;
    assert.deepEqual([span(2), span(48), span(51), span(54), span(192), span(198), span(204), span(264)], [1, 1, 3, 3, 3, 6, 6, 6]);
    // Spans of the narrowed list are measured along it: skipping hours widens the next step.
    const tmp = buildForecastHours(run, after, syn.fileIndexOf, syn.fieldSteps('HRRR_TMP_2M', 12));
    assert.equal(tmp.length, 47);
    assert.equal(tmp.at(-1).minutes, H(48));
    const dpt = buildForecastHours(run, after, syn.fileIndexOf, syn.fieldSteps('HRRR_DPT_2M', 12));
    assert.deepEqual(dpt.map((h) => h.span), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1].map((_, k) => (k === 0 ? 1 : 6)));
    // Published flags follow the file index, not the step count.
    const half = buildForecastHours({ ...run, published: 52 }, after, syn.fileIndexOf);
    assert.deepEqual(half.filter((h) => h.published).at(-1).minutes, H(51));
    assert.equal(half.find((h) => h.minutes === H(54)).published, false);
    // An unpublished step off the hour is dropped; here every step is on the hour, so all are kept.
    assert.equal(half.length, 107);
});

test('slot widths: an hourly model is as wide as it was, a coarser step is wider in proportion', () => {
    const run = { initMs: newest.initMs, maxSteps: 264, published: 265, stepMinutes: 60, steps: syn.stepsFor(12) };
    const hours = buildForecastHours(run, T('2026-10-12T13:30Z'), syn.fileIndexOf);
    const weights = forecastSlotWeights(1000, hours);
    const w = (m) => weights[hours.findIndex((h) => h.minutes === H(m))];
    assert.equal(w(2), FORECAST_HOUR_SLOTS);
    assert.equal(w(51), 3 * FORECAST_HOUR_SLOTS);
    assert.equal(w(198), 6 * FORECAST_HOUR_SLOTS);
    // With a short observed window the unit shrinks but the proportions hold, and no step is under one observed slot.
    const squeezed = forecastSlotWeights(150, hours);
    assert.ok(squeezed.every((x) => x >= 1));
    assert.ok(Math.abs(squeezed[hours.findIndex((h) => h.minutes === H(198))] / squeezed[0] - 6) < 1e-9);
    // The legacy hourly model: the same width for every step, three slots until forecast would pass half the bar.
    const hrrr = getDataset('hrrr');
    const legacy = buildForecastHours({ initMs: newest.initMs, maxSteps: 18, published: 19, stepMinutes: 60 }, T('2026-10-12T13:30Z'), hrrr.fileIndexOf);
    assert.ok(forecastSlotWeights(1000, legacy).every((x) => x === FORECAST_HOUR_SLOTS));
    // And in the bar itself.
    const observed = ['20261012-132800', '20261012-133000'];
    const slots = buildTimelineSlots(observed, hours);
    assert.deepEqual(slots.slice(0, 2).map((s) => s.weight), [1, 1], 'observed slots are untouched');
    assert.equal(slots.at(-1).weight / slots[2].weight, 6, 'a 6-hourly step is six times an hourly one');
});

test('drawn width and label thinning come from each step\'s own span, even on a crowded bar', () => {
    const slotsFor = (run, observedCount, fileIndexOf) => {
        const hours = buildForecastHours(run, T('2026-10-12T13:30Z'), fileIndexOf);
        const observed = Array.from({ length: observedCount }, (_, k) => `20261012-13${String(k * 2).padStart(2, '0')}00`.slice(0, 15));
        return buildTimelineSlots(observed, hours).filter((s) => s.forecast);
    };
    const spans = (slots) => slots.map((s, k) => forecastSlotLayout(s.forecast, k).span);
    // Few observed slots shrink the weights (the old derivation), but not the drawn span.
    const hrrr = getDataset('hrrr');
    const hourly = slotsFor({ initMs: newest.initMs, maxSteps: 18, published: 19, stepMinutes: 60 }, 5, hrrr.fileIndexOf);
    assert.ok(hourly.some((s) => s.weight < FORECAST_HOUR_SLOTS), 'the crowded bar does shrink the weights');
    assert.ok(spans(hourly).every((x) => x === 1), 'an hourly model keeps today\'s width');
    assert.ok(hourly.every((s, k) => forecastSlotLayout(s.forecast, k).labelled));
    const subh = getDataset('hrrr-subh');
    const quarter = slotsFor({ initMs: newest.initMs, maxSteps: 18, published: 19, stepMinutes: 15 }, 5, subh.fileIndexOf);
    assert.ok(spans(quarter).every((x) => x === 1), 'a 15-minute model keeps today\'s width');
    // NBM-like: 3 h and 6 h steps are 3x and 6x an hourly one.
    const run = { initMs: newest.initMs, maxSteps: 264, published: 265, stepMinutes: 60, steps: syn.stepsFor(12) };
    const nbm = slotsFor(run, 5, syn.fileIndexOf);
    const spanAt = (m) => forecastSlotLayout(nbm.find((s) => s.forecast.minutes === H(m)).forecast, 0).span;
    assert.equal(spanAt(2), 1);
    assert.equal(spanAt(51), 3);
    assert.equal(spanAt(198), 6);
    // A step narrower than the label threshold labels every k-th slot only.
    const narrow = { span: 0.25 };
    assert.deepEqual([0, 1, 2, 3, 4].map((k) => forecastSlotLayout(narrow, k).labelled), [true, false, false, true, false]);
});

test('switching to a field with fewer steps puts the cursor on the step just before its time, never after', () => {
    const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const init = T('2026-10-22T12:00Z');
    const timeline = [14, 15, 16, 17, 20, 23, 26].map((h) => stamp(init + (h - 12) * HOUR_MS));
    assert.equal(indexAtOrBefore(timeline, stamp(init + 6 * HOUR_MS)), 3, '18:00 is between 17:00 and 20:00');
    assert.equal(indexAtOrBefore(timeline, stamp(init + 8 * HOUR_MS)), 4, 'a step the timeline has stays');
    assert.equal(indexAtOrBefore(timeline, stamp(init + 40 * HOUR_MS)), 6, 'past the end: the last step');
    assert.equal(indexAtOrBefore(timeline, stamp(init)), -1, 'before the first: none');
    assert.equal(indexAtOrBefore(timeline, null), -1);
    assert.equal(indexAtOrBefore([], '20261022-180000'), -1);
});

test('a 15-minute model keeps its slot width', () => {
    const subh = getDataset('hrrr-subh');
    const hours = buildForecastHours({ initMs: newest.initMs, maxSteps: 18, published: 19, stepMinutes: 15 }, T('2026-10-12T13:30Z'), subh.fileIndexOf);
    assert.ok(hours.every((h) => h.span === 1));
    assert.ok(forecastSlotWeights(1000, hours).every((x) => x === FORECAST_HOUR_SLOTS));
});

test('the dwell grows with the gap to the previous step, up to a cap, and is unchanged for even steps', () => {
    assert.equal(forecastDwellMultiplier(60), 5);
    assert.equal(forecastDwellMultiplier(15), 1.25);
    assert.equal(forecastDwellMultiplier(60, 60), 5);
    assert.equal(forecastDwellMultiplier(60, 120), 10);
    assert.equal(forecastDwellMultiplier(60, 180), 15);
    assert.equal(forecastDwellMultiplier(60, 360), 5 * MODEL_FORECAST_DWELL_MAX_GAP_RATIO, 'capped');
    assert.equal(forecastDwellMultiplier(15, 15), 1.25);
    assert.equal(forecastDwellMultiplier(60, 30), 5, 'a shorter gap never shortens the hold');
});

test('selection: a component must carry no descriptor when the dataset says so, a twin first in the file does not win', () => {
    const idx = parseIdx([
        '1:0:d=2026102212:TMP:2 m above ground:12 hour fcst:ens std dev:',
        '2:100:d=2026102212:TMP:2 m above ground:12 hour fcst:',
        '3:200:d=2026102212:TMP:2 m above ground:12 hour fcst:10% level:',
        '4:300:d=2026102212:TMP:2 m above ground:12 hour fcst:50% level:',
        '5:400:d=2026102212:WIND:10 m above ground:12 hour fcst:',
    ].join('\n'));
    const sel = { file: 'sfc', variable: 'TMP', level: '2 m above ground', timing: 'instant' };
    const strict = synthetic({ idx: { defaultExtra: 'none' } });
    assert.equal(findIdxEntry(idx, sel, H(12), strict).start, 100, 'defaultExtra none: the plain component');
    assert.equal(findIdxEntry(idx, sel, H(12), syn).start, 0, 'any (the default for the existing models) takes the first match');
    assert.equal(findIdxEntry(idx, { ...sel, extra: '10% level' }, H(12), strict).start, 200, 'a selector can ask for a percentile');
    assert.equal(findIdxEntry(idx, { ...sel, extra: 'ens std dev' }, H(12), strict).start, 0);
    assert.equal(findIdxEntry(idx, { ...sel, extra: 'none' }, H(12), syn).start, 100, 'or for the plain one on any dataset');
    assert.equal(findIdxEntry(idx, { ...sel, extra: 'any' }, H(12), strict).start, 0);
    assert.equal(findIdxEntry(idx, { ...sel, extra: '90% level' }, H(12), strict), null);
    // REFS keeps picking its product by its own descriptor.
    const refs = getDataset('refs');
    const refsIdx = parseIdx([
        '1:0:d=2026102212:TMP:2 m above ground:1 hour fcst:ens spread:',
        '2:100:d=2026102212:TMP:2 m above ground:1 hour fcst:wt ens mean:',
    ].join('\n'));
    assert.equal(findIdxEntry(refsIdx, sel, 60, refs, 'mean').start, 100);
    assert.equal(findIdxEntry(refsIdx, sel, 60, refs, 'sprd').start, 0);
});
