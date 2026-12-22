import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import {
    buildForecastHours, buildTimelineSlots, FORECAST_HOUR_SLOTS, forecastHourWeight,
} from '../../src/components/Map/ui/timeline/slots.ts';

const H = 3_600_000;
const T = (s) => Date.parse(s);
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

test('forecast steps start after the newest observed frame and run to the end of the run', () => {
    const run = { initMs: T('2026-10-12T13:00Z'), maxSteps: 18, published: 10 };
    const hours = buildForecastHours(run, T('2026-10-12T14:40Z'));
    assert.equal(hours[0].minutes, 120);
    assert.equal(hours.at(-1).minutes, 18 * 60);
    assert.equal(hours.length, 17);
    assert.deepEqual(hours.map((h) => h.published).lastIndexOf(true), 7, 'f09 is the last published step');
    assert.equal(hours[0].time, run.initMs + 2 * H);
    assert.deepEqual(buildForecastHours(null, 0), []);
});

test('a 15-minute dataset lays a quarter-hour step on the bar', () => {
    const run = { initMs: T('2026-10-12T13:00Z'), maxSteps: 18, published: 10, stepMinutes: 15 };
    // RRFS's sub-hourly files hold the three interior steps, so the index of 315 is file 6.
    const hours = buildForecastHours(run, T('2026-10-12T14:40Z'), (m) => Math.floor(m / 60) + 1);
    // 13:00 + 105 min is 14:45, the first quarter-hour after the newest observed frame.
    assert.equal(hours[0].minutes, 105);
    assert.equal(new Date(hours[0].time).toISOString().slice(11, 16), '14:45');
    assert.equal(hours[1].minutes, 120);
    // An unpublished quarter-hour is dropped; its hour still gets a striped slot.
    const unpublished = hours.filter((h) => !h.published);
    assert.ok(unpublished.length > 0);
    assert.ok(unpublished.every((h) => h.minutes % 60 === 0), 'unpublished quarter-hours are not shown');
    assert.equal(hours.filter((h) => h.published).every((h) => h.minutes % 15 === 0), true);
    assert.equal(hours.at(-1).minutes, 18 * 60);
});

test('an hour is three slots wide until forecast would pass half the bar', () => {
    assert.equal(forecastHourWeight(60, 17), FORECAST_HOUR_SLOTS);
    assert.equal(forecastHourWeight(60, 47), 60 / 47);
    // A 48 h run fills exactly half the bar.
    const w = forecastHourWeight(60, 48);
    assert.ok(Math.abs(w * 48 - 60) < 1e-9);
    assert.equal(forecastHourWeight(60, 0), 0);
});

test('timeline slots: observed 2-minute slots, then one weighted slot per hour with frames continuing', () => {
    const observed = [stamp(T('2026-10-12T14:36Z')), stamp(T('2026-10-12T14:38Z')), stamp(T('2026-10-12T14:40Z'))];
    const hours = buildForecastHours({ initMs: T('2026-10-12T13:00Z'), maxSteps: 18, published: 4 }, T('2026-10-12T14:40Z'));
    const slots = buildTimelineSlots(observed, hours);
    assert.equal(slots.length, 3 + hours.length);
    assert.deepEqual(slots.slice(0, 3).map((s) => [s.frame, s.weight, s.forecast]), [[0, 1, null], [1, 1, null], [2, 1, null]]);
    assert.equal(slots[3].frame, 3);
    assert.equal(slots[3].forecast.minutes, 120);
    assert.equal(slots[3].weight, forecastHourWeight(3, hours.length));
    // Without forecast hours the bar is exactly today's.
    assert.deepEqual(buildTimelineSlots(observed, []).map((s) => s.frame), [0, 1, 2]);
});

