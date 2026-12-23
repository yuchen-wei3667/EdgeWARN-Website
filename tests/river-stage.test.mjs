import test from 'node:test';
import assert from 'node:assert/strict';

import { joinRiverGauges, parseRiverDetail, parseRiverHorizon } from '../src/utils/api/nwps.ts';
import { categoryAt, forecastPeak, formatStage, impactAt, riverHeadline, riverOutlook, stageAt } from '../src/utils/rivers/riverStage.ts';
import { buildHydrograph } from '../src/utils/rivers/hydrograph.ts';
import { gaugeLevels, horizonDays, riverFeature } from '../src/components/Map/maplibre/riverStageMaplibre.ts';
import { riverImageId, riverMark, riverMarks } from '../src/components/Map/rivers/riverMarkPaths.ts';
import { RIVER_STAGE_COLORS } from '../src/components/Map/constants.ts';

const HOUR = 3_600_000;
// On the hour: the outlook rounds the times it works out to the clock hour.
const NOW = Date.parse('2026-12-23T02:00:00Z');
const row = (attributes) => ({ attributes });
const place = { gaugelid: 'BKWN4', latitude: 40.475, longitude: -74.5758, waterbody: 'Millstone River', location: 'Blackwells Mills', state: 'NJ', units: 'ft' };
const observedRow = row({ ...place, status: 'no_flooding', observed: '2.2', obstime: '2026-12-23 01:15:00' });
const forecastRow = row({ ...place, status: 'moderate', forecast: '10.6', fcsttime: '2026-12-25 12:00:00' });

/* ── the feed ── */

test('the two feed layers join into one gauge, with feed times read as UTC', () => {
    const [gauge, ...rest] = joinRiverGauges({ features: [observedRow] }, { features: [forecastRow] });
    assert.equal(rest.length, 0);
    assert.deepEqual(gauge.observed, { value: 2.2, category: 'none', t: Date.parse('2026-12-23T01:15:00Z') });
    assert.deepEqual(gauge.peak, { value: 10.6, category: 'moderate', t: Date.parse('2026-12-25T12:00:00Z') });
});

test('a gauge forecast to flood stays even without a current reading', () => {
    const [gauge] = joinRiverGauges({ features: [] }, { features: [forecastRow] });
    assert.equal(gauge.observed, null);
    assert.equal(gauge.peak.category, 'moderate');
});

test('missing values, unknown categories and unusable times are left out', () => {
    const bad = [
        row({ ...place, status: 'no_flooding', observed: '-999', obstime: '2026-12-23 01:15:00' }),
        row({ ...place, status: 'not_defined', observed: '2', obstime: '2026-12-23 01:15:00' }),
        row({ ...place, status: 'no_flooding', observed: '2', obstime: 'N/A' }),
        row({ ...place, status: 'no_flooding', observed: '', obstime: '2026-12-23 01:15:00' }),
        row({ ...place, latitude: null, status: 'no_flooding', observed: '2', obstime: '2026-12-23 01:15:00' }),
    ];
    assert.deepEqual(joinRiverGauges({ features: bad }, { features: [] }), []);
});

test('an error sent with status 200 is an error, not an empty country', () => {
    assert.throws(() => joinRiverGauges({ error: { message: 'timeout' } }, { features: [] }), /timeout/);
    assert.throws(() => parseRiverHorizon({ error: {} }));
});

test('tide gauges lose the datum from their place name', () => {
    const [gauge] = joinRiverGauges({ features: [row({ ...observedRow.attributes, location: 'Annapolis (IN MLLW)' })] }, { features: [] });
    assert.equal(gauge.place, 'Annapolis');
});

const gaugeJson = {
    rfc: { name: 'Middle Atlantic River Forecast Center' },
    flood: {
        categories: { action: { stage: 7, flow: 2720 }, minor: { stage: 9, flow: -9999 }, moderate: { stage: 10, flow: -9999 }, major: { stage: 15, flow: -9999 } },
        impacts: [{ stage: 9, statement: 'River Road  floods.' }, { stage: 13, statement: 'Washington Street is flooded.' }, { stage: 10, statement: 'The canal is flooded.' }, { stage: -9999, statement: 'x' }],
    },
};
const seriesJson = {
    observed: { primaryUnits: 'ft', data: [{ validTime: '2026-12-23T01:15:00Z', primary: 2.2 }, { validTime: '2026-12-23T00:15:00Z', primary: 2.3 }, { validTime: '2026-12-23T00:30:00Z', primary: -999 }] },
    forecast: { primaryUnits: 'ft', issuedTime: '2026-12-22T15:22:00Z', data: [{ validTime: '2026-12-23T12:00:00Z', primary: 2.4 }, { validTime: '2026-12-25T00:00:00Z', primary: 8 }, { validTime: '2026-12-25T12:00:00Z', primary: 10.6 }] },
};

