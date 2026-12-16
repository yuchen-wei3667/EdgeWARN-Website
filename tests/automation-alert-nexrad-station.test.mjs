import test from 'node:test';
import assert from 'node:assert/strict';
import { pointArea, rankNexradStations } from '../src/server/automation/alerts/nexradStation.ts';
import { NEXRAD_POINT_AREA_M } from '../src/config/nexrad.ts';

/* Sites as fixtures, placed in metres from a point with the same local projection the ranking uses. */
const R = 6371008.8;
const RAD = Math.PI / 180;
const MILE = 1609.344;
const at = (lat, lon, northM, eastM) => {
  const siteLat = lat + northM / (R * RAD);
  return { lat: siteLat, lon: lon + eastM / (R * RAD * Math.cos(siteLat * RAD)) };
};
const site = (id, position) => ({ id, name: id, ...position, stationType: 'WSR-88D' });
const box = (west, south, east, north) => ({ type: 'MultiPolygon', coordinates: [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]] });
const ids = (choices) => choices.map((choice) => choice.site.id);

// About 22 km north to south and 17 km east to west.
const AREA = box(-100.1, 39.9, -99.9, 40.1);

test('a site inside the polygon is skipped and the next nearest wins', () => {
  const sites = [site('KIN', { lat: 40, lon: -100 }), site('KFAR', at(40.1, -100, 60_000, 0)), site('KNEAR', at(40.1, -100, 30_000, 0))];
  const ranked = rankNexradStations(AREA, sites);
  assert.deepEqual(ids(ranked), ['KNEAR', 'KFAR']);
  assert.ok(Math.abs(ranked[0].distanceM - 30_000) < 1);
});

test('a site 3 mi outside the edge is skipped, one at 4 mi is kept', () => {
  const sites = [site('KTHR', at(40.1, -100, 3 * MILE, 0)), site('KFOU', at(39.9, -100, -4 * MILE, 0))];
  assert.deepEqual(ids(rankNexradStations(AREA, sites)), ['KFOU']);
});

test('the site nearer the edge wins; a tie goes to the smaller farthest point, then the id', () => {
  // North of the box and east of it, both 20 km from the edge: the box is narrower east to west, so the
  // east site's farthest corner is closer.
  const north = site('KAAA', at(40.1, -100, 20_000, 0));
  const east = site('KBBB', at(40, -99.9, 0, 20_000));
  const near = site('KZZZ', at(40.1, -100, 15_000, 0));
  assert.deepEqual(ids(rankNexradStations(AREA, [north, east, near])), ['KZZZ', 'KBBB', 'KAAA']);
  // Mirror images: the same distance and the same farthest point, so the id decides.
  const west = site('KWWW', at(40, -100.1, 0, -20_000));
  const eastTwin = site('KEEE', at(40, -99.9, 0, 20_000));
  assert.deepEqual(ids(rankNexradStations(AREA, [west, eastTwin])), ['KEEE', 'KWWW']);
});

test('a long polygon drops a near site that cannot reach its far end', () => {
  const long = box(-103, 39.95, -99.5, 40.05); // about 300 km east to west
  const end = site('KEND', at(40, -103, 0, -10_000));
  const middle = site('KMID', at(39.95, -101.25, -30_000, 0));
  const ranked = rankNexradStations(long, [end, middle]);
  assert.deepEqual(ids(ranked), ['KMID']);
  assert.ok(ranked[0].farthestM < 230_000);
});

test('an alert with no geometry uses the disc round the point', () => {
  const point = { lat: 41, lon: -73.8 };
  const area = pointArea(point, NEXRAD_POINT_AREA_M);
  const sites = [site('KCLS', at(41, -73.8, 12_000, 0)), site('KOK', at(41, -73.8, 0, 20_000))];
  const ranked = rankNexradStations(area, sites);
  assert.deepEqual(ids(ranked), ['KOK'], 'a site 2 km from the disc is inside the 3.5 mi exclusion');
  assert.ok(Math.abs(ranked[0].distanceM - 10_000) < 50, `${ranked[0].distanceM}`);
});

test('nothing within range gives an empty list', () => {
  assert.deepEqual(rankNexradStations(AREA, [site('KAWAY', at(40.1, -100, 400_000, 0))]), []);
  assert.deepEqual(rankNexradStations(AREA, []), []);
});
