import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import { ALERT_RATE_LIMIT, DAILY_RATE_LIMIT } from '../src/config/automation.ts';
import { requireAutomationToken, serveAuth } from '../src/server/automation/auth.ts';
import { issueToken } from '../src/server/automation/authToken.ts';
import { resetRateLimit } from '../src/server/automation/rateLimit.ts';

const KEY = 'test-automation-key-0123456789-abcdefghijklmnop';
const NOW = Date.parse('2026-11-11T12:00:00Z');
const DEPS = { key: KEY, now: NOW, dev: false };

delete process.env.AUTOMATION_AUTH_KEY;
// One proxy in front, so the tests' `x-forwarded-for` is the client address.
process.env.AUTOMATION_TRUSTED_PROXIES = '1';
beforeEach(resetRateLimit);

/** POST /automation/auth with an optional `Authorization` header, from `ip`. */
function authRequest(authorization, ip = '1.1.1.1') {
  const headers = { 'x-forwarded-for': ip };
  if (authorization != null) headers.authorization = authorization;
  return new Request('https://edgewarn.test/automation/auth', { method: 'POST', headers });
}
/** An image request with an optional `auth_token`, from `ip`. */
function imageRequest(token, { ip = '1.1.1.1', path = '/automation/daily?slide=cover' } = {}) {
  const url = new URL(path, 'https://edgewarn.test');
  if (token != null) url.searchParams.set('auth_token', token);
  return new Request(url, { headers: { 'x-forwarded-for': ip } });
}
const issue = (ip, now = NOW) => serveAuth(authRequest(`Bearer ${KEY}`, ip), { key: KEY, now });

/* ── POST /automation/auth ─────────────────────────────────────────────── */

test('no header, Basic, a wrong key and a prefix of the right key: 401 with WWW-Authenticate and no token', async () => {
  const offers = {
    'no header': null,
    Basic: `Basic ${Buffer.from(`bot:${KEY}`).toString('base64')}`,
    'wrong key': 'Bearer not-the-automation-key-0123456789-abcdef',
    prefix: `Bearer ${KEY.slice(0, -1)}`,
  };
  const bodies = new Set();
  for (const [name, authorization] of Object.entries(offers)) {
    const response = serveAuth(authRequest(authorization), DEPS);
    assert.equal(response.status, 401, name);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer', name);
    const body = await response.json();
    assert.equal(body.token, undefined, name);
    bodies.add(JSON.stringify(body));
  }
  assert.equal(bodies.size, 1, 'one message for every failure');
});

test('the right key: 200 with a token that expires 180 s later, not cached', async () => {
  const response = issue('1.1.1.1');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json();
  assert.equal(body.expiresAt, new Date(NOW + 180_000).toISOString());
  assert.equal(typeof body.token, 'string');
  assert.equal(requireAutomationToken(imageRequest(body.token), DAILY_RATE_LIMIT, DEPS), null);
});

test('no key configured, and a 31-character key: 503', async () => {
  const noKey = serveAuth(authRequest(`Bearer ${KEY}`), { now: NOW });
  assert.equal(noKey.status, 503);
  assert.equal((await noKey.json()).token, undefined);
  const short = 'k'.repeat(31);
  assert.equal(serveAuth(authRequest(`Bearer ${short}`), { key: short, now: NOW }).status, 503);
  assert.equal(serveAuth(authRequest(`Bearer ${'k'.repeat(32)}`), { key: 'k'.repeat(32), now: NOW }).status, 200, '32 characters is enough');
});

test('ten tokens a minute from ten addresses; the eleventh is 429; a minute after the first, 200 again', async () => {
  for (let i = 0; i < 10; i++) assert.equal(issue(`2.2.2.${i}`, NOW + i).status, 200);
  const limited = issue('2.2.2.10', NOW + 10);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await limited.json()).token, undefined);
  assert.equal(issue('2.2.2.11', NOW + 60_000).status, 200);
});

test('wrong keys from one address: ten 401s then 429; the right key from it is still 200 and keeps its ten', () => {
  const wrong = () => serveAuth(authRequest('Bearer wrong-wrong-wrong-wrong-wrong-wrong', '3.3.3.3'), DEPS);
  for (let i = 0; i < 10; i++) assert.equal(wrong().status, 401);
  assert.equal(wrong().status, 429);
  for (let i = 0; i < 10; i++) assert.equal(issue('3.3.3.3').status, 200, `token ${i + 1}`);
  assert.equal(issue('3.3.3.3').status, 429);
});

test('wrong keys sent with any forged address never use up the issue count', () => {
  const forged = ['', ' ', 'auth:', 'auth', ':', 'unknown', 'auth:key', 'auth:auth:', 'token:', 'daily:'];
  for (const ip of forged) {
    for (let i = 0; i < 12; i++) {
      const status = serveAuth(authRequest('Bearer wrong-wrong-wrong-wrong-wrong-wrong', ip), DEPS).status;
      assert.ok(status === 401 || status === 429, `${JSON.stringify(ip)}: ${status}`);
    }
  }
  for (const authorization of [null, 'Basic x', 'Bearer ']) {
    for (let i = 0; i < 12; i++) serveAuth(authRequest(authorization, 'auth:'), DEPS);
  }
  for (let i = 0; i < 10; i++) assert.equal(issue('4.4.4.4').status, 200, `token ${i + 1}`);
});

/* ── requireAutomationToken ────────────────────────────────────────────── */

