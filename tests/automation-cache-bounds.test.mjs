import assert from 'node:assert/strict';
import test from 'node:test';

import { roundAutomationPoint, HOME_POINT } from '../src/config/automation.ts';
import { TtlCache } from '../src/server/automation/ttlCache.ts';

test('the cache holds at most maxEntries, dropping the oldest', () => {
  const cache = new TtlCache(60_000, 3);
  for (const key of ['a', 'b', 'c', 'd']) cache.set(key, key, 0);
  assert.equal(cache.size, 3);
  assert.equal(cache.get('a', 0), null, 'the oldest went first');
  assert.equal(cache.get('d', 0), 'd');
});

test('setting a key again refreshes it, so it is not the next to go', () => {
  const cache = new TtlCache(60_000, 2);
  cache.set('a', 1, 0);
  cache.set('b', 2, 0);
  cache.set('a', 3, 0);
  cache.set('c', 4, 0);
  assert.equal(cache.get('a', 0), 3);
  assert.equal(cache.get('b', 0), null);
  assert.equal(cache.size, 2);
});

test('expired entries still go before live ones', () => {
  const cache = new TtlCache(1000, 2);
  cache.set('old', 1, 0);
  cache.set('live', 2, 1500);
  cache.set('new', 3, 1600);
  assert.equal(cache.get('live', 1600), 2);
  assert.equal(cache.get('new', 1600), 3);
});

test('the daily card rounds a location to two places, so digits cannot multiply cache keys', () => {
  assert.deepEqual(roundAutomationPoint({ lat: 41.00049, lon: -73.80001 }), { lat: 41, lon: -73.8 });
  assert.deepEqual(roundAutomationPoint({ lat: 41.006, lon: -73.799 }), { lat: 41.01, lon: -73.8 });
  assert.deepEqual(roundAutomationPoint({ lat: -0.001, lon: 0.001 }), { lat: 0, lon: 0 });
  assert.ok(Object.is(roundAutomationPoint({ lat: -0.001, lon: 0 }).lat, 0), 'no negative zero in the key');
  assert.deepEqual(roundAutomationPoint(HOME_POINT), { lat: HOME_POINT.lat, lon: HOME_POINT.lon }, 'the home point is unchanged');
});
