import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lightningWindow, sampleLightning, selectLightningCandidate, LIGHTNING_SENTINELS } from '@edgewarn/web-utils/mrms';
import { WindowSink } from '../src/utils/mrms/volume/WindowSink.ts';
import { MrmsJobRunner } from '../src/utils/mrms/jobRunner.ts';
import { buildSimpleGrib } from './fixtures/mrms/grib2-builder.mjs';
import { useExtremeWeatherBrief } from '../src/components/Dashboard/hooks/useExtremeWeatherBrief.ts';

const NOW = Date.UTC(2026, 9, 14, 18, 2);
const reading = (stage, extra = {}) => ({ stage, issuedAtMs: NOW, probability: null, distanceMiles: null, ...extra });
const candidate = (stage, extra) => selectLightningCandidate([reading(stage, extra)], NOW);

test('probability thresholds match the agreed level-6 cap', () => {
    for (const [stage, probability, threat] of [
        ['probability60', 19.9, null], ['probability60', 20, 8], ['probability60', 49.9, 8],
        ['probability60', 50, 6], ['probability30', 20, 6], ['probability30', 100, 6],
        ['probability30', 0, null], ['probability30', NaN, null], ['probability30', 101, null],
    ]) assert.equal(candidate(stage, { probability })?.threatLevel ?? null, threat);
});

test('15- and 5-minute density use distance bands without increasing severity from magnitude', () => {
    for (const [stage, distanceMiles, threat] of [
        ['activity15', 10, 6], ['activity15', 10.01, 8], ['activity15', 25, 8],
        ['activity5', 10, 6], ['activity5', 25, 6], ['activity5', 25.01, null],
        ['activity5', NaN, null], ['activity15', -1, null],
    ]) assert.equal(candidate(stage, { distanceMiles })?.threatLevel ?? null, threat);
    assert.equal(candidate('activity15', { distanceMiles: 3 }).title, 'Lightning detected within 3 miles');
});

test('strongest evidence wins; equal levels progress from 60 to 30 to 15 to 5', () => {
    const readings = [reading('probability60', { probability: 80 }), reading('probability30', { probability: 40 }),
        reading('activity15', { distanceMiles: 5 }), reading('activity5', { distanceMiles: 20 })];
    for (let length = 1; length <= 4; length++) {
        assert.equal(selectLightningCandidate(readings.slice(0, length), NOW).stage, readings[length - 1].stage);
    }
    assert.equal(selectLightningCandidate([reading('activity15', { distanceMiles: 20 }), readings[0]], NOW).stage, 'probability60');
    assert.equal(selectLightningCandidate([reading('probability30', { probability: 0 }), readings[3]], NOW).stage, 'activity5');
});

test('freshness is source-based and probability windows shrink without becoming arrival times', () => {
    assert.equal(selectLightningCandidate([reading('activity5', { distanceMiles: 1 })], NOW + 5 * 60_000 + 1), null);
    assert.equal(selectLightningCandidate([reading('probability30', { probability: 80 })], NOW + 6 * 60_000 + 1), null);
    assert.equal(selectLightningCandidate([reading('activity15', { distanceMiles: 1, issuedAtMs: NOW + 60_001 })], NOW), null);
    const result = selectLightningCandidate([reading('probability30', { probability: 80 })], NOW + 4 * 60_000);
    assert.equal(result.detail, '80% chance of lightning within 26 minutes.');
});

const grid = { ni: 3, nj: 3, lat1: 40.01, lon1: 259.99, lat2: 39.99, lon2: 260.01,
    di: 0.01, dj: 0.01, scanMode: 0, R: 0, E: 0, D: 0, nbits: 16, refTime: new Date(NOW).toISOString() };
const windowMessage = values => ({ type: 'window', jobId: 1, grid, rows: [0, 2], cols: [0, 2], data: new Float32Array(values).buffer });

test('probability samples only the containing grid cell and preserves unknown coverage', () => {
    const location = { lat: 40, lon: -100 };
    for (const missing of [NaN, 0, -1, -3, -99900]) {
        assert.equal(sampleLightning('probability30', location, windowMessage([100, 100, 100, 100, missing, 100, 100, 100, 100])).probability, null);
    }
    assert.equal(sampleLightning('probability30', location, windowMessage([100, 100, 100, 100, 30, 100, 100, 100, 100])).probability, 30);
});

test('NLDN sampling normalizes longitude and finds nearest active cell, ignoring missing values', () => {
    const value = sampleLightning('activity5', { lat: 40, lon: -100 }, windowMessage([-1, NaN, 0, -3, 0, 0.001, 0, 0, 10]));
    assert.ok(value.distanceMiles > 0.5 && value.distanceMiles < 0.6);
    assert.equal(sampleLightning('activity5', { lat: 45, lon: -100 }, windowMessage(Array(9).fill(1))).distanceMiles, null);
    assert.throws(() => sampleLightning('activity5', { lat: 40, lon: -100 }, windowMessage([1])), /Incomplete/);
});

