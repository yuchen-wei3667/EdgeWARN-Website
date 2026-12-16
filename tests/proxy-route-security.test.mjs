import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server.js';

import { GET as discussions } from '../src/app/api/discussions/route.ts';
import { GET as spc } from '../src/app/api/spc/[...path]/route.ts';
import { GET as tvs } from '../src/app/api/nexrad/tvs/[site]/route.ts';
import { GET as eas } from '../src/app/api/nws/eas/route.ts';
import { GET as iemWarnings } from '../src/app/api/iem/warnings/route.ts';
import { GET as metar } from '../src/app/api/metar/route.ts';
import { GET as wpcMpd } from '../src/app/api/wpc/mpd/route.ts';
import { resetRateLimit } from '../src/server/automation/rateLimit.ts';
import { forbidFetch, html, json, redirect, stubFetch } from './helpers/fetchStub.mjs';

// Abuse checks for every route that fetches from another site on a caller's behalf. Each one may only
// ever reach its own upstream host and paths, whatever the caller sends, and may not pass the caller's
// own headers on. Tests marked `skip` describe a gap found while writing them; the app was not changed.

const SITE = 'https://edgewarn.test';
const CALLER_HEADERS = {
  cookie: 'edgewarn_session=secret',
  authorization: 'Bearer secret',
  'x-forwarded-for': '203.0.113.9',
};
const PAGE = '<html><body><pre>Mesoscale Discussion 1847</pre></body></html>';

const quiet = t => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
};
const hostOf = url => new URL(url).host;
const sentHeaders = init => new Headers(init?.headers);

const askDiscussion = (url, headers) =>
  discussions(new NextRequest(`${SITE}/api/discussions?url=${encodeURIComponent(url)}`, { headers }));
const askSpc = (path, headers) =>
  spc(new Request(`${SITE}/api/spc/${path.join('/')}`, { headers }), { params: Promise.resolve({ path }) });
const askTvs = site => tvs(new Request(`${SITE}/api/nexrad/tvs/x`), { params: Promise.resolve({ site }) });
const askEas = id => eas(new NextRequest(`${SITE}/api/nws/eas?id=${encodeURIComponent(id)}`));
const askWarnings = query => iemWarnings(new Request(`${SITE}/api/iem/warnings?${query}`));
const askMetar = time => metar(new NextRequest(`${SITE}/api/metar${time === undefined ? '' : `?time=${encodeURIComponent(time)}`}`));

const hourIso = (msAgo) => {
  const ms = Math.floor((Date.now() - msAgo) / 3_600_000) * 3_600_000;
  return new Date(ms).toISOString().replace('.000Z', 'Z');
};

// --- /api/discussions -------------------------------------------------------------------------

test('discussions: lookalike hosts, userinfo tricks, IP literals and private hosts are refused without a fetch', async () => {
  const calls = forbidFetch();
  const refused = [
    'https://www.spc.noaa.gov@evil.example/products/md/md1847.html',
    'https://www.spc.noaa.gov\\@evil.example/products/md/md1847.html',
    'https://www.spc.noaa.gov%2eevil.example/products/md/md1847.html',
    'https://www.spc.noaa.gov./products/md/md1847.html',
    'https://noaa.gov.evil.example/products/md/md1847.html',
    'https://evilnoaa.gov/products/md/md1847.html',
    'https://xn--spc-noaa.gov/products/md/md1847.html',
    'https://127.0.0.1/products/md/md1847.html',
    'https://localhost/products/md/md1847.html',
    'https://[::1]/products/md/md1847.html',
    'https://10.0.0.1/products/md/md1847.html',
    'https://192.168.1.1/products/md/md1847.html',
    'https://169.254.169.254/products/md/md1847.html',
    'https://mesonet.agron.iastate.edu/products/md/md1847.html',
    'javascript:alert(1)',
    'data:text/html,<pre>x</pre>',
    `https://www.spc.noaa.gov/products/md/md1847.html${'x'.repeat(5000)}`,
  ];
  for (const url of refused) assert.equal((await askDiscussion(url)).status, 400, url);
  assert.equal(calls.length, 0);
});

