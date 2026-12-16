import test from 'node:test';
import assert from 'node:assert/strict';
import {
    convectiveDay,
    createStormReportLoader,
    placeLsr,
    placeSpc,
    reportBlocks,
} from '../src/utils/api/stormReports.ts';
import {
    stormReportColor,
    stormReportFeatures,
    stormReportMagnitude,
    stormReportPopupContent,
    stormReportWindow,
} from '../src/components/Map/maplibre/stormReportMaplibre.ts';
import { buildLayerFamilies } from '../src/components/UI/Panels/layerPicker/buildLayerFamilies.ts';
import { toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 10, 30, 18); // a block start

const lsr = (id, valid, extra = {}) => ({
    id,
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-97.5, 35.4] },
    properties: {
        wfo: 'OUN', type: 'H', magf: 1.75, county: 'Oklahoma', typetext: 'HAIL', state: 'OK', remark: 'Golf balls.',
        city: 'Moore', source: 'Trained Spotter', unit: 'INCH', valid, lon: -97.5, lat: 35.4, qualifier: 'E',
        product_id: 'x', st: 'OK', magnitude: '1.75', ...extra,
    },
});

const spc = (id, valid, extra = {}) => ({
    id,
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-97.4, 35.3] },
    properties: {
        reportType: 'wind', reportTypeLabel: 'Wind', magnitude: '65 mph', location: '3 N Norman', county: 'Cleveland',
        state: 'OK', lat: 35.3, lon: -97.4, comments: 'Trees down.', valid, displayTime: `${valid} UTC`, ...extra,
    },
});

const placed = (key, kind, timeMs, extra = {}) => ({
    key,
    origin: 'lsr',
    place: 'Moore, OK',
    report: {
        id: key, kind, typeText: kind.toUpperCase(), timeMs, lat: 35, lon: -97, hailIn: null, windKt: null, damage: false,
        source: 'Trained Spotter', remark: null, ...extra,
    },
});

test('report blocks cover a range in whole UTC blocks', () => {
    assert.deepEqual(reportBlocks({ startMs: T0 + HOUR, endMs: T0 + 4 * HOUR }), [T0, T0 + 3 * HOUR]);
    assert.deepEqual(reportBlocks({ startMs: T0, endMs: T0 + 3 * HOUR }), [T0]);
    assert.deepEqual(reportBlocks({ startMs: T0, endMs: T0 }), []);
});

test('the convective day runs 12 UTC to 12 UTC, before noon belonging to the day before', () => {
    assert.deepEqual(convectiveDay(Date.UTC(2026, 10, 30, 18)), { startMs: Date.UTC(2026, 10, 30, 12), endMs: Date.UTC(2026, 11, 1, 12) });
    assert.deepEqual(convectiveDay(Date.UTC(2026, 11, 1, 3)), { startMs: Date.UTC(2026, 10, 30, 12), endMs: Date.UTC(2026, 11, 1, 12) });
});

test('reports keep their place and a key unique across sources', () => {
    const a = placeLsr(lsr('17', '2026-11-30T18:20:00Z'));
    assert.equal(a.key, 'lsr:17');
    assert.equal(a.place, 'Moore, OK');
    assert.equal(a.report.kind, 'hail');
    assert.equal(a.report.hailIn, 1.75);
    assert.equal(placeLsr(lsr('18', '')), null);

    const b = placeSpc(spc('17', '0130'), Date.UTC(2026, 10, 30, 12));
    assert.equal(b.key, 'spc:17');
    assert.equal(b.place, '3 N Norman, OK');
    assert.equal(b.report.timeMs, Date.UTC(2026, 11, 1, 1, 30), 'before 12 UTC is the next calendar day');
});

test('the loader asks IEM once per block and keeps only that block\'s reports', async () => {
    const asked = [];
    const loader = createStormReportLoader({
        now: () => T0 + 10 * HOUR,
        fetchLsr: async (params) => {
            asked.push(params);
            return { type: 'FeatureCollection', features: [lsr('a', '2026-11-30T18:30:00Z'), lsr('b', '2026-11-30T21:05:00Z'), lsr('c', '2026-11-30T19:10:00Z', { type: 'T', typetext: 'TORNADO' })] };
        },
        fetchSpc: async () => { throw new Error('SPC is not asked outside its day'); },
    });
    const first = await loader.load({ startMs: T0, endMs: T0 + 2 * HOUR });
    assert.deepEqual(asked, [{ currentTimestamp: '20261130-193000', windowMinutes: 90 }]);
    assert.deepEqual(first.map((p) => p.key), ['lsr:a', 'lsr:c'], 'oldest first, inside the range');
    await loader.load({ startMs: T0 + HOUR, endMs: T0 + 3 * HOUR });
    assert.equal(asked.length, 1, 'the block is cached');
});

