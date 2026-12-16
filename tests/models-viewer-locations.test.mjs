import assert from 'node:assert/strict';
import test from 'node:test';
import { coordinateText, LOCATION_LIMIT, makeLocation, parseLocations, serializeLocations } from '../src/components/ModelViewer/locations/viewerLocations.ts';
import { viewerRailBadge, viewerRailDetail, viewerRailEntries } from '../src/components/ModelViewer/viewerRail.ts';

const draft = (name, lat, lng) => ({ name, lat, lng });

test('a location takes a name and a point, rounded to 4 decimals', () => {
    const made = makeLocation(draft('  Edgemont High School ', '41.01234567', '-73.8'), [], 'a');
    assert.deepEqual(made, { ok: true, location: { id: 'a', name: 'Edgemont High School', lat: 41.0123, lng: -73.8 } });
});

test('an empty name falls back to the coordinates', () => {
    const made = makeLocation(draft('', '40.7128', '-74.006'), [], 'a');
    assert.equal(made.ok && made.location.name, '40.71°N, 74.01°W');
});

test('bad coordinates say what is wrong', () => {
    assert.match(makeLocation(draft('x', '', '1'), [], 'a').message, /Enter a latitude/);
    assert.match(makeLocation(draft('x', 'abc', '1'), [], 'a').message, /Latitude must be a number/);
    assert.match(makeLocation(draft('x', '91', '1'), [], 'a').message, /between -90 and 90/);
    assert.match(makeLocation(draft('x', '1', '181'), [], 'a').message, /between -180 and 180/);
});

test('a point already saved is refused, and so is a full list', () => {
    const first = makeLocation(draft('Home', '1', '2'), [], 'a').location;
    assert.match(makeLocation(draft('Again', '1', '2'), [first], 'b').message, /Already saved as Home/);
    const full = Array.from({ length: LOCATION_LIMIT }, (_, i) => ({ id: String(i), name: 'n', lat: i, lng: 0 }));
    assert.match(makeLocation(draft('x', '60', '60'), full, 'z').message, /Up to 24/);
});

test('stored locations round-trip, and malformed entries are dropped', () => {
    const list = [{ id: 'a', name: 'Home', lat: 1, lng: 2 }];
    assert.deepEqual(parseLocations(serializeLocations(list)), list);
    assert.deepEqual(parseLocations('not json'), []);
    assert.deepEqual(parseLocations('{"a":1}'), []);
    const mixed = JSON.stringify([...list, { id: 'a', name: 'dup', lat: 1, lng: 2 }, { id: 'b', name: 'far', lat: 95, lng: 0 }, { id: 'c', name: 5, lat: 0, lng: 0 }, null]);
    assert.deepEqual(parseLocations(mixed), list);
});

test('coordinates read with hemispheres', () => {
    assert.equal(coordinateText({ lat: -33.87, lng: 151.21 }), '33.87°S, 151.21°E');
});

test('the rail has a Locations button with a count badge once any are saved', () => {
    assert.ok(viewerRailEntries().top.some(entry => entry.item === 'locations'));
    const state = { runPublishing: false, hostUnreachable: false, membersPartial: false };
    assert.equal(viewerRailBadge('locations', state), null);
    assert.equal(viewerRailBadge('locations', { ...state, locationCount: 3 }).display, '3');
    assert.equal(viewerRailDetail('locations', { ...state, locationCount: 3 }), '3 saved');
});
