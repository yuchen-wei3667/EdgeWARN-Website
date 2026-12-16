import assert from 'node:assert/strict';
import test from 'node:test';

import { AUTH_TOKEN_TTL_MS } from '../src/config/automation.ts';
import { isValidToken, issueToken } from '../src/server/automation/authToken.ts';

const KEY = 'test-automation-key-0123456789-abcdefghijklmnop';
const OTHER_KEY = 'another-automation-key-0123456789-abcdefghijkl';
const NOW = Date.parse('2026-11-11T12:00:00Z');
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const fresh = () => issueToken(KEY, NOW).token;
/** A token whose text contains `char`, so a test can swap it for its other spelling. */
function tokenWith(char) {
  for (;;) {
    const token = fresh();
    if (token.includes(char)) return token;
  }
}

test('a fresh token is valid, and still valid after being checked many times', () => {
  const token = fresh();
  for (let i = 0; i < 50; i++) assert.equal(isValidToken(KEY, token, NOW), true);
});

test('a token is valid one millisecond before expiresAt and not at it; expiresAt is now + 180 s', () => {
  const { token, expiresAt } = issueToken(KEY, NOW);
  assert.equal(AUTH_TOKEN_TTL_MS, 180_000);
  assert.equal(expiresAt, NOW + 180_000);
  assert.equal(isValidToken(KEY, token, expiresAt - 1), true);
  assert.equal(isValidToken(KEY, token, expiresAt), false);
});

test('a fractional now is floored, not a throw', () => {
  const { token, expiresAt } = issueToken(KEY, NOW + 0.5);
  assert.equal(expiresAt, NOW + 180_000);
  assert.equal(isValidToken(KEY, token, NOW), true);
});

test('two tokens issued with the same key at the same now differ, and both are valid', () => {
  const a = fresh();
  const b = fresh();
  assert.notEqual(a, b);
  assert.equal(isValidToken(KEY, a, NOW), true);
  assert.equal(isValidToken(KEY, b, NOW), true);
});

test('a token checked with another key is not valid', () => {
  assert.equal(isValidToken(OTHER_KEY, fresh(), NOW), false);
});

test('a payload edited to a later expiresAt, with the old signature kept, is not valid', () => {
  const [payloadText, signature] = fresh().split('.');
  const payload = Buffer.from(payloadText, 'base64url');
  payload.writeBigUInt64BE(BigInt(NOW + 3_600_000), 0);
  const edited = `${payload.toString('base64url')}.${signature}`;
  assert.equal(isValidToken(KEY, edited, NOW), false);
  assert.equal(isValidToken(KEY, edited, NOW + 200_000), false);
});

test('malformed tokens are not valid and never throw', () => {
  const token = fresh();
  const [payload, signature] = token.split('.');
  const first = signature[0] === 'A' ? 'B' : 'A';
  const cases = {
    'one changed signature character': `${payload}.${first}${signature.slice(1)}`,
    'no dot': `${payload}${signature}`,
    'empty string': '',
    'a signature of the wrong length': `${payload}.${Buffer.alloc(16).toString('base64url')}`,
    'not base64url': 'not a token!.@@@ ###',
    'three parts': `${token}.${signature}`,
  };
  for (const [name, text] of Object.entries(cases)) {
    assert.doesNotThrow(() => isValidToken(KEY, text, NOW), name);
    assert.equal(isValidToken(KEY, text, NOW), false, name);
  }
});

test('other spellings of a valid token are not valid', () => {
  const token = fresh();
  const dot = token.indexOf('.');
  const spellings = {};
  for (const at of [0, 5, dot, dot + 1, dot + 10, token.length]) {
    for (const char of ['!', '*', ' ', '~']) spellings[`${char} at ${at}`] = token.slice(0, at) + char + token.slice(at);
  }
  spellings['= padding'] = `${token}=`;
  spellings['= padding on the payload'] = `${token.slice(0, dot)}=${token.slice(dot)}`;
  const dashed = tokenWith('-');
  spellings['+ for -'] = dashed.replace('-', '+');
  const underscored = tokenWith('_');
  spellings['/ for _'] = underscored.replace('_', '/');

  // 32 signature bytes take 43 characters; the last one carries 2 unused bits.
  const last = token[token.length - 1];
  const twin = ALPHABET[ALPHABET.indexOf(last) | 1];
  const swapped = token.slice(0, -1) + twin;
  assert.deepEqual(Buffer.from(swapped.slice(dot + 1), 'base64url'), Buffer.from(token.slice(dot + 1), 'base64url'), 'the twin decodes to the same bytes');
  spellings['last signature character swapped for its twin'] = swapped;

  assert.equal(isValidToken(KEY, dashed, NOW), true);
  assert.equal(isValidToken(KEY, underscored, NOW), true);
  for (const [name, text] of Object.entries(spellings)) {
    assert.notEqual(text, token, name);
    assert.equal(isValidToken(KEY, text, NOW), false, name);
  }
});

test('a token never contains the key and is made only of URL-safe characters', () => {
  for (let i = 0; i < 20; i++) {
    const token = fresh();
    assert.equal(token.includes(KEY), false);
    assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(token.length, 76);
    assert.equal(encodeURIComponent(token), token);
  }
});
