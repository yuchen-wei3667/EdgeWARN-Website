import assert from 'node:assert/strict';
import test from 'node:test';

import { GEOCODE_QUERY_MAX_LENGTH } from '../src/config/geocode.ts';
import { createGeocoder, createUpstreamGate, normalizeGeocodeQuery } from '../src/server/geocode/geocode.ts';

test('queries differing only in case, spacing or Unicode form are one query', () => {
  assert.equal(normalizeGeocodeQuery('  Edgemont   NY '), 'edgemont ny');
  assert.equal(normalizeGeocodeQuery('EDGEMONT\tny'), 'edgemont ny');
  assert.equal(normalizeGeocodeQuery('ｅｄｇｅｍｏｎｔ'), 'edgemont', 'full-width letters fold to ASCII');
});

test('too short, too long or missing queries never reach Nominatim', () => {
  assert.equal(normalizeGeocodeQuery(null), null);
  assert.equal(normalizeGeocodeQuery('  ab  '), null);
  assert.equal(normalizeGeocodeQuery('a'.repeat(GEOCODE_QUERY_MAX_LENGTH + 1)), null);
  assert.equal(normalizeGeocodeQuery('a'.repeat(GEOCODE_QUERY_MAX_LENGTH)), 'a'.repeat(GEOCODE_QUERY_MAX_LENGTH));
});

/** A gate on a clock the test moves; `sleep` resolves at once and records how long it was asked to wait. */
function fakeGate(intervalMs, maxWaiting) {
  const clock = { now: 0, waits: [] };
  const run = createUpstreamGate(intervalMs, maxWaiting, {
    now: () => clock.now,
    sleep: async (ms) => { clock.waits.push(ms); },
  });
  return { run, clock };
}

test('the gate spaces upstream calls by the interval, for every caller together', async () => {
  const { run, clock } = fakeGate(1000, 5);
  const order = [];
  await Promise.all([1, 2, 3].map(n => run(async () => { order.push(n); })));
  assert.deepEqual(order, [1, 2, 3]);
  assert.deepEqual(clock.waits, [1000, 2000], 'the first runs now, the next two wait one and two intervals');
});

test('the gate refuses calls past its queue instead of piling them up', () => {
  const { run } = fakeGate(1000, 2);
  const results = [1, 2, 3, 4].map(() => run(async () => 'ok'));
  assert.notEqual(results[0], null, 'runs at once');
  assert.notEqual(results[1], null, 'first in the queue');
  assert.notEqual(results[2], null, 'second in the queue');
  assert.equal(results[3], null, 'the queue is full');
});

test('the gate runs at once again after a quiet interval', () => {
  const { run, clock } = fakeGate(1000, 0);
  assert.notEqual(run(async () => 1), null);
  assert.equal(run(async () => 2), null, 'no queue: a call inside the interval is refused');
  clock.now = 1000;
  assert.notEqual(run(async () => 3), null);
  assert.deepEqual(clock.waits, []);
});

test('the geocoder calls upstream once per query and shares a call made at once', async () => {
  let calls = 0;
  const search = createGeocoder({
    fetchRows: async (query) => { calls += 1; return [query]; },
    gate: (work) => work(),
    ttlMs: 60_000,
    maxEntries: 10,
    now: () => 0,
  });
  const [a, b] = await Promise.all([search('edgemont ny'), search('edgemont ny')]);
  assert.deepEqual(a, ['edgemont ny']);
  assert.deepEqual(b, ['edgemont ny']);
  await search('edgemont ny');
  assert.equal(calls, 1);
  await search('scarsdale ny');
  assert.equal(calls, 2);
});

test('the geocoder drops a failed call and answers null when the gate is full', async () => {
  let fail = true;
  let open = true;
  const search = createGeocoder({
    fetchRows: async () => { if (fail) throw new Error('503'); return ['row']; },
    gate: (work) => (open ? work() : null),
    ttlMs: 60_000,
    maxEntries: 10,
    now: () => 0,
  });
  await assert.rejects(search('edgemont ny'));
  fail = false;
  assert.deepEqual(await search('edgemont ny'), ['row'], 'the failure was not cached');
  open = false;
  assert.deepEqual(await search('edgemont ny'), ['row'], 'a cached query needs no gate');
  assert.equal(search('scarsdale ny'), null);
});
