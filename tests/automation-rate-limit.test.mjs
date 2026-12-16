import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import { RATE_LIMIT_MAX_CLIENTS } from '../src/config/automation.ts';
import { clientKey, rateLimit, resetRateLimit } from '../src/server/automation/rateLimit.ts';

const LIMIT = { max: 5, windowMs: 60_000 };
const from = (ip) => new Request('https://example.test/automation/daily', { headers: { 'x-forwarded-for': ip } });

beforeEach(() => {
  resetRateLimit();
  process.env.AUTOMATION_TRUSTED_PROXIES = '1';
});

test('five requests pass and the sixth is 429 with Retry-After', async () => {
  for (let i = 0; i < 5; i++) assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 1000 + i), null);
  const response = rateLimit(from('1.1.1.1'), LIMIT, 1005);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '60');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const { error } = await response.json();
  assert.equal(typeof error, 'string');
  assert.ok(error.length > 0);
});

test('a subject is counted in place of the address', () => {
  const limit = { max: 10, windowMs: 60_000 };
  for (let i = 0; i < 10; i++) assert.equal(rateLimit(from(`3.3.3.${i}`), limit, 1000, 'subject'), null);
  assert.equal(rateLimit(from('3.3.3.10'), limit, 1000, 'subject').status, 429);
  assert.equal(rateLimit(from('3.3.3.0'), limit, 1000), null, 'the address keeps a count of its own');
});

test('clients are counted separately, by the hop our proxy appended', () => {
  for (let i = 0; i < 5; i++) rateLimit(from('10.0.0.1, 1.1.1.1'), LIMIT, 1000);
  assert.equal(rateLimit(from('10.0.0.2, 1.1.1.1'), LIMIT, 1000).status, 429, 'what the caller wrote in front changes nothing');
  assert.equal(rateLimit(from('1.1.1.1, 2.2.2.2'), LIMIT, 1000), null);
});

test('the address is the trusted hop, an IP address, or unknown', () => {
  assert.equal(clientKey(from('6.6.6.6, 7.7.7.7')), '7.7.7.7');
  assert.equal(clientKey(from(' 7.7.7.7 ')), '7.7.7.7');
  assert.equal(clientKey(from('::ffff:7.7.7.7')), '7.7.7.7');
  assert.equal(clientKey(from('2001:DB8:0:1:aaaa::1')), '2001:db8:0:1::/64');
  assert.equal(clientKey(from('2001:db8:0:1:bbbb:cccc:dddd:eeee')), '2001:db8:0:1::/64', 'one /64 is one client');
  assert.equal(clientKey(from('2001:db8::1')), '2001:db8:0:0::/64');
  assert.equal(clientKey(from('fe80::1%eth0')), 'fe80:0:0:0::/64');
  for (const forged of ['', 'not-an-address', 'a'.repeat(15000), '7.7.7.7:80', '7.7.7.7, ', 'auth:', '999.1.1.1']) {
    assert.equal(clientKey(from(forged)), 'unknown', JSON.stringify(forged.slice(0, 20)));
  }
  assert.equal(clientKey(new Request('https://example.test/', { headers: { 'x-real-ip': '7.7.7.7' } })), 'unknown');

  process.env.AUTOMATION_TRUSTED_PROXIES = '2';
  assert.equal(clientKey(from('6.6.6.6, 7.7.7.7, 10.0.0.1')), '7.7.7.7');
  assert.equal(clientKey(from('7.7.7.7')), 'unknown', 'fewer hops than proxies');
});

test('with no trusted proxy the header is ignored and callers share one count', () => {
  for (const value of [undefined, '', '0', '-1', '1.5', 'yes']) {
    if (value === undefined) delete process.env.AUTOMATION_TRUSTED_PROXIES;
    else process.env.AUTOMATION_TRUSTED_PROXIES = value;
    assert.equal(clientKey(from('7.7.7.7')), 'unknown', String(value));
  }
  for (let i = 0; i < 5; i++) assert.equal(rateLimit(from(`5.5.5.${i}`), LIMIT, 1000), null);
  assert.equal(rateLimit(from('5.5.5.9'), LIMIT, 1000).status, 429);
});

test('a full address store refuses new addresses, never subjects or addresses it holds', () => {
  const address = (i) => from(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`);
  for (let i = 0; i < RATE_LIMIT_MAX_CLIENTS; i++) assert.equal(rateLimit(address(i), LIMIT, 1000), null);
  const refused = rateLimit(address(RATE_LIMIT_MAX_CLIENTS), LIMIT, 31_000);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('retry-after'), '30', 'until the generation turns over');
  assert.equal(rateLimit(address(0), LIMIT, 31_000), null, 'an address already counted goes on');
  assert.equal(rateLimit(address(0), LIMIT, 31_000, 'a-token'), null, 'a subject is not an address');
  assert.equal(rateLimit(address(RATE_LIMIT_MAX_CLIENTS), LIMIT, 61_000), null, 'room again after the window');
});

test('counts survive the generation turning over, and are dropped a window later', () => {
  rateLimit(from('2.2.2.2'), LIMIT, 1000);
  for (let i = 0; i < 5; i++) rateLimit(from('1.1.1.1'), LIMIT, 50_000);
  rateLimit(from('2.2.2.2'), LIMIT, 61_000);
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 109_999).status, 429, 'still held after one turn');
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 110_000), null);
  for (let i = 0; i < 4; i++) rateLimit(from('1.1.1.1'), LIMIT, 110_000);
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 400_000), null, 'a long silence drops both generations');
});

test('an address and a subject of the same name do not share a count', () => {
  for (let i = 0; i < 5; i++) rateLimit(from('1.1.1.1'), LIMIT, 1000);
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 1000).status, 429);
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 1000, '1.1.1.1'), null);
});

test('the window slides: old requests stop counting', () => {
  for (let i = 0; i < 5; i++) rateLimit(from('1.1.1.1'), LIMIT, 1000);
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 60_999).status, 429);
  assert.equal(rateLimit(from('1.1.1.1'), LIMIT, 61_000), null);
});