test('map WindowSink decodes NLDN physical densities and masks -1', () => {
    const sink = new WindowSink({ rows: [0, 0], cols: [0, 2], sentinels: LIGHTNING_SENTINELS, expected: null });
    sink.begin({ ...grid, R: -1000, D: 3 });
    sink.row(0, new Uint16Array([0, 1000, 1001]));
    assert.ok(Number.isNaN(sink.data[0]));
    assert.equal(sink.data[1], 0);
    assert.ok(Math.abs(sink.data[2] - 0.001) < 1e-8);
});

test('the existing map job runner decodes compressed GRIB into lightning evidence', async () => {
    const bytes = buildSimpleGrib({ ni: 3, nj: 3, nbits: 11, R: -1000, D: 3, gzip: true,
        values: [0, 1000, 1000, 1000, 1001, 1000, 1000, 1000, 1000], grid });
    const messages = [];
    const runner = new MrmsJobRunner({ windowGrid: null, post: message => messages.push(message),
        open: async () => ({ body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }), fromCache: false }) });
    await runner.handle({ type: 'window', jobId: 1, url: 'fixture', rows: [0, 2], cols: [0, 2], sentinels: LIGHTNING_SENTINELS });
    assert.equal(messages[0].type, 'window', JSON.stringify(messages));
    assert.equal(messages[1].type, 'done');
    assert.ok(Number.isNaN(new Float32Array(messages[0].data)[0]));
    const observed = sampleLightning('activity15', { lat: 40, lon: -100 }, messages[0]);
    assert.ok(observed.distanceMiles < 1e-9);
    assert.equal(selectLightningCandidate([observed], observed.issuedAtMs).threatLevel, 6);
});

test('regional windows reject locations outside CONUS and clamp domain edges', () => {
    assert.equal(lightningWindow({ lat: 65, lon: -150 }), null);
    assert.equal(lightningWindow({ lat: NaN, lon: -100 }), null);
    const edge = lightningWindow({ lat: 54.995, lon: -129.995 });
    assert.equal(edge.rows[0], 0);
    assert.equal(edge.cols[0], 0);
    assert.ok(edge.rows[1] > 0 && edge.cols[1] > 0);
});

function brief({ alerts = [], outlook = [], forecast = null, storms = [], lightning = null } = {}) {
    function Probe() {
        const result = useExtremeWeatherBrief(alerts, outlook, forecast, [], storms, lightning);
        return React.createElement('script', { type: 'application/json' }, JSON.stringify(result));
    }
    const markup = renderToStaticMarkup(React.createElement(Probe));
    return JSON.parse(markup.slice(markup.indexOf('>') + 1, markup.lastIndexOf('</script>')));
}

test('observed lightning can lead independently of StormProb and supplies its own action', () => {
    const result = brief({ lightning: candidate('activity15', { distanceMiles: 2 }) });
    assert.equal(result.title, 'Lightning detected within 2 miles');
    assert.equal(result.detail, '');
    assert.equal(result.sources, 'NOAA MRMS · NLDN');
    assert.match(result.action, /Move indoors/);
    assert.equal(result.guidance.length, 0);
});

test('official alerts retain precedence and carry lightning evidence as guidance', () => {
    const result = brief({ alerts: [{ properties: { event: 'Tornado Warning', expires: new Date(Date.now() + 3600_000).toISOString(), instruction: 'Take shelter now.' } }],
        lightning: candidate('activity5', { distanceMiles: 1 }) });
    assert.match(result.title, /^Tornado Warning/);
    assert.equal(result.action, 'Take shelter now.');
    assert.deepEqual(result.guidance, ['Lightning detected within 1 mile.']);
});

test('flood warnings never present associated thunderstorm arrival as flooding timing', () => {
    const storm = { stormId: 1, isFresh: true, hasCurrentImpact: false, hasProjectedImpact: true,
        minutesUntilImpact: 15, threatLevel: 4, associatedAlerts: [], associatedAlertIds: ['test-warning'] };
    for (const event of ['Flash Flood Warning', 'Flood Warning']) {
        const result = brief({ alerts: [{ id: 'test-warning', properties: {
            event, expires: new Date(Date.now() + 3600_000).toISOString(), instruction: 'Avoid flooded roads.',
        } }], storms: [storm] });
        assert.equal(result.detail, '');
        assert.equal(result.sources, 'National Weather Service');
        assert.equal(result.action, 'Avoid flooded roads.');
        assert.doesNotMatch(JSON.stringify(result), /StormProb|ETA/);
    }
    for (const event of ['Tornado Warning', 'Severe Thunderstorm Warning']) {
        const result = brief({ alerts: [{ id: 'test-warning', properties: {
            event, expires: new Date(Date.now() + 3600_000).toISOString(),
        } }], storms: [storm] });
        assert.match(result.detail, /ETA 15 minutes/);
        assert.match(result.sources, /StormProb/);
    }
});

