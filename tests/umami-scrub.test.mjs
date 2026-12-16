import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  createUmamiBeforeSend,
  scrubUmamiPayload,
  scrubUmamiReferrer,
  scrubUmamiUrl,
  UMAMI_BEFORE_SEND_SCRIPT,
} from '../src/utils/analytics.ts';

const ORIGIN = 'https://edgewarn.example';

/** Run the inline script from layout.tsx against a stand-in window and return the handler it registers. */
function inlineHandler(origin = ORIGIN) {
  const window = { location: { origin } };
  new Function('window', UMAMI_BEFORE_SEND_SCRIPT)(window);
  return window.umamiBeforeSend;
}

/** Both implementations, each a factory for a fresh handler. */
const HANDLERS = {
  'inline script': inlineHandler,
  'analytics.ts': (origin = ORIGIN) => createUmamiBeforeSend(() => origin),
};

// [description, raw url, expected]
const URL_CASES = [
  ['keeps a bare path', '/dashboard', '/dashboard'],
  ['keeps the root', 'https://edgewarn.example', '/'],
  ['strips precise location', '/interactive-map?lat=35.4676&lon=-97.5164&zoom=9&focusCell=abc', '/interactive-map'],
  ['strips a location parameter', '/dashboard?location=35.4676,-97.5164&date=2026-09-28', '/dashboard'],
  ['strips a place name', '/dashboard?location=Oklahoma City, OK', '/dashboard'],
  ['strips the hash', '/dashboard#lat=35.4', '/dashboard'],
  [
    'keeps all five UTM parameters',
    '/?utm_source=a&utm_medium=b&utm_campaign=c&utm_content=d&utm_term=e',
    '/?utm_source=a&utm_medium=b&utm_campaign=c&utm_content=d&utm_term=e',
  ],
  [
    'keeps only UTM from a mix with sensitive parameters',
    'https://edgewarn.example/interactive-map?lat=35.1&utm_source=instagram&lon=-97.5&location=Moore&zoom=9&utm_campaign=storm&focusCell=7#x',
    '/interactive-map?utm_source=instagram&utm_campaign=storm',
  ],
  ['removes fbclid', 'https://edgewarn.example/dashboard?fbclid=xyz', '/dashboard'],
  ['removes gclid beside UTM', '/dashboard?utm_source=google&gclid=abc123#section', '/dashboard?utm_source=google'],
  ['allows exact names only', '/?utm_id=1&utm_email=a@b.c&utm_source_x=2&UTM_SOURCE=3&xutm_source=4', '/'],
  ['keeps the first of a repeated parameter', '/?utm_source=a&utm_source=b', '/?utm_source=a'],
  ['drops an empty UTM value', '/?utm_source=&utm_medium=post', '/?utm_medium=post'],
  ['re-encodes UTM values', '/?utm_campaign=a%26lat%3D35%23x', '/?utm_campaign=a%26lat%3D35%23x'],
  ['leaves empty empty', '', ''],
  ['leaves null alone', null, null],
  ['leaves undefined alone', undefined, undefined],
  ['fails closed on a malformed URL', 'http://[bad?lat=35.1', '/'],
  ['fails closed on a non-web URL', 'mailto:someone@example.com', '/'],
  ['fails closed on a non-string', { href: '/x?lat=35.1' }, '/'],
];

// [description, raw referrer, expected]
const REFERRER_CASES = [
  ['reduces an external referrer to its origin', 'https://www.google.com/search?q=home+address#top', 'https://www.google.com'],
  ['keeps an external port', 'http://other.example:8080/a?b=c', 'http://other.example:8080'],
  ['drops credentials', 'https://user:pass@other.example/a', 'https://other.example'],
  ['drops UTM from an external referrer', 'https://other.example/?utm_source=x', 'https://other.example'],
  ['treats a subdomain as external', 'https://www.edgewarn.example/a', 'https://www.edgewarn.example'],
  ['treats a lookalike host as external', 'https://edgewarn.example.evil.test/a', 'https://edgewarn.example.evil.test'],
  ['treats another scheme as external', 'http://edgewarn.example/a', 'http://edgewarn.example'],
  ['reduces a same-origin referrer to its pathname', 'https://edgewarn.example/dashboard?location=35.1,-97.5#x', '/dashboard'],
  ['drops UTM from a same-origin referrer', 'https://edgewarn.example/?utm_source=x', '/'],
  ['treats a relative referrer as same-origin', '/dashboard?location=35.1', '/dashboard'],
  ['leaves empty empty', '', ''],
  ['leaves null alone', null, null],
  ['leaves undefined alone', undefined, undefined],
  ['fails closed on a malformed referrer', 'http://[bad?lat=35.1', ''],
  ['fails closed on a non-web referrer', 'android-app://com.example.app/path', ''],
  ['fails closed on a non-string', { href: '/x?lat=35.1' }, ''],
];

