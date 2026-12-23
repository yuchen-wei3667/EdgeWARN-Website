import test from 'node:test';
import assert from 'node:assert/strict';

import { nearbyRivers, notableRivers, RIVER_RADIUS_MILES, riverArea, riverDistance, riversValue } from '../src/components/Dashboard/utils/nearbyRivers.ts';
import { riverMapHref } from '../src/components/Dashboard/utils/homeLinks.ts';
import { greatCircleMeters } from '../src/utils/helpers/geo.ts';

const home = { lat: 40.475, lon: -74.5758 };
const gauge = (lid, north, observed, peak = null) => ({
    lid, river: `${lid} River`, place: '', state: 'NJ', units: 'ft', lat: home.lat + north, lon: home.lon,
    observed: observed && { value: 1, category: observed, t: 0 }, peak: peak && { value: 9, category: peak, t: 1 },
});
const state = (data, extra = {}) => ({ data, updatedAt: '2026-12-23T01:00:00Z', error: null, loading: false, stale: false, ...extra });

test('the worst river leads, now or forecast, then the nearest; far ones are left out', () => {
    const rivers = nearbyRivers(home, [gauge('CALM', 0.01, 'none'), gauge('MINOR', 0.02, 'minor'), gauge('AHEAD', 0.2, 'none', 'moderate'), gauge('FAR', 1, 'major'), gauge('NEAR', 0.005, 'minor')]);
    assert.deepEqual(rivers.map((river) => river.gauge.lid), ['AHEAD', 'NEAR', 'MINOR', 'CALM']);
    assert.deepEqual(notableRivers(rivers).map((river) => river.gauge.lid), ['AHEAD', 'NEAR', 'MINOR']);
    assert.equal(rivers[0].direction, 'N');
});

test('the search box holds the whole radius', () => {
    const { west, east, north, south } = riverArea(home);
    const miles = (lat, lon) => greatCircleMeters(home.lat, home.lon, lat, lon) / 1609.344;
    for (const distance of [miles(north, home.lon), miles(south, home.lon), miles(home.lat, west), miles(home.lat, east)]) {
        assert.ok(Math.abs(distance - RIVER_RADIUS_MILES) < 0.1, String(distance));
    }
});

test('the Details row never calls an unchecked river calm', () => {
    assert.equal(riversValue(state([], { updatedAt: null })), 'Checking');
    assert.equal(riversValue(state([], { updatedAt: null, error: 'x' })), 'Unavailable');
    assert.equal(riversValue(state([])), null, 'no gauge near, no row');
    assert.equal(riversValue(state(nearbyRivers(home, [gauge('A', 0.01, 'none')]))), 'No flooding nearby');
    assert.equal(riversValue(state(nearbyRivers(home, [gauge('A', 0.01, 'none', 'minor')]))), 'Minor flooding forecast');
});

test('distances and the map link', () => {
    assert.equal(riverDistance({ distanceMiles: 0.4, direction: 'N' }), 'Under 1 mi away');
    assert.equal(riverDistance({ distanceMiles: 16.7, direction: 'E' }), '17 mi E');
    assert.equal(riverMapHref(home), '/interactive-map?lat=40.4750&lon=-74.5758&zoom=9&layers=rivers');
});
