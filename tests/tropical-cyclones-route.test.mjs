import assert from 'node:assert/strict';
import test from 'node:test';

import { GET as cyclones } from '../src/app/api/tropical-cyclones/route.ts';
import { json, stubFetch } from './helpers/fetchStub.mjs';

// The tropical cyclone feed, which no other test loads (fixed NOAA host, no caller input).

const empty = { type: 'FeatureCollection', features: [] };

test('tropical cyclones: only NOAA\'s tropical map service is asked, and the answer is shared for five minutes', async () => {
  const calls = stubFetch(() => json(empty));
  const response = await cyclones();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, s-maxage=300');
  assert.deepEqual(await response.json(), empty);
  assert.equal(calls.length, 3, 'cone, track and point layers');
  for (const { url } of calls) {
    assert.match(url, /^https:\/\/mapservices\.weather\.noaa\.gov\/tropical\/rest\/services\/tropical\/NHC_tropical_weather_summary\/MapServer\/[567]\/query\?/);
  }
});

test('tropical cyclones: an upstream failure is a 502 that is not cached and does not echo NOAA\'s answer', async t => {
  t.mock.method(console, 'error', () => {});
  stubFetch(() => json({ error: { message: 'internal detail token=abc' } }));
  const response = await cyclones();
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const text = await response.text();
  assert.doesNotMatch(text, /internal detail|token/);
});