test('blocks after the present are not asked for, SPC joins inside its day and a failed source is empty', async () => {
    const now = Date.UTC(2026, 10, 30, 19);
    const asked = [];
    let lsrFails = true;
    const loader = createStormReportLoader({
        now: () => now,
        fetchLsr: async (params) => {
            asked.push(params.currentTimestamp);
            if (lsrFails) throw new Error('offline');
            return { type: 'FeatureCollection', features: [lsr('a', '2026-11-30T18:30:00Z')] };
        },
        fetchSpc: async () => ({ type: 'FeatureCollection', features: [spc('w1', '1845'), spc('w2', '1300')] }),
    });
    const range = { startMs: now - HOUR, endMs: now + 6 * HOUR };
    const firstTry = await loader.load(range);
    assert.deepEqual(asked, ['20261130-193000']);
    assert.deepEqual(firstTry.map((p) => p.key), ['spc:w1']);
    lsrFails = false;
    const secondTry = await loader.load(range);
    assert.equal(asked.length, 2, 'a failure is not cached');
    assert.deepEqual(secondTry.map((p) => p.key), ['lsr:a', 'spc:w1']);
});

test('the map shows the hour up to its time, newest and most severe on top, older ones fainter', () => {
    const t = T0 + 2 * HOUR;
    assert.deepEqual(stormReportWindow(t), { startMs: t - HOUR, endMs: t + 1 });
    const collection = stormReportFeatures([
        placed('old', 'tornado', t - 2 * HOUR),
        placed('t', 'tornado', t - HOUR),
        placed('w', 'wind', t),
        placed('f', 'flood', t - HOUR / 2),
        placed('later', 'hail', t + 60_000),
    ], t);
    assert.deepEqual(collection.features.map((f) => f.properties.key), ['f', 'w', 't']);
    const byKey = Object.fromEntries(collection.features.map((f) => [f.properties.key, f.properties]));
    assert.equal(byKey.w.opacity, 1);
    assert.equal(byKey.t.opacity, 0.35);
    assert.equal(byKey.f.opacity, 0.675);
    assert.equal(byKey.f.color, stormReportColor('other'));
    assert.deepEqual(collection.features[2].geometry.coordinates, [-97, 35]);
});

test('report colours follow the kind', () => {
    assert.equal(stormReportColor('tornado'), '#ef4444');
    assert.equal(stormReportColor('hail'), '#16a34a');
    assert.equal(stormReportColor('wind'), '#2563eb');
    assert.equal(stormReportColor('flood'), '#64748b');
});

test('the popup gives kind, place and time, magnitude in the user\'s unit, remarks and source', () => {
    assert.equal(stormReportMagnitude(placed('h', 'hail', 0, { hailIn: 1.75 }).report, 'mph'), '1.75 in hail');
    assert.equal(stormReportMagnitude(placed('w', 'wind', 0, { windKt: 56.5 }).report, 'mph'), '65mph wind');
    assert.equal(stormReportMagnitude(placed('w', 'wind', 0, { windKt: 56.5 }).report, 'kts'), '57kts wind');
    assert.equal(stormReportMagnitude(placed('d', 'wind', 0, { damage: true }).report, 'mph'), 'Damage reported');
    assert.equal(stormReportMagnitude(placed('t', 'tornado', 0).report, 'mph'), null);

    const content = stormReportPopupContent(placed('w', 'wind', Date.UTC(2026, 10, 30, 18, 42), {
        typeText: 'TSTM WND GST', windKt: 56.5, remark: 'Measured at the mesonet site.',
    }), 'mph');
    assert.deepEqual(content, {
        color: '#2563eb',
        title: 'Thunderstorm wind gust',
        subtitle: 'Moore, OK at Nov 30, 18:42 UTC',
        magnitude: '65mph wind',
        remark: 'Measured at the mesonet site.',
        source: 'NWS local storm report · Trained Spotter',
    });
    assert.equal(stormReportPopupContent({ ...placed('s', 'hail', 0), origin: 'spc' }, 'mph').source, 'SPC storm reports');
});

test('storm reports at the map time sit with the hazards and switch from their row', () => {
    const sections = buildLayerFamilies({ products: [], isMrmsProduct: () => false, isGoesProduct: () => false });
    const item = sections.flatMap((s) => s.singles).find((i) => i.id === 'storm_reports');
    assert.equal(item?.category, 'hazards');
    let toggled = 0;
    const binding = toggleBinding(item, {
        layerState: { showStormReports: false, toggleStormReports: () => { toggled += 1; } },
        activeLayers: {}, onLayerToggle: () => {}, onOpacityChange: () => {},
    });
    assert.equal(binding.on, false);
    binding.toggle();
    assert.equal(toggled, 1);
});
