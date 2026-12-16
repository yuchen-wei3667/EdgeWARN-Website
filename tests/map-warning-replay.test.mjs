import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import {
    createWarningReplayLoader,
    parseWarningQuery,
    warningQueryEndMs,
    warningQueryParams,
} from '../src/utils/api/iemWarnings.ts';
import {
    verificationRange,
    warningEventName,
    warningPopupContent,
    warningReplayFeatures,
    warningsInEffect,
    warningTimesText,
} from '../src/components/Map/maplibre/warningReplayMaplibre.ts';
import { buildLayerFamilies } from '../src/components/UI/Panels/layerPicker/buildLayerFamilies.ts';
import { toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 10, 30, 18);
const NOW = Date.UTC(2026, 11, 2, 12);

const square = [[[[-98, 35], [-97, 35], [-97, 36], [-98, 36], [-98, 35]]]];
const warning = (id, eventKey, startMs, endMs, extra = {}) => ({
    id, eventKey, wfo: 'OUN', phenomena: 'TO', significance: 'W', eventId: 55, year: 2026, status: 'NEW',
    name: 'Tornado Warning', productId: null, issuedMs: startMs, expiresMs: endMs, polygonBeginMs: startMs, polygonEndMs: endMs,
    isEmergency: false, isPds: false, tags: {}, href: null, coordinates: square, ...extra,
});
const report = (kind, timeMs, lat = 35.5, lon = -97.5, extra = {}) => ({
    id: `${kind}${timeMs}`, kind, typeText: kind, timeMs, lat, lon, hailIn: null, windKt: null, damage: false, source: 'x', remark: null, ...extra,
});

test('the proxy takes a whole-hour moment or a short whole-hour range and nothing else', () => {
    const q = (text) => parseWarningQuery(new URLSearchParams(text), NOW);
    assert.deepEqual(q('at=2026-11-30T18:00Z'), { validAtMs: T0 });
    assert.deepEqual(q('start=2026-11-30T18:00Z&end=2026-11-30T21:00Z'), { startMs: T0, endMs: T0 + 3 * HOUR });
    for (const bad of [
        '', 'at=2026-11-30T18:30Z', 'at=2026-11-30T18:00:00Z', 'at=2026-11-30T25:00Z', 'at=2026-02-30T18:00Z',
        'at=2026-11-30T18:00Z&x=1', 'at=2026-11-30T18:00Z&at=2026-11-30T19:00Z&start=2026-11-30T18:00Z',
        'start=2026-11-30T18:00Z', 'start=2026-11-30T18:00Z&end=2026-11-30T18:00Z', 'start=2026-11-30T18:00Z&end=2026-12-01T01:00Z',
        'at=2001-12-31T23:00Z', 'at=2026-12-02T14:00Z', 'at=https://evil.example/', 'ts=2026-11-30T18:00Z',
    ]) assert.equal(q(bad), null, bad);
});

test('the client writes queries the proxy reads, rounded down to the hour', () => {
    assert.equal(warningQueryParams({ validAtMs: T0 + 25 * MIN }).toString(), 'at=2026-11-30T18%3A00Z');
    const range = warningQueryParams({ startMs: T0, endMs: T0 + 3 * HOUR });
    assert.deepEqual(parseWarningQuery(range, NOW), { startMs: T0, endMs: T0 + 3 * HOUR });
    assert.equal(warningQueryEndMs({ validAtMs: T0 }), T0);
    assert.equal(warningQueryEndMs({ startMs: T0, endMs: T0 + HOUR }), T0 + HOUR);
});

test('a block asks for the polygons standing at its start and those issued in it, once each, and is cached', async () => {
    const asked = [];
    const loader = createWarningReplayLoader({
        now: () => NOW,
        fetchWarnings: async (query) => {
            asked.push(query);
            return 'validAtMs' in query
                ? [warning('a', 'OUN.TO.W.0001.2026', T0 - 20 * MIN, T0 + 10 * MIN)]
                : [warning('a', 'OUN.TO.W.0001.2026', T0 - 20 * MIN, T0 + 10 * MIN), warning('b', 'OUN.TO.W.0002.2026', T0 + HOUR, T0 + 2 * HOUR)];
        },
    });
    const first = await loader.load(T0 + 90 * MIN);
    assert.deepEqual(asked, [{ validAtMs: T0 }, { startMs: T0, endMs: T0 + 3 * HOUR }]);
    assert.deepEqual(first.map((w) => w.id), ['a', 'b']);
    await loader.load(T0 + 2 * HOUR);
    assert.equal(asked.length, 2);
});

test('a failed block is not cached', async () => {
    let fail = true;
    const loader = createWarningReplayLoader({
        now: () => NOW,
        fetchWarnings: async () => { if (fail) throw new Error('offline'); return []; },
    });
    await assert.rejects(loader.load(T0));
    fail = false;
    assert.deepEqual(await loader.load(T0), []);
});