test('discussions: dot segments and encoded dots stay on the allowed discussion path', async () => {
  const calls = stubFetch(() => html(PAGE));
  for (const url of [
    'https://www.spc.noaa.gov/products/md/../md/md1847.html',
    'https://www.spc.noaa.gov/products/md/%2e%2e/md/md1847.html',
  ]) {
    assert.equal((await askDiscussion(url)).status, 200, url);
  }
  assert.deepEqual(calls.map(c => c.url), [
    'https://www.spc.noaa.gov/products/md/md1847.html',
    'https://www.spc.noaa.gov/products/md/md1847.html',
  ]);
  for (const url of ['https://www.spc.noaa.gov/products/md/../outlook/day1otlk.html', 'https://www.spc.noaa.gov/products/md/%2e%2e/%2e%2e/etc/passwd']) {
    assert.equal((await askDiscussion(url)).status, 400, url);
  }
  assert.equal(calls.length, 2);
});

test('discussions: the caller\'s cookies and credentials are never sent upstream', async () => {
  const calls = stubFetch(() => html(PAGE));
  const response = await askDiscussion('https://www.spc.noaa.gov/products/md/md1847.html', CALLER_HEADERS);
  assert.equal(response.status, 200);
  const headers = sentHeaders(calls[0].init);
  for (const name of Object.keys(CALLER_HEADERS)) assert.equal(headers.has(name), false, name);
});

test('discussions: allowed hosts are only fetched on the default port', async () => {
  // Otherwise callers could make the server open connections to any port on the SPC and WPC hosts.
  const calls = stubFetch(() => html(PAGE));
  for (const url of ['https://www.spc.noaa.gov:8443/products/md/md1847.html', 'https://www.wpc.ncep.noaa.gov:22/archives/metwatch/2026/mcd0850.html']) {
    assert.equal((await askDiscussion(url)).status, 400, url);
  }
  assert.equal(calls.length, 0);
  assert.equal((await askDiscussion('https://www.spc.noaa.gov:443/products/md/md1847.html')).status, 200, 'the default port written out is fine');
  assert.equal(calls[0].url, 'https://www.spc.noaa.gov/products/md/md1847.html');
});

test('discussions: a redirect to another port on an allowed host is refused', async t => {
  quiet(t);
  const calls = stubFetch(() => redirect('https://www.spc.noaa.gov:8080/products/md/md1847.html'));
  assert.equal((await askDiscussion('https://www.spc.noaa.gov/products/md/md1847.html')).status, 502);
  assert.equal(calls.length, 1);
});