/** Run useTimelineFrameStatus with a stub React (memos recompute on every call). */
function frameStatus(props) {
    const react = {
        useMemo: (fn) => fn(),
        useCallback: (fn) => fn,
        useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    };
    const imports = {
        react,
        '@edgewarn/web-utils/time': { parseTimestampUTC },
        '../ui/timeline/timelineModel': { timeOf: (ts) => parseTimestampUTC(ts)?.getTime() ?? null },
        '@edgewarn/web-utils/goes': { getGoesBand: () => null, getGoesSector: () => ({ cadenceMin: 5 }), channelOf: () => '', getGoesComposite: () => null },
        '@edgewarn/web-utils/mrms': { getMrmsProduct: () => ({ heavy: false }) },
        '../layers/mrms/mrmsSource': {
            isMrmsProduct: (id) => id === 'mrms', mrmsLabel: () => 'MRMS', MRMS_MAX_FRAME_GAP_MS: 5 * 60_000,
            pickMrmsFrame: (ts, list) => list.find((x) => x === ts) ?? null,
        },
        '../layers/goes/goesSource': { isGoesS3Product: () => false, pickGoesFrame: () => null },
        '../layers/goes/goesView': { goesViewKey: (id) => id },
    };
    const loaded = { exports: {} };
    const code = ts.transpileModule(readFileSync(new URL('../../src/components/Map/hooks/useTimelineFrameStatus.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, { exports: loaded.exports, require: (id) => { assert.ok(imports[id], id); return imports[id]; } });
    return loaded.exports.useTimelineFrameStatus(props);
}

test('in forecast frames only the model gates; observation layers do not', () => {
    const obs = ['20261012-143800', '20261012-144000'];
    const fc = ['20261012-160000', '20261012-170000'];
    const timestamps = [...obs, ...fc];
    const modelReady = new Set(['20261012-143800', '20261012-144000', '20261012-160000']);
    const base = {
        log: new Map([['mrms', [T('2026-10-12T14:38Z'), T('2026-10-12T14:40Z')]]]),
        timestamps,
        activeLayers: { mrms: { visible: true, opacity: 1 } },
        productTimestamps: { mrms: obs },
        shownFrames: {},
        goesSatellite: 'east',
        goesSector: 'C',
        showStormCells: false,
        showNWSAlerts: false,
        alertsLoading: false,
        observedEndMs: T('2026-10-12T14:40Z'),
        model: { label: 'HRRR 2 m Temperature', has: (t) => modelReady.has(t), shows: (t) => t === '20261012-160000' },
    };
    const s = frameStatus({ ...base, currentIndex: 2 });
    assert.deepEqual(Array.from(s.frameStatus), ['ready', 'ready', 'ready', 'pending']);
    assert.deepEqual(Array.from(s.lamps, (l) => l.id), ['model'], 'radar lamps are not shown in forecast hours');
    assert.equal(s.currentFrameReady, true, 'radar has no data for 16Z but does not block it');
    assert.equal(s.readyToPlay, false, 'the 17Z hour is not loaded yet');
    assert.equal(s.framesReady, 3);

    const notShown = frameStatus({ ...base, currentIndex: 3 });
    assert.equal(notShown.currentFrameReady, false, 'the model is not drawing 17Z yet');

    const observedFrame = frameStatus({ ...base, currentIndex: 1, model: { ...base.model, shows: () => false } });
    assert.equal(observedFrame.currentFrameReady, false, 'observed frames wait for the model to draw too');
    assert.deepEqual(Array.from(observedFrame.lamps, (l) => l.id), ['mrms', 'model']);

    const noModel = frameStatus({ ...base, model: null, timestamps: obs, currentIndex: 1 });
    assert.equal(noModel.readyToPlay, true, 'with the model off nothing changes');
});

test('a 15-minute model holds each forecast step a quarter as long as an hourly one', async () => {
    const { forecastDwellMultiplier, MODEL_FORECAST_DWELL_MULTIPLIER } = await import('../../src/config/models.ts');
    // The hourly rate is what the constant was tuned for, and must not drift.
    assert.equal(forecastDwellMultiplier(60), MODEL_FORECAST_DWELL_MULTIPLIER);
    // A 15-minute product has four times the steps in the same forecast time, so each is held a
    // quarter as long and a playback sweep covers the same model hours per second.
    assert.equal(forecastDwellMultiplier(15), MODEL_FORECAST_DWELL_MULTIPLIER / 4);
    // Never below one frame, whatever the step.
    assert.equal(forecastDwellMultiplier(5), 1);
});