test('only polygons in effect at the map time show, the newest of each event', () => {
    const warnings = [
        warning('first', 'OUN.TO.W.0001.2026', T0, T0 + 30 * MIN),
        warning('update', 'OUN.TO.W.0001.2026', T0 + 15 * MIN, T0 + 45 * MIN, { status: 'CON' }),
        warning('other', 'OUN.SV.W.0002.2026', T0 - 10 * MIN, T0 + 40 * MIN, { phenomena: 'SV', name: 'Severe Thunderstorm Warning' }),
        warning('ended', 'OUN.SV.W.0003.2026', T0 - HOUR, T0 + 20 * MIN),
        warning('later', 'OUN.SV.W.0004.2026', T0 + 21 * MIN, T0 + HOUR),
        warning('no times', 'OUN.SV.W.0005.2026', null, null, { issuedMs: null, expiresMs: null }),
    ];
    assert.deepEqual(warningsInEffect(warnings, T0 + 20 * MIN).map((w) => w.id), ['other', 'update']);
    assert.deepEqual(warningsInEffect(warnings, T0 + 10 * MIN).map((w) => w.id), ['ended', 'other', 'first']);
});

test('replayed polygons take the live alerts\' colours and border weights', () => {
    const [feature] = warningReplayFeatures([warning('a', 'k', T0, T0 + HOUR)]).features;
    const colors = getEventColors('Tornado Warning', 'Unknown');
    assert.deepEqual(feature.properties, { id: 'a', fill: colors.dot, border: colors.border, weight: 4 });
    assert.deepEqual(feature.geometry, { type: 'MultiPolygon', coordinates: square });
    assert.equal(warningEventName(warning('b', 'k', T0, T0, { name: null, phenomena: 'SQ' })), 'SQ.W');
});

test('verification reads reports over the shown warnings, at most twelve hours', () => {
    assert.deepEqual(verificationRange([warning('a', 'a', T0, T0 + HOUR), warning('b', 'b', T0 - HOUR, T0 + 30 * MIN)]), { startMs: T0 - HOUR, endMs: T0 + HOUR });
    assert.deepEqual(verificationRange([warning('a', 'a', T0, T0 + 20 * HOUR)]), { startMs: T0, endMs: T0 + 12 * HOUR });
    assert.equal(verificationRange([]), null);
});

test('the popup gives event, office and times, then verification and lead time', () => {
    const w = warning('a', 'k', T0 + 5 * MIN, T0 + 50 * MIN, { isEmergency: true });
    const base = warningPopupContent(w, { status: 'pending' });
    assert.equal(base.title, 'Tornado Warning · Emergency');
    assert.equal(base.subtitle, 'NWS OUN, Nov 30, 18:05 UTC to 18:50 UTC');
    assert.equal(base.magnitude, null);
    assert.equal(base.remark, 'Checking storm reports…');
    assert.equal(base.color, getEventColors('Tornado Warning', 'Unknown').border);

    const verified = warningPopupContent(w, { status: 'done', result: { warning: w, reports: [report('tornado', T0 + 17 * MIN), report('tornado', T0 + 20 * MIN)], verified: true, leadMinutes: 12 } });
    assert.equal(verified.magnitude, 'Verified');
    assert.equal(verified.remark, 'Lead time 12 min · 2 reports inside the polygon while it was in effect.');

    const missed = warningPopupContent(w, { status: 'done', result: { warning: w, reports: [], verified: false, leadMinutes: null } });
    assert.equal(missed.magnitude, 'Not verified');
    assert.equal(warningPopupContent(w, { status: 'failed' }).remark, 'Storm reports could not be loaded to verify this warning.');
    assert.equal(warningPopupContent({ ...w, phenomena: 'SQ' }, { status: 'pending' }).remark, 'This kind of warning is not verified against storm reports.');
    assert.equal(warningTimesText(T0, T0 + 8 * HOUR), 'Nov 30, 18:00 UTC to Dec 1, 02:00 UTC');
});

test('warning replay sits with the hazards and switches from its row', () => {
    const sections = buildLayerFamilies({ products: [], isMrmsProduct: () => false, isGoesProduct: () => false });
    const item = sections.flatMap((s) => s.singles).find((i) => i.id === 'warning_replay');
    assert.equal(item?.category, 'hazards');
    let toggled = 0;
    const binding = toggleBinding(item, {
        layerState: { showWarningReplay: true, toggleWarningReplay: () => { toggled += 1; } },
        activeLayers: {}, onLayerToggle: () => {}, onOpacityChange: () => {},
    });
    assert.equal(binding.on, true);
    binding.toggle();
    assert.equal(toggled, 1);
});
