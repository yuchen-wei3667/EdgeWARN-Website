import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { NextRequest } from 'next/server.js';

import { serveAuth } from '../src/server/automation/auth.ts';
import { issueToken } from '../src/server/automation/authToken.ts';
import { createDailyServer, DailyUnavailableError } from '../src/server/automation/dailyServer.ts';
import { resetRateLimit } from '../src/server/automation/rateLimit.ts';

const KEY = 'test-automation-key-0123456789-abcdefghijklmnop';
// One proxy in front, so the tests' `x-forwarded-for` is the client address.
process.env.AUTOMATION_TRUSTED_PROXIES = '1';
const NOW = Date.parse('2026-11-11T11:30:00Z');

process.env.AUTOMATION_AUTH_KEY = KEY;
beforeEach(resetRateLimit);

/** The daily server with its model and renderer stubbed and a clock the test moves. */
function server({ loadModel } = {}) {
  const clock = { now: NOW };
  const calls = { load: 0, render: 0 };
  const serve = createDailyServer({
    now: () => clock.now,
    loadModel: loadModel ?? (async () => { calls.load++; return {}; }),
    render: async () => { calls.render++; return Buffer.from('jpeg'); },
  });
  const get = (query, { token, format = 'feed', ip = '1.1.1.1' } = {}) => {
    const url = new URL(`/automation/daily${format === 'story' ? '/story' : ''}?${query}`, 'https://edgewarn.test');
    if (token) url.searchParams.set('auth_token', token);
    return serve(new NextRequest(url, { headers: { 'x-forwarded-for': ip } }), format);
  };
  return { get, clock, calls };
}

test('no token: 401, and nothing is loaded or drawn', async () => {
  const { get, calls } = server();
  const response = await get('slide=cover');
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(calls, { load: 0, render: 0 });
});

test('a bad slide is 400 before the token is looked at, and does not count against it', async () => {
  const { get } = server();
  assert.equal((await get('slide=nope')).status, 400, 'no token');
  const { token } = issueToken(KEY, NOW);
  for (let i = 0; i < 10; i++) assert.equal((await get('slide=nope', { token })).status, 400);
  assert.equal((await get('slide=hourly', { token, format: 'story' })).status, 400, 'the story rule');
  for (let i = 0; i < 10; i++) assert.equal((await get('slide=cover', { token })).status, 200, `use ${i + 1}`);
});

test('one token: the cover, the cover again, the hourly slide and the story; all 401 after 180 s', async () => {
  const { get, clock, calls } = server();
  const { token } = issueToken(KEY, NOW);
  const asks = [['slide=cover', 'feed'], ['slide=cover', 'feed'], ['slide=hourly', 'feed'], ['', 'story']];
  for (const [query, format] of asks) {
    const response = await get(query, { token, format });
    assert.equal(response.status, 200, `${format} ${query}`);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
  }
  assert.deepEqual(calls, { load: 1, render: 3 }, 'one model; the repeated cover came from the cache');

  clock.now = NOW + 180_000;
  for (const [query, format] of asks) assert.equal((await get(query, { token, format })).status, 401, `${format} ${query} after 180 s`);
});

test('a failing model load is 502, and the same token works for the next request', async () => {
  let fail = true;
  const { get } = server({
    loadModel: async () => {
      if (fail) { fail = false; throw new DailyUnavailableError('down'); }
      return {};
    },
  });
  const { token } = issueToken(KEY, NOW);
  assert.equal((await get('slide=cover', { token })).status, 502);
  assert.equal((await get('slide=cover', { token })).status, 200);
});

test('the eleventh request in a minute on one token is 429', async () => {
  const { get } = server();
  const { token } = issueToken(KEY, NOW);
  for (let i = 0; i < 10; i++) assert.equal((await get('slide=week', { token, ip: `2.2.2.${i}` })).status, 200);
  const limited = await get('slide=week', { token, ip: '2.2.2.10' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

/*
 * Lockout regressions: before DAILY_RATE_LIMIT had a scope its count was keyed by the raw address, so
 * a tokenless request forging `X-Forwarded-For` could fill the token-issue count (`auth:`) or a token's
 * count (`token:<token>`).
 */
test('tokenless daily requests with forged addresses neither block the key holder nor use up a token', async () => {
  const { get } = server();
  const { token } = issueToken(KEY, NOW);
  for (const ip of ['auth:', 'auth:key', `token:${token}`]) {
    // None of these is an IP address, so they share the `unknown` count and run into its limit.
    for (let i = 0; i < 10; i++) assert.ok([401, 429].includes((await get('slide=cover', { ip })).status));
  }
  const issued = serveAuth(new Request('https://edgewarn.test/automation/auth', {
    method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'x-forwarded-for': '3.3.3.3' },
  }), { now: NOW });
  assert.equal(issued.status, 200);
  for (let i = 0; i < 10; i++) assert.equal((await get('slide=cover', { token, ip: '3.3.3.3' })).status, 200, `use ${i + 1}`);
});