test('a gauge in full: thresholds, impacts highest first, readings oldest first', () => {
    const detail = parseRiverDetail(gaugeJson, seriesJson);
    assert.deepEqual(detail.thresholds, { action: 7, minor: 9, moderate: 10, major: 15 });
    assert.deepEqual(detail.impacts.map((impact) => impact.value), [13, 10, 9]);
    assert.equal(detail.impacts[2].text, 'River Road floods.');
    assert.deepEqual(detail.observed.map((point) => point.v), [2.3, 2.2]);
    assert.equal(detail.issuedAt, Date.parse('2026-12-22T15:22:00Z'));
});

test('a gauge forecast by flow reads its thresholds and impacts in the units of its series', () => {
    const detail = parseRiverDetail(
        { flood: { categories: { action: { stage: 85000, flow: 85000 }, minor: { stage: -9999, flow: 95000 } }, impacts: [{ stage: 130000, statement: 'Road floods.' }] } },
        { observed: { primaryUnits: 'kcfs', data: [{ validTime: '2026-12-23T01:00:00Z', primary: 9.3 }] }, forecast: {} },
    );
    assert.deepEqual(detail.thresholds, { action: 85, minor: 95 });
    assert.equal(detail.impacts[0].value, 130);
    assert.equal(detail.issuedAt, null);
});

/* ── words ── */

test('the headline puts the worse of now and ahead first', () => {
    assert.equal(riverHeadline('none', 'none'), 'No flooding');
    assert.equal(riverHeadline('none', 'moderate'), 'Moderate flooding forecast');
    assert.equal(riverHeadline('none', 'action'), 'Nearing flood stage');
    assert.equal(riverHeadline('minor', 'major'), 'Minor flooding now, major forecast');
    assert.equal(riverHeadline('major', 'none'), 'Major flooding now');
});

const hourOnly = (t) => `T+${Math.round((t - NOW) / HOUR)}h`;
const river = (observed, forecast, thresholds = { action: 7, minor: 9, moderate: 10 }) => ({
    units: 'ft', thresholds, impacts: [], issuedAt: null, center: '',
    observed: observed.map(([h, v]) => ({ t: NOW + h * HOUR, v })),
    forecast: forecast.map(([h, v]) => ({ t: NOW + h * HOUR, v })),
});

test('the outlook says when flood stage is passed, how high it gets, and when it drops back', () => {
    const rises = river([[-1, 5], [0, 5]], [[10, 9], [20, 11], [30, 8]]);
    assert.equal(riverOutlook(rises, NOW, hourOnly), 'Passes flood stage about T+10h. Crests near 11 ft T+20h, 2 ft above flood stage.');
    const flooding = river([[-1, 10], [0, 10]], [[10, 9.5], [20, 8.5]]);
    assert.equal(riverOutlook(flooding, NOW, hourOnly), 'Falls below flood stage about T+15h.');
});

test('a forecast that ends on its highest point is still rising, not a crest', () => {
    const text = riverOutlook(river([[0, 5]], [[10, 8], [20, 10]]), NOW, hourOnly);
    assert.match(text, /still rising when the forecast ends/);
    assert.doesNotMatch(text, /Crest/);
});

test('no forecast, an expired one and a quiet one each say so', () => {
    assert.match(riverOutlook(river([[0, 5]], []), NOW, hourOnly), /does not post a forecast/);
    assert.match(riverOutlook(river([[0, 5]], [[-10, 5]]), NOW, hourOnly), /has run out/);
    assert.equal(riverOutlook(river([[0, 5]], [[6, 5], [12, 4]]), NOW, hourOnly), 'Steady or falling, 4 ft below flood stage.');
});

test('levels between points, categories and impacts', () => {
    const detail = river([[-2, 4], [0, 6]], [[6, 8], [12, 10]]);
    assert.equal(stageAt(detail, NOW - HOUR), 5);
    assert.equal(stageAt(detail, NOW + 9 * HOUR), 9);
    assert.equal(stageAt(detail, NOW + 99 * HOUR), null);
    assert.equal(categoryAt(9, detail.thresholds), 'minor');
    assert.equal(categoryAt(6.9, detail.thresholds), 'none');
    assert.equal(forecastPeak(detail.forecast, NOW).atEnd, true);
    assert.equal(impactAt([{ value: 9, text: 'a' }, { value: 13, text: 'b' }], 10.6).text, 'a');
    assert.equal(impactAt([{ value: 9, text: 'a' }], 8), null);
    assert.equal(formatStage(0.038, 'kcfs'), '0.038 kcfs');
});

/* ── the chart ── */

