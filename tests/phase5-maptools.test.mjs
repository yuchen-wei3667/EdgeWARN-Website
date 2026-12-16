import test from 'node:test';
import assert from 'node:assert/strict';
import { circlePolygonCoords } from '../src/components/Map/maplibre/mapTools.ts';
import { destination, haversineMeters } from '../src/utils/helpers/geo.ts';

test('haversine distance is zero for identical points', () => {
    assert.equal(haversineMeters({ lat: 35, lng: -97 }, { lat: 35, lng: -97 }), 0);
});

test('haversine distance matches one degree of latitude', () => {
    const meters = haversineMeters({ lat: 35, lng: -97 }, { lat: 36, lng: -97 });
    assert.ok(Math.abs(meters - 111320) < 1500, `got ${meters}`);
});

test('destination point travels north for bearing 0', () => {
    const dest = destination({ lat: 35, lng: -97 }, 111320, 0);
    assert.ok(Math.abs(dest.lat - 36) < 0.02, `got ${dest.lat}`);
    assert.ok(Math.abs(dest.lng - -97) < 0.02, `got ${dest.lng}`);
});

test('destination point travels east for bearing 90', () => {
    const dest = destination({ lat: 35, lng: -97 }, 100000, 90);
    assert.ok(dest.lng > -97, `got ${dest.lng}`);
    assert.ok(Math.abs(dest.lat - 35) < 0.1, `got ${dest.lat}`);
});

test('circle polygon is a closed 64-point ring', () => {
    const ring = circlePolygonCoords({ lat: 35, lng: -97 }, 10000);
    assert.equal(ring.length, 65);
    assert.deepEqual(ring[0], ring[ring.length - 1]);
    const [lng, lat] = ring[0];
    const dist = haversineMeters({ lat: 35, lng: -97 }, { lat, lng });
    assert.ok(Math.abs(dist - 10000) < 100, `got ${dist}`);
});