test('discussions: behind a trusted proxy each caller gets 60 a minute; with none, forged addresses change nothing', async () => {
  const previous = process.env.AUTOMATION_TRUSTED_PROXIES;
  resetRateLimit();
  try {
    const calls = stubFetch(() => html(PAGE));
    const url = 'https://www.spc.noaa.gov/products/md/md1847.html';
    for (let i = 0; i < 61; i += 1) {
      assert.equal((await askDiscussion(url, { 'x-forwarded-for': `203.0.113.${i}` })).status, 200, 'no trusted proxy: no per-caller count');
    }

    process.env.AUTOMATION_TRUSTED_PROXIES = '1';
    resetRateLimit();
    for (let i = 0; i < 60; i += 1) assert.equal((await askDiscussion(url, { 'x-forwarded-for': '198.51.100.7' })).status, 200);
    const fetched = calls.length;
    const limited = await askDiscussion(url, { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' });
    assert.equal(limited.status, 429, 'a forged hop to the left does not reset the count');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal(limited.headers.get('cache-control'), 'no-store');
    assert.equal(calls.length, fetched, 'a refused call never reaches NOAA');
    assert.equal((await askDiscussion(url, { 'x-forwarded-for': '198.51.100.8' })).status, 200, 'another caller has its own count');
  } finally {
    if (previous === undefined) delete process.env.AUTOMATION_TRUSTED_PROXIES;
    else process.env.AUTOMATION_TRUSTED_PROXIES = previous;
    resetRateLimit();
  }
});

// --- /api/spc/[...path] -----------------------------------------------------------------------

test('spc: traversal, empty and doubled segments, other folders and other file types never reach SPC', async () => {
  const calls = forbidFetch();
  const refused = [
    ['products', 'md', '..', '..', 'etc', 'passwd.kmz'],
    ['products', 'md', '..%2F..%2Fx.kmz'],
    ['products', 'md', 'a%2Fb.kmz'],
    ['products', 'md', '', 'x.kmz'],
    ['products', 'md', '.kmz'],
    ['products', 'md', 'a', 'b', 'c', 'd', 'e.kmz'],
    ['products', 'md', 'a b.kmz'],
    ['products', 'md', 'x.kmz\n'],
    ['products', 'md', 'x.html'],
    ['products', 'outlook', 'day1otlk.kmz'],
    ['climo', 'reports', 'today_torn.csv?x=1'],
    ['climo', 'reports', '231201_rpts_torn.csv'],
    ['climo', 'reports', 'today_torn.CSV'],
    ['https:', 'evil.example', 'x.kmz'],
    ['@evil.example', 'products', 'md', 'x.kmz'],
  ];
  for (const path of refused) {
    const response = await askSpc(path);
    assert.equal(response.status, 404, JSON.stringify(path));
    assert.deepEqual(await response.json(), { error: 'Not an allowed SPC path' });
  }
  assert.equal(calls.length, 0);
});

test('spc: allowed paths go to www.spc.noaa.gov only, refuse redirects and keep caller headers back', async () => {
  const calls = stubFetch(() => new Response('k', { status: 200 }));
  const kmz = await askSpc(['products', 'md', 'SPC_MD.kmz'], CALLER_HEADERS);
  assert.equal(kmz.status, 200);
  assert.equal(kmz.headers.get('content-type'), 'application/vnd.google-earth.kmz');
  const csv = await askSpc(['climo', 'reports', 'yesterday_hail.csv']);
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.deepEqual(calls.map(c => c.url), [
    'https://www.spc.noaa.gov/products/md/SPC_MD.kmz',
    'https://www.spc.noaa.gov/climo/reports/yesterday_hail.csv',
  ]);
  for (const { init } of calls) {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    for (const name of Object.keys(CALLER_HEADERS)) assert.equal(sentHeaders(init).has(name), false, name);
  }
});

test('spc: an oversized answer is refused, whether it says so up front or not', async t => {
  quiet(t);
  const big = 5 * 1024 * 1024 + 1;
  stubFetch(() => new Response('x', { status: 200, headers: { 'content-length': String(big) } }));
  assert.equal((await askSpc(['products', 'md', 'a.kmz'])).status, 502);
  stubFetch(() => new Response(new Uint8Array(big), { status: 200 }));
  assert.equal((await askSpc(['products', 'md', 'a.kmz'])).status, 502);
  stubFetch(() => new Response(new Uint8Array(5 * 1024 * 1024), { status: 200 }));
  assert.equal((await askSpc(['products', 'md', 'a.kmz'])).status, 200);
});

test('spc: a redirect or upstream failure is a 502, a missing file a 404, and no body is passed on', async t => {
  quiet(t);
  stubFetch(() => { throw new TypeError('fetch failed: redirect mode is set to error'); });
  const redirected = await askSpc(['products', 'md', 'a.kmz']);
  assert.equal(redirected.status, 502);
  assert.deepEqual(await redirected.json(), { error: 'SPC data unavailable' });
  stubFetch(() => new Response('<html>secret upstream page</html>', { status: 500 }));
  const failed = await askSpc(['products', 'md', 'a.kmz']);
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /secret/);
  stubFetch(() => new Response('gone', { status: 404 }));
  const missing = await askSpc(['climo', 'reports', 'today_wind.csv']);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: 'Not published' });
});