test('the chart always holds flood stage, and flood stage keeps its label when bands crowd', () => {
    const quiet = buildHydrograph(river([[-40, 2], [0, 2]], [[6, 2], [48, 2]], { minor: 30 }), NOW);
    assert.ok(quiet.scale.hi > 30);
    const crowded = buildHydrograph(river([[-40, 2], [0, 2]], [[6, 2], [48, 10.6]], { action: 7, minor: 9, moderate: 10, major: 15 }), NOW);
    const labelled = crowded.bands.filter((band) => band.labelled).map((band) => band.category);
    assert.ok(labelled.includes('minor'));
    assert.ok(!labelled.includes('moderate'), 'a foot above flood stage would overlap its label');
    assert.ok(!crowded.bands.some((band) => band.category === 'major'), 'a level the river stays under is not drawn');
    for (const band of crowded.bands) assert.ok(band.top < band.bottom && band.top >= 0 && band.bottom <= 1, band.category);
});

test('the chart needs two points, and a gauge without a forecast ends at now', () => {
    assert.equal(buildHydrograph(river([[0, 2]], []), NOW), null);
    const alone = buildHydrograph(river([[-30, 2], [-28, 2.5], [0, 2]], [], {}), NOW);
    assert.equal(alone.nowX, 1);
    assert.equal(alone.forecast.line, '');
});

/* ── the map ── */

const [gauge] = joinRiverGauges({ features: [observedRow] }, { features: [forecastRow] });
const minorBy = (t) => new Map([['BKWN4', { value: 9.2, category: 'minor', t }]]);
const crest = gauge.peak.t;

test('at now a mark holds the current level and the forecast above it', () => {
    const { now, peak } = gaugeLevels(gauge, null);
    assert.equal(now.category, 'none');
    assert.equal(peak.category, 'moderate');
});

test('ahead of now a mark turns solid only at a level the forecast has reached by the map time', () => {
    const at = (t, before, after) => gaugeLevels(gauge, { t, before, after });
    const early = crest - 12 * HOUR;
    assert.equal(at(early, null, minorBy(early + HOUR)).now.category, 'none', 'a crest later that day is not claimed');
    assert.equal(at(early, null, minorBy(early - HOUR)).now.category, 'minor');
    assert.equal(at(early, minorBy(early - 9 * HOUR), null).peak.category, 'moderate', 'the high is still ahead');
    assert.equal(at(crest, null, null).now.category, 'moderate');
    assert.equal(at(crest, null, null).peak, null);
});

test('the label is the forecast level with its time once the mark shows a forecast', () => {
    const label = (cursor) => riverFeature(gauge, cursor, () => 'Fri 7 AM').properties._label;
    assert.equal(label(null), '10.6 ft Fri 7 AM');
    assert.equal(label({ t: crest, before: null, after: null }), '10.6 ft Fri 7 AM');
    assert.equal(riverFeature({ ...gauge, peak: null }, null, () => 'x').properties._label, '2.2 ft');
});

test('the day layers around a map time, held to the 14 NOAA has', () => {
    assert.deepEqual(horizonDays(2 * HOUR), { before: 0, after: 1 });
    assert.deepEqual(horizonDays(24 * HOUR), { before: 0, after: 1 });
    assert.deepEqual(horizonDays(60 * HOUR), { before: 2, after: 3 });
    assert.deepEqual(horizonDays(900 * HOUR), { before: 13, after: 14 });
});

test('every mark a gauge can ask for has an image, and none are drawn twice', () => {
    const ids = riverMarks().map(({ id }) => id);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of [riverImageId(null, null), riverImageId(null, 'major'), riverImageId('none', 'action'), riverImageId('major', null)]) assert.ok(ids.includes(id), id);
});

test('a mark counts its category in waves now and chevrons ahead, and grows with it', () => {
    const strokes = (mark) => mark.paths.at(-1).d.split('M').length - 1;
    const levels = ['action', 'minor', 'moderate', 'major'];
    assert.deepEqual(levels.map((level) => strokes(riverMark(level, null))), [1, 2, 3, 4]);
    assert.deepEqual(levels.map((level) => strokes(riverMark('none', level))), [1, 2, 3, 4]);
    const scales = levels.map((level) => riverMark(level, null).scale);
    assert.deepEqual(scales, [...scales].sort((a, b) => a - b));
});

test('a gauge flooding now with worse ahead shows both, and a calm one is only a dot', () => {
    const fills = (mark) => mark.paths.map((path) => path.fill);
    const both = riverMark('minor', 'major');
    assert.ok(fills(both).includes(RIVER_STAGE_COLORS.minor));
    assert.ok(both.paths.some((path) => path.stroke === RIVER_STAGE_COLORS.major));
    assert.ok(!fills(riverMark('none', 'major')).includes(RIVER_STAGE_COLORS.none));
    assert.ok(fills(riverMark('none', null)).includes(RIVER_STAGE_COLORS.none));
    assert.ok(!fills(riverMark(null, null)).includes(RIVER_STAGE_COLORS.none), 'no reading is not a calm river');
});

test('the flood category colours are the official ones', () => {
    assert.deepEqual(RIVER_STAGE_COLORS, { none: '#00ff00', action: '#ffff00', minor: '#ff9900', moderate: '#ff0000', major: '#cc33ff' });
});
