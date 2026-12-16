import test from 'node:test';
import assert from 'node:assert/strict';

import { freshGauges, gaugeHistoryUrl, latestContinuousUrl, parseGaugeHistory, parseLatestContinuous } from '../src/utils/api/usgs-nwis.ts';

const feature = (properties, coordinates) => ({
    type: 'Feature',
    properties,
    geometry: { type: 'Point', coordinates },
});

const gauge = (site, value, time = '2026-11-16T00:45:00+00:00') => feature({
    monitoring_location_id: `USGS-${site}`,
    parameter_code: '00060',
    value,
    time,
}, [-105.864, 40.496]);

test('reads one gauge per site with its newest reading', () => {
    const gauges = parseLatestContinuous({
        features: [
            gauge('09058000', '1.2', '2026-11-16T00:15:00+00:00'),
            gauge('09058000', '0.4', '2026-11-16T00:45:00+00:00'),
        ],
    });
    assert.equal(gauges.length, 1);
    assert.deepEqual(gauges[0], {
        site: '09058000',
        lat: 40.496,
        lon: -105.864,
        dischargeCfs: 0.4,
        observedAt: '2026-11-16T00:45:00.000Z',
    });
});

test('skips features without coordinates, a site id or a discharge', () => {
    const gauges = parseLatestContinuous({
        features: [
            feature({ monitoring_location_id: 'USGS-1', value: '5' }, undefined),
            feature({ monitoring_location_id: 'USGS-2', value: '5' }, [-105, undefined]),
            feature({ value: '5', time: '2026-11-16T00:45:00+00:00' }, [-105, 40]),
            feature({ monitoring_location_id: 'USGS-3', value: null }, [-105, 40]),
            feature({ monitoring_location_id: 'USGS-4', value: '' }, [-105, 40]),
            feature({ monitoring_location_id: 'USGS-5', value: '-999999' }, [-105, 40]),
        ],
    });
    assert.deepEqual(gauges, []);
});

test('a payload that is not a feature collection yields no gauges', () => {
    assert.deepEqual(parseLatestContinuous(null), []);
    assert.deepEqual(parseLatestContinuous({ error: 'nope' }), []);
    assert.deepEqual(parseLatestContinuous({ features: 'nope' }), []);
});

test('an unusable time becomes null instead of an invalid date', () => {
    const gauges = parseLatestContinuous({
        features: [feature({ monitoring_location_id: 'USGS-9', value: '12', time: 'not a time' }, [-105, 40])],
    });
    assert.equal(gauges[0].observedAt, null);
});

test('the request asks for discharge in the viewport at the largest page the endpoint allows', () => {
    const url = new URL(latestContinuousUrl({ west: -125, south: 24, east: -66, north: 50 }));
    assert.equal(url.origin + url.pathname, 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items');
    assert.equal(url.searchParams.get('bbox'), '-125.0000,24.0000,-66.0000,50.0000');
    assert.equal(url.searchParams.get('parameter_code'), '00060');
    assert.equal(url.searchParams.get('time'), 'P1D');
    assert.equal(url.searchParams.get('limit'), '20000');
    assert.equal(url.searchParams.get('f'), 'json');
});

test('gauges whose newest reading is over 24 hours old, or has no time, are dropped', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    const site = (id, observedAt) => ({ site: id, lat: 40, lon: -105, dischargeCfs: 10, observedAt });
    const kept = freshGauges([
        site('fresh', '2026-12-04T11:45:00.000Z'),
        site('edge', '2026-12-03T12:00:00.000Z'),
        site('stale', '2026-12-03T11:59:00.000Z'),
        site('old', '2026-10-01T00:00:00.000Z'),
        site('unknown', null),
    ], now);
    assert.deepEqual(kept.map((gauge) => gauge.site), ['fresh', 'edge']);
});

test('a gauge history request asks for one site\'s week of discharge without geometry', () => {
    const url = new URL(gaugeHistoryUrl('09058000'));
    assert.equal(url.origin + url.pathname, 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items');
    assert.equal(url.searchParams.get('monitoring_location_id'), 'USGS-09058000');
    assert.equal(url.searchParams.get('parameter_code'), '00060');
    assert.equal(url.searchParams.get('time'), 'P7D');
    assert.equal(url.searchParams.get('skipGeometry'), 'true');
});

test('history readings come back oldest first with bad values dropped and repeats merged', () => {
    const reading = (time, value) => ({ type: 'Feature', properties: { time, value }, geometry: null });
    const readings = parseGaugeHistory({
        features: [
            reading('2026-12-04T13:15:00+00:00', '227'),
            reading('2026-11-27T13:45:00+00:00', '231'),
            reading('2026-11-27T13:45:00+00:00', '232'),
            reading('2026-11-28T00:00:00+00:00', null),
            reading('2026-11-28T00:15:00+00:00', '-999999'),
            reading('not a time', '5'),
        ],
    });
    assert.deepEqual(readings, [
        { t: Date.parse('2026-11-27T13:45:00Z'), cfs: 232 },
        { t: Date.parse('2026-12-04T13:15:00Z'), cfs: 227 },
    ]);
    assert.deepEqual(parseGaugeHistory({ error: 'nope' }), []);
});