// --- /api/nexrad/tvs/[site] -------------------------------------------------------------------

test('tvs: unknown stations and traversal ids are a 404 without a fetch', async () => {
  const calls = forbidFetch();
  for (const site of ['', 'ZZZZ', 'tlx', 'KTLX ', '../KTLX', 'KTLX/..', 'KTLX%2F..', '..', 'KTLX?x=1', 'K'.repeat(500)]) {
    const response = await askTvs(site);
    assert.equal(response.status, 404, JSON.stringify(site));
  }
  assert.equal(calls.length, 0);
});

test('tvs: a known station is read from the tgftp TVS folder for that station only', async () => {
  const calls = stubFetch(() => new Response('', { status: 404 }));
  const response = await askTvs('ktlx');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { detections: [] });
  assert.deepEqual(calls.map(c => c.url), ['https://tgftp.nws.noaa.gov/SL.us008001/DF.of/DC.radar/DS.61tvs/SI.ktlx/']);
});

// --- /api/nws/eas -----------------------------------------------------------------------------

test('eas: ids outside the NWS id alphabet, or too long, are a 400 without a fetch', async () => {
  const calls = forbidFetch();
  for (const id of ['', 'a/b', 'a?b', 'a#b', 'a%2Fb', 'a b', 'a\nb', '<script>', 'https://evil.example', 'a'.repeat(181)]) {
    assert.equal((await askEas(id)).status, 400, JSON.stringify(id.slice(0, 20)));
  }
  assert.equal((await eas(new NextRequest(`${SITE}/api/nws/eas`))).status, 400);
  assert.equal(calls.length, 0);
});

