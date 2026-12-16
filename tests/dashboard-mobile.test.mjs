import assert from 'node:assert/strict';
import test from 'node:test';

import { alertStatus } from '../src/components/Dashboard/utils/alertStatus.ts';
import { isLoadTimeout, settleWithin } from '../src/components/Dashboard/utils/settleWithin.ts';
import { pageState } from '../src/components/Dashboard/home/pageState.ts';
import { nwsParagraphs } from '../src/components/Dashboard/utils/nwsText.ts';
import { dayClock, durationLabel } from '../src/components/Dashboard/utils/timeLabels.ts';
import { precipChanceLabel, windLabel } from '../src/components/Dashboard/utils/hourlyDisplay.ts';
import { placeRows } from '../src/utils/geo/placeRows.ts';

const source = (data, extra = {}) => ({ data, updatedAt: '2026-11-15T16:00:00Z', error: null, loading: false, stale: false, ...extra });

test('alertStatus: ok only after a complete check', () => {
  assert.equal(alertStatus({ alerts: source([]) }), 'ok');
  assert.equal(alertStatus({ alerts: source([], { updatedAt: null, loading: true }) }), 'checking');
  assert.equal(alertStatus({ alerts: source([], { updatedAt: null }) }), 'unknown');
  assert.equal(alertStatus({ alerts: source([], { error: 'x' }) }), 'unknown');
});

test('settleWithin: a fetch that never resolves ends as a timeout, not a hang', async () => {
  const neverFetch = () => new Promise(() => {});
  const outer = new AbortController();
  await assert.rejects(settleWithin(neverFetch, 20, outer.signal), error => isLoadTimeout(error));
});

test('settleWithin: the work sees an aborted signal at the deadline, and results pass through', async () => {
  let seen = null;
  const work = signal => new Promise((_, reject) => signal.addEventListener('abort', () => { seen = signal.reason; reject(signal.reason); }));
  await assert.rejects(settleWithin(work, 10, new AbortController().signal));
  assert.ok(isLoadTimeout(seen));
  assert.equal(await settleWithin(async () => 7, 1000, new AbortController().signal), 7);
});

test('settleWithin: the caller aborting is not a timeout', async () => {
  const outer = new AbortController();
  const work = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  const run = settleWithin(work, 1000, outer.signal);
  outer.abort();
  await assert.rejects(run, error => !isLoadTimeout(error) && error.name === 'AbortError');
});

test('pageState: every page ends in data, a skeleton, an error or the empty state', () => {
  const at = { lat: 1, lon: 2, name: '', source: 'manual' };
  assert.equal(pageState(null, source(null), null), 'empty');
  assert.equal(pageState(at, source(null, { loading: true }), null), 'loading');
  assert.equal(pageState(at, source(null), 'error'), 'error');
  assert.equal(pageState(at, source(null), 'unsupported'), 'unsupported');
  assert.equal(pageState(at, source({}, { error: 'refresh failed' }), 'error'), 'ready');
});

const place = (name, state, county, extra = {}) => ({
  display_name: `${name}, ${county}, ${state}, United States`, lat: '1', lon: '2', type: 'city',
  address: { city: name, county, state, 'ISO3166-2-lvl4': `US-${state === 'Oklahoma' ? 'OK' : state === 'Missouri' ? 'MO' : 'IL'}` }, ...extra,
});

test('placeRows: "City, ST", identical rows removed, county only to tell rows apart', () => {
  const rows = placeRows([
    place('Tulsa', 'Oklahoma', 'Tulsa County'),
    place('Tulsa', 'Oklahoma', 'Tulsa County', { lat: '1.1' }),
    place('Springfield', 'Missouri', 'Greene County'),
    place('Springfield', 'Missouri', 'Other County'),
    place('Springfield', 'Illinois', 'Sangamon County'),
  ]);
  assert.deepEqual(rows.map(row => [row.label, row.detail]), [
    ['Tulsa, OK', null],
    ['Springfield, MO', 'Greene County'],
    ['Springfield, MO', 'Other County'],
    ['Springfield, IL', null],
  ]);
  assert.equal(placeRows([{ display_name: 'San Juan, Puerto Rico', lat: '1', lon: '2', type: 'city', address: { city: 'San Juan', state: 'Puerto Rico' } }])[0].label, 'San Juan, Puerto Rico');
});

test('nwsParagraphs: joins wrapped lines and turns bullets into labels', () => {
  assert.deepEqual(nwsParagraphs('* WHAT...South winds 25\nto 35 mph.\n\n* WHERE...Coastal areas.'), ['What: South winds 25 to 35 mph.', 'Where: Coastal areas.']);
  assert.deepEqual(nwsParagraphs(''), []);
});

test('one time and duration format', () => {
  assert.equal(durationLabel((10 * 60 + 46) * 60_000), '10 h 46 min');
  assert.equal(durationLabel(46 * 60_000), '46 min');
  assert.equal(durationLabel(2 * 3_600_000), '2 h');
  assert.equal(dayClock('2026-11-15T07:00:00Z', 'America/Chicago'), 'Sun 1:00 AM');
});

test('copy: snow below freezing, Calm for still air', () => {
  assert.equal(precipChanceLabel(16), 'Chance of snow');
  assert.equal(precipChanceLabel(40), 'Chance of rain');
  assert.equal(windLabel('N 0 mph'), 'Calm');
  assert.equal(windLabel('S 10 mph'), 'S 10 mph');
  assert.equal(windLabel(''), null);
});