test('no token, a made-up one, an expired one and one signed with another key: 401 with one body', async () => {
  const tokens = {
    none: null,
    'made up': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    expired: issueToken(KEY, NOW - 180_000).token,
    'another key': issueToken('another-automation-key-0123456789-abcdefghijkl', NOW).token,
  };
  const bodies = new Set();
  for (const [name, token] of Object.entries(tokens)) {
    const denied = requireAutomationToken(imageRequest(token), DAILY_RATE_LIMIT, DEPS);
    assert.equal(denied?.status, 401, name);
    bodies.add(await denied.text());
  }
  assert.deepEqual([...bodies], [JSON.stringify({ error: 'A valid auth_token is required. Get one from POST /automation/auth.' })]);
});

test('with no key configured a token that was valid is 401', () => {
  const { token } = issueToken(KEY, NOW);
  assert.equal(requireAutomationToken(imageRequest(token), DAILY_RATE_LIMIT, DEPS), null);
  assert.equal(requireAutomationToken(imageRequest(token), DAILY_RATE_LIMIT, { now: NOW })?.status, 401);
  assert.equal(requireAutomationToken(imageRequest(token), DAILY_RATE_LIMIT, { key: 'k'.repeat(31), now: NOW })?.status, 401);
});

test('a valid token works for two different URLs, and neither at expiresAt', () => {
  const { token, expiresAt } = issueToken(KEY, NOW);
  const week = { path: '/automation/daily?slide=week' };
  const alert = { path: '/automation/alerts?layer=comprefqc' };
  assert.equal(requireAutomationToken(imageRequest(token, week), DAILY_RATE_LIMIT, DEPS), null);
  assert.equal(requireAutomationToken(imageRequest(token, alert), ALERT_RATE_LIMIT, DEPS), null);
  assert.equal(requireAutomationToken(imageRequest(token, week), DAILY_RATE_LIMIT, { key: KEY, now: expiresAt })?.status, 401);
  assert.equal(requireAutomationToken(imageRequest(token, alert), ALERT_RATE_LIMIT, { key: KEY, now: expiresAt })?.status, 401);
});

test('one token: ten uses a minute across addresses and two routes, then 429; others are unaffected', () => {
  const { token } = issueToken(KEY, NOW);
  for (let i = 0; i < 10; i++) {
    const [path, limit] = i % 2 ? ['/automation/alerts', ALERT_RATE_LIMIT] : ['/automation/daily', DAILY_RATE_LIMIT];
    assert.equal(requireAutomationToken(imageRequest(token, { ip: `5.5.5.${i}`, path }), limit, DEPS), null, `use ${i + 1}`);
  }
  const limited = requireAutomationToken(imageRequest(token, { ip: '5.5.5.10' }), DAILY_RATE_LIMIT, DEPS);
  assert.equal(limited?.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);

  assert.equal(requireAutomationToken(imageRequest(issueToken(KEY, NOW).token), DAILY_RATE_LIMIT, DEPS), null, 'a second token');
  const madeUp = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  for (let i = 0; i < 20; i++) {
    assert.equal(requireAutomationToken(imageRequest(madeUp, { ip: `6.6.6.${i}` }), DAILY_RATE_LIMIT, DEPS)?.status, 401, `made-up ${i + 1}`);
  }
});

test('tokenless requests: ten 401s from one address then 429; a valid token from that address still passes', () => {
  for (let i = 0; i < 10; i++) assert.equal(requireAutomationToken(imageRequest(null, { ip: '7.7.7.7' }), DAILY_RATE_LIMIT, DEPS)?.status, 401);
  const limited = requireAutomationToken(imageRequest(null, { ip: '7.7.7.7' }), DAILY_RATE_LIMIT, DEPS);
  assert.equal(limited?.status, 429);
  assert.ok(limited.headers.get('retry-after'));
  assert.equal(requireAutomationToken(imageRequest(issueToken(KEY, NOW).token, { ip: '7.7.7.7' }), DAILY_RATE_LIMIT, DEPS), null);
});

test('dev server: no token needed, even with no key configured, but the route limit still applies', () => {
  const dev = { now: NOW, dev: true };
  for (let i = 0; i < 10; i++) assert.equal(requireAutomationToken(imageRequest(null, { ip: '8.8.8.8' }), DAILY_RATE_LIMIT, dev), null);
  assert.equal(requireAutomationToken(imageRequest(null, { ip: '8.8.8.8' }), DAILY_RATE_LIMIT, dev)?.status, 429);
});

test('ENABLE_AUTH_ON_DEV_SERVER makes the dev server check tokens', (t) => {
  const saved = { node: process.env.NODE_ENV, flag: process.env.ENABLE_AUTH_ON_DEV_SERVER };
  t.after(() => {
    process.env.NODE_ENV = saved.node;
    if (saved.flag === undefined) delete process.env.ENABLE_AUTH_ON_DEV_SERVER;
    else process.env.ENABLE_AUTH_ON_DEV_SERVER = saved.flag;
  });
  const deps = { key: KEY, now: NOW };
  process.env.NODE_ENV = 'development';
  delete process.env.ENABLE_AUTH_ON_DEV_SERVER;
  assert.equal(requireAutomationToken(imageRequest(null, { ip: '9.9.9.1' }), DAILY_RATE_LIMIT, deps), null);
  for (const value of ['1', 'true']) {
    process.env.ENABLE_AUTH_ON_DEV_SERVER = value;
    assert.equal(requireAutomationToken(imageRequest(null, { ip: '9.9.9.2' }), DAILY_RATE_LIMIT, deps)?.status, 401);
    assert.equal(requireAutomationToken(imageRequest(issueToken(KEY, NOW).token, { ip: '9.9.9.2' }), DAILY_RATE_LIMIT, deps), null);
  }
});