for (const [name, raw, expected] of URL_CASES) {
  test(`url ${name}`, () => {
    assert.equal(scrubUmamiUrl(raw, ORIGIN), expected);
    for (const [label, create] of Object.entries(HANDLERS)) {
      assert.equal(create()('event', { url: raw }).url, expected, label);
    }
  });
}

for (const [name, raw, expected] of REFERRER_CASES) {
  test(`referrer ${name}`, () => {
    assert.equal(scrubUmamiReferrer(raw, ORIGIN), expected);
    for (const [label, create] of Object.entries(HANDLERS)) {
      assert.equal(create()('event', { url: '/', referrer: raw }).referrer, expected, label);
    }
  });
}

test('scrubUmamiPayload scrubs url and referrer and drops coord-like data keys', () => {
  const payload = () => ({
    url: '/interactive-map?lat=35.1&lon=-97.5&utm_source=x',
    referrer: 'https://edgewarn.example/dashboard?location=35.1,-97.5',
    name: 'map_layer_toggle',
    data: { layer: 'nws_alerts', visible: true, lat: 35.1, q: 'home address', focusCell: 1, ZOOM: 2 },
  });
  const expected = {
    url: '/interactive-map?utm_source=x',
    referrer: '/dashboard',
    name: 'map_layer_toggle',
    data: { layer: 'nws_alerts', visible: true },
  };
  assert.deepEqual(scrubUmamiPayload(payload(), ORIGIN), expected);
  for (const [label, create] of Object.entries(HANDLERS)) {
    assert.deepEqual(create()('event', payload()), expected, label);
  }
});

for (const [label, create] of Object.entries(HANDLERS)) {
  test(`${label} fails closed`, () => {
    for (const payload of [null, undefined, 'x']) assert.equal(create()('event', payload), false);
    // A payload that cannot be rewritten or read must be dropped, not sent as it is.
    assert.equal(create()('event', Object.freeze({ url: '/x?lat=35.1' })), false);
    assert.equal(create()('event', { url: '/', data: Object.freeze({ lat: 35.1 }) }), false);
    assert.equal(create()('event', { get url() { throw new Error('no'); } }), false);
    // A sandboxed page has the origin "null", which no URL resolves against.
    const out = create('null')('event', { url: '/x?lat=35.1', referrer: '/y?lat=35.1' });
    assert.deepEqual(out, { url: '/', referrer: '' });
  });

  test(`${label} drops a repeat pageview when only the query changed`, () => {
    const send = create();
    const view = (url) => send('event', { url });
    assert.equal(view('/interactive-map?utm_source=x').url, '/interactive-map?utm_source=x');
    assert.equal(view('/interactive-map?utm_source=x&lat=35.1'), false);
    assert.equal(view('/interactive-map?lat=35.2'), false);
    // Named events on that page still go out, and other pages (and coming back) still count.
    assert.notEqual(send('event', { url: '/interactive-map', name: 'map_layer_toggle' }), false);
    assert.equal(view('/dashboard').url, '/dashboard');
    assert.equal(view('/interactive-map').url, '/interactive-map');
  });
}

test('the inline script drops every hit when its setup fails', () => {
  const broken = UMAMI_BEFORE_SEND_SCRIPT.replace('var lastPath', 'throw new Error("no"); var lastPath');
  assert.notEqual(broken, UMAMI_BEFORE_SEND_SCRIPT);
  const window = { location: { origin: ORIGIN } };
  assert.throws(() => new Function('window', broken)(window));
  assert.equal(window.umamiBeforeSend('event', { url: '/x?lat=35.1' }), false);
});

test('layout inlines the tested script and sets the tracker flags', () => {
  const src = readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8');
  assert.match(src, /__html: UMAMI_BEFORE_SEND_SCRIPT\b/);
  assert.doesNotMatch(src, /data-exclude-search/);
  assert.match(src, /data-exclude-hash="true"/);
  assert.match(src, /data-do-not-track="true"/);
  assert.match(src, /data-before-send="umamiBeforeSend"/);
  assert.doesNotMatch(src, /recorder\.js/);
  assert.doesNotMatch(src, /data-performance/);
});