test('existing StormProb imminent gate leads and retains NLDN evidence', () => {
    const storm = { stormId: 1, isFresh: true, hasCurrentImpact: true, hasProjectedImpact: false,
        minutesUntilImpact: 0, threatLevel: 6, associatedAlerts: [], confidenceLabel: 'Current impact' };
    const result = brief({ storms: [storm], lightning: candidate('activity5', { distanceMiles: 2 }) });
    assert.match(result.title, /^Thunderstorm currently/);
    assert.ok(result.guidance.includes('Lightning detected within 2 miles.'));
});

test('60-minute probability is advance guidance below existing immediate hazards', () => {
    const lightning = candidate('probability60', { probability: 80 });
    const outlook = [{ kind: 'spc', priority: 3, summary: 'Severe weather possible' }]; // level 6
    const result = brief({ outlook, lightning });
    assert.equal(result.title, 'Severe weather possible');
    assert.ok(result.guidance.includes('80% chance of lightning within 60 minutes.'));
    assert.match(brief({ lightning }).title, /lightning potential/);
});

test('stronger hazards and official sources on ties retain precedence over lightning candidates', () => {
    const lightning = candidate('probability30', { probability: 90 });
    for (const priority of [3, 4, 5]) {
        const result = brief({ outlook: [{ kind: 'spc', priority, summary: `Outlook ${priority}` }], lightning });
        assert.equal(result.title, `Outlook ${priority}`);
    }
    assert.equal(brief().kind, 'unavailable');
});

test('nearby 5-minute lightning overrides outlooks while preserving their guidance and severity', () => {
    for (const distanceMiles of [0, 4, 9.99, 10]) {
        for (const priority of [3, 4, 5]) {
            const lightning = candidate('activity5', { distanceMiles });
            const summary = `Official outlook ${priority}`;
            const result = brief({ outlook: [{ kind: 'spc', priority, summary }], lightning });
            assert.equal(lightning.threatLevel, 6);
            assert.equal(result.title, lightning.title);
            assert.equal(result.detail, '');
            assert.deepEqual(result.guidance, [summary]);
        }
    }
});

test('15-minute activity, distant 5-minute activity and forecasts keep existing outlook priority', () => {
    const outlook = [{ kind: 'spc', priority: 3, summary: 'Official outlook' }];
    for (const lightning of [
        candidate('activity15', { distanceMiles: 1 }),
        candidate('activity5', { distanceMiles: 10.001 }),
        candidate('activity5', { distanceMiles: 25 }),
        candidate('probability30', { probability: 100 }),
        candidate('probability60', { probability: 100 }),
        selectLightningCandidate([reading('activity5', { distanceMiles: 1 })], NOW + 5 * 60_000 + 1),
    ]) assert.equal(brief({ outlook, lightning }).title, 'Official outlook');
});

test('qualifying imminent and near-term StormProb gates remain ahead of nearby 5-minute lightning', () => {
    for (const minutesUntilImpact of [10, 25]) {
        const storm = { stormId: 1, isFresh: true, hasCurrentImpact: false, hasProjectedImpact: true,
            minutesUntilImpact, threatLevel: 4, associatedAlerts: [], confidenceLabel: 'Storm forecast' };
        const result = brief({ storms: [storm], lightning: candidate('activity5', { distanceMiles: 1 }) });
        assert.match(result.title, /^Thunderstorm/);
        assert.ok(result.guidance.includes('Lightning detected within 1 mile.'));
    }
});

test('outlook timing is shown once alongside concise storm and lightning guidance', () => {
    const forecast = { daily: [], current: { temperature: null }, hourly: [
        { label: 'Now', category: 'thunder' }, { label: '8 PM', category: 'thunder' },
    ] };
    const storm = { stormId: 2, isFresh: true, hasProjectedImpact: true, hasCurrentImpact: false,
        minutesUntilImpact: 45, threatLevel: 6, associatedAlerts: [] };
    const result = brief({ forecast, storms: [storm],
        outlook: [{ kind: 'wpc-ero', priority: 3, summary: 'Scattered flash flooding is possible.' }],
        lightning: candidate('activity5', { distanceMiles: 13 }) });
    assert.equal(result.detail, 'Thunderstorms possible through 8 PM.');
    assert.deepEqual(result.guidance, [
        'Thunderstorm may approach within about 45 minutes (StormProb).',
        'Lightning detected within 13 miles.',
    ]);
});