test('eas: an allowed id is fetched from api.weather.gov under /alerts/, encoded', async () => {
  const calls = stubFetch(() => json({ properties: { messageType: 'Cancel' } }));
  const id = `urn:oid:2.49.0.1.840.0.${'a'.repeat(150)}`;
  const response = await askEas(id);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { matched: false, easRequested: false, currentIssuanceRequestsEAS: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.weather.gov/alerts/${encodeURIComponent(id)}`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('eas: ids that start with a dot or other punctuation are refused, so "." and ".." cannot leave /alerts/', async () => {
  const calls = stubFetch(() => json({}));
  for (const id of ['.', '..', '...', '.hidden', ':x', '-x', '_x']) assert.equal((await askEas(id)).status, 400, id);
  assert.equal(calls.length, 0);
});

// --- /api/iem/warnings ------------------------------------------------------------------------

test('iem warnings: anything but whole UTC hours, in range, with exactly the allowed keys, is a 400 without a fetch', async () => {
  const calls = forbidFetch();
  const refused = [
    '',
    'at=2026-12-01T12:30Z',
    'at=2026-12-01T12:00:00Z',
    'at=2026-13-01T00:00Z',
    'at=2026-02-30T00:00Z',
    'at=2001-12-31T23:00Z',
    'at=2099-01-01T00:00Z',
    'at=2026-12-01T12:00Z&x=1',
    'at=2026-12-01T12:00Z&start=2026-12-01T00:00Z&end=2026-12-01T01:00Z',
    'start=2026-12-01T00:00Z',
    'start=2026-12-01T00:00Z&end=2026-12-01T07:00Z',
    'start=2026-12-01T06:00Z&end=2026-12-01T06:00Z',
    'start=2026-12-01T06:00Z&end=2026-12-01T00:00Z',
    'at=https://evil.example',
    `at=${'9'.repeat(4000)}`,
  ];
  for (const query of refused) assert.equal((await askWarnings(query)).status, 400, query);
  assert.equal(calls.length, 0);
});

test('iem warnings: a good query is sent to IEM\'s sbw.py with only the parsed times', async t => {
  quiet(t);
  const calls = stubFetch(() => json({ type: 'FeatureCollection', features: [] }));
  assert.equal((await askWarnings('at=2026-12-01T12:00Z')).status, 200);
  assert.equal((await askWarnings('start=2026-12-01T00:00Z&end=2026-12-01T06:00Z')).status, 200);
  assert.deepEqual(calls.map(c => c.url), [
    'https://mesonet.agron.iastate.edu/geojson/sbw.py?ts=2026-12-01T12%3A00%3A00Z',
    'https://mesonet.agron.iastate.edu/geojson/sbw.py?sts=2026-12-01T00%3A00%3A00Z&ets=2026-12-01T06%3A00%3A00Z',
  ]);
  stubFetch(() => new Response('<html>upstream error</html>', { status: 500 }));
  const failed = await askWarnings('at=2026-12-01T12:00Z');
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /upstream error/);
});

// --- /api/metar -------------------------------------------------------------------------------

test('metar: times that are not a whole UTC hour in the last 48 hours are a 400 without a fetch', async () => {
  const calls = forbidFetch();
  const refused = [
    undefined,
    '',
    hourIso(0).replace(':00:00Z', ':30:00Z'),
    hourIso(0).replace('Z', '.000Z'),
    hourIso(-2 * 3_600_000),
    hourIso(49 * 3_600_000),
    '2026-12-01T12:00:00Z&ids=KJFK',
    `${hourIso(0)}&ids=EVIL`,
    'https://evil.example',
  ];
  for (const time of refused) assert.equal((await askMetar(time)).status, 400, String(time));
  assert.equal(calls.length, 0);
});

test('metar: callers asking for one hour at once share one upstream fan-out', async t => {
  quiet(t);
  const calls = stubFetch(() => new Response('nope', { status: 404 }));
  const time = hourIso(3 * 3_600_000);
  const responses = await Promise.all(Array.from({ length: 20 }, () => askMetar(time)));
  assert.ok(responses.every(r => r.status === 502));
  assert.equal(calls.length, 1, 'one station-list request for twenty callers');
  assert.ok(calls.every(c => hostOf(c.url) === 'aviationweather.gov'));
});

// --- /api/wpc/mpd -----------------------------------------------------------------------------

test('wpc mpd: links in the WPC listing only ever become WPC KMZ requests', async t => {
  quiet(t);
  const listing = [
    '<a href="metwatch_mpd_multi.php?md=0412">412</a>',
    '<a href="metwatch_mpd_multi.php?md=7">7</a>',
    '<a href="metwatch_mpd_multi.php?md=12345">too long</a>',
    '<a href="metwatch_mpd_multi.php?md=../../etc">traversal</a>',
    '<a href="https://evil.example/metwatch_mpd_multi.php?md=9">elsewhere</a>',
    '<a href="metwatch_mpd_multi.php?md=%2e%2e">encoded</a>',
  ].join('\n');
  const calls = stubFetch(url => (url.endsWith('metwatch_mpd.php') ? html(listing) : new Response('', { status: 404 })));
  const response = await wpcMpd();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 'FeatureCollection', features: [] });
  const kmz = calls.slice(1).map(c => c.url).sort();
  assert.equal(calls[0].url, 'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd.php');
  for (const url of kmz) assert.match(url, /^https:\/\/www\.wpc\.ncep\.noaa\.gov\/kml\/mpd\/MPD_\d{4}_final\.kmz$/);
  // "12345" is read as 1234 and "https://evil.example/...?md=9" as 9: both stay WPC KMZ paths.
  assert.deepEqual(kmz, ['0007', '0009', '0412', '1234'].map(n => `https://www.wpc.ncep.noaa.gov/kml/mpd/MPD_${n}_final.kmz`));
});
