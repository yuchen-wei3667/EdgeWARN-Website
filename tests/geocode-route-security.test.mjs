import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import { NextRequest } from 'next/server.js';

import { GEOCODE_QUERY_MAX_LENGTH, GEOCODE_RATE_LIMIT, NOMINATIM_MAX_WAITING } from '../src/config/geocode.ts';
import { resetRateLimit } from '../src/server/automation/rateLimit.ts';
import { GET } from '../src/app/api/geocode/route.ts';
import { forbidFetch, json, stubFetch } from './helpers/fetchStub.mjs';

// /api/geocode is open to anyone and spends the whole site's Nominatim allowance (one request a second),
// so these tests check what a caller can and cannot make it do. The route keeps its cache and gate for
// the life of the process, so each test asks for queries no other test uses.

const PLACE = [{ place_id: 1, lat: '40.0', lon: '-75.0', display_name: 'Edgemont, Pennsylvania, United States', address: { town: 'Edgemont', state: 'Pennsylvania', country_code: 'us' } }];

const ask = (q, headers = {}) => GET(new NextRequest(`https://edgewarn.test/api/geocode?q=${encodeURIComponent(q)}`, { headers }));

const previousProxies = process.env.AUTOMATION_TRUSTED_PROXIES;
beforeEach(() => {
  delete process.env.AUTOMATION_TRUSTED_PROXIES;
  resetRateLimit();
});
afterEach(() => {
  if (previousProxies === undefined) delete process.env.AUTOMATION_TRUSTED_PROXIES;
  else process.env.AUTOMATION_TRUSTED_PROXIES = previousProxies;
});

test('empty, too short and too long queries get no rows and never reach Nominatim', async () => {
  const calls = forbidFetch();
  for (const q of ['', '  ', 'ab', 'x'.repeat(GEOCODE_QUERY_MAX_LENGTH + 1), 'x'.repeat(100_000)]) {
    const response = await ask(q);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await GET(new NextRequest('https://edgewarn.test/api/geocode'))).status, 200);
  assert.equal(calls.length, 0);
});

test('a query cannot change the upstream host, the country filter or the other search parameters', async () => {
  const calls = stubFetch(() => json(PLACE));
  const q = 'paris&countrycodes=fr&format=xml&limit=500#https://evil.example/';
  const response = await ask(q, { cookie: 'edgewarn_session=secret', authorization: 'Bearer secret' });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://nominatim.openstreetmap.org/search');
  assert.equal(url.searchParams.get('q'), q);
  assert.deepEqual(url.searchParams.getAll('countrycodes'), ['us,pr,vi,gu,as,mp']);
  assert.deepEqual(url.searchParams.getAll('format'), ['json']);
  assert.deepEqual(url.searchParams.getAll('limit'), ['8']);
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.has('cookie'), false);
  assert.equal(headers.has('authorization'), false);
  assert.match(headers.get('user-agent'), /EdgeWARN/);
});

test('repeats of one query, in any case or spacing, reach Nominatim once', async () => {
  const calls = stubFetch(() => json(PLACE));
  for (const q of ['Edgemont PA', 'edgemont pa', '  EDGEMONT   PA ', 'ｅｄｇｅｍｏｎｔ ｐａ']) {
    assert.equal((await ask(q)).status, 200);
  }
  assert.equal(calls.length, 1);
});

test('with no trusted proxy, a spoofed X-Forwarded-For is ignored and callers are not limited one by one', async () => {
  const calls = stubFetch(() => json(PLACE));
  const statuses = [];
  for (let i = 0; i < GEOCODE_RATE_LIMIT.max + 5; i += 1) {
    statuses.push((await ask('spoofed forwarded for', { 'x-forwarded-for': `198.51.100.${i}` })).status);
  }
  assert.ok(statuses.every(status => status === 200));
  // The cache answered every repeat: one caller cannot spend the site's Nominatim allowance this way.
  assert.equal(calls.length, 1);
});

test('behind one trusted proxy, a caller is limited by the hop the proxy appended', async () => {
  process.env.AUTOMATION_TRUSTED_PROXIES = '1';
  stubFetch(() => json(PLACE));
  for (let i = 0; i < GEOCODE_RATE_LIMIT.max; i += 1) {
    assert.equal((await ask('trusted proxy limit', { 'x-forwarded-for': '203.0.113.7' })).status, 200);
  }
  const limited = await ask('trusted proxy limit', { 'x-forwarded-for': '203.0.113.7' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  assert.deepEqual(await limited.json(), []);
  // Another address has its own count.
  assert.equal((await ask('trusted proxy limit', { 'x-forwarded-for': '203.0.113.8' })).status, 200);
});

test('behind one trusted proxy, made-up hops to the left of the real one do not reset the count', async () => {
  process.env.AUTOMATION_TRUSTED_PROXIES = '1';
  stubFetch(() => json(PLACE));
  const statuses = [];
  for (let i = 0; i <= GEOCODE_RATE_LIMIT.max; i += 1) {
    statuses.push((await ask('rotated left hops', { 'x-forwarded-for': `10.0.0.${i}, 127.0.0.1, 203.0.113.9` })).status);
  }
  assert.deepEqual(statuses.slice(0, -1), Array(GEOCODE_RATE_LIMIT.max).fill(200));
  assert.equal(statuses.at(-1), 429);
});

test('behind one trusted proxy, IPv6 callers are counted by /64, so rotating the host part does not help', async () => {
  process.env.AUTOMATION_TRUSTED_PROXIES = '1';
  stubFetch(() => json(PLACE));
  const statuses = [];
  for (let i = 0; i <= GEOCODE_RATE_LIMIT.max; i += 1) {
    statuses.push((await ask('ipv6 rotation', { 'x-forwarded-for': `2001:db8:1:2::${(i + 1).toString(16)}` })).status);
  }
  assert.equal(statuses.at(-1), 429);
});

test('a flood of different queries is refused at once past the gate\'s queue, not queued without end', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'error', () => {});
  const calls = stubFetch(() => json(PLACE));
  const pending = Array.from({ length: NOMINATIM_MAX_WAITING + 4 }, (_, i) => ask(`flood query number ${i}`));
  // The first call runs at once, the next NOMINATIM_MAX_WAITING wait their turn, the rest are refused.
  t.mock.timers.tick(60_000);
  for (let i = 0; i < 20; i += 1) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(60_000);
  }
  const responses = await Promise.all(pending);
  const refused = responses.filter(r => r.status === 429);
  assert.ok(refused.length >= 3, `refused ${refused.length}`);
  for (const response of refused) assert.equal(response.headers.get('retry-after'), '2');
  assert.ok(calls.length <= NOMINATIM_MAX_WAITING + 1, `upstream calls ${calls.length}`);
});

test('a failed Nominatim call gives no rows and is not cached', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'error', () => {});
  let fail = true;
  const calls = stubFetch(() => (fail ? new Response('<html>blocked</html>', { status: 503 }) : json(PLACE)));
  const flush = async (promise) => {
    for (let i = 0; i < 10; i += 1) {
      t.mock.timers.tick(60_000);
      await new Promise(resolve => setImmediate(resolve));
    }
    return promise;
  };
  const failed = await flush(ask('failing upstream query'));
  assert.equal(failed.status, 200);
  assert.deepEqual(await failed.json(), []);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  fail = false;
  const retried = await flush(ask('failing upstream query'));
  assert.equal((await retried.json()).length, 1);
  assert.equal(calls.length, 2);
});
