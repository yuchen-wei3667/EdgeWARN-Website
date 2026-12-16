import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server.js';

import { GET } from '../src/app/api/discussions/route.ts';
import { forbidFetch, html, redirect, stubFetch } from './helpers/fetchStub.mjs';

const SPC = 'https://www.spc.noaa.gov/products/md/md1847.html';
const WPC_ACTIVE = 'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd_multi.php?md=412';
const WPC_ARCHIVE = 'https://www.wpc.ncep.noaa.gov/archives/metwatch/2026/mcd0850.html';
const PAGE = html('<html><body><pre>Mesoscale Discussion 1847<br>AREAS AFFECTED...Western Kansas &amp; Nebraska</pre></body></html>');

const ask = url => GET(new NextRequest(`https://edgewarn.test/api/discussions${url === undefined ? '' : `?url=${encodeURIComponent(url)}`}`));

test('refuses a missing URL and every URL outside the SPC and WPC discussion pages, without fetching', async () => {
  const calls = forbidFetch();
  const refused = [
    undefined,
    '',
    'not a url',
    'https://evil.example/products/md/md1847.html',
    'https://www.spc.noaa.gov.evil.example/products/md/md1847.html',
    'https://www.spc.noaa.gov/products/outlook/day1otlk.html',
    'https://www.spc.noaa.gov/products/md/md1847.html.evil',
    'https://www.spc.noaa.gov/products/md/md18.html',
    'https://forecast.weather.gov/products/md/md1847.html',
    'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd.php',
    'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd.php?md=abc',
    'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd.php?md=12345',
    'https://www.wpc.ncep.noaa.gov/archives/metwatch/26/mcd0850.html',
    'file:///etc/passwd',
    'ftp://www.spc.noaa.gov/products/md/md1847.html',
    'https://169.254.169.254/latest/meta-data/',
  ];
  for (const url of refused) {
    const response = await ask(url);
    assert.equal(response.status, 400, String(url));
  }
  assert.equal(calls.length, 0);
});

test('serves the <pre> text of an SPC MD, an active WPC MPD and an archived WPC MPD, cached for five minutes', async () => {
  for (const url of [SPC, WPC_ACTIVE, WPC_ARCHIVE]) {
    const calls = stubFetch(() => PAGE.clone());
    const response = await ask(url);
    assert.equal(response.status, 200, url);
    assert.deepEqual(await response.json(), { content: 'Mesoscale Discussion 1847\nAREAS AFFECTED...Western Kansas & Nebraska' });
    assert.match(response.headers.get('cache-control'), /s-maxage=300/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.redirect, 'manual', 'redirects are followed by hand so each hop is checked');
  }
});

test('plain http is upgraded to https before the fetch', async () => {
  const calls = stubFetch(() => PAGE.clone());
  const response = await ask(SPC.replace('https:', 'http:'));
  assert.equal(response.status, 200);
  assert.equal(calls[0].url, SPC);
});

test('follows a redirect only to another allowed discussion page', async () => {
  const calls = stubFetch(url => (url === SPC ? redirect('/products/md/md1848.html') : PAGE.clone()));
  const response = await ask(SPC);
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map(call => call.url), [SPC, 'https://www.spc.noaa.gov/products/md/md1848.html']);
});

test('a redirect off the allow-list is not followed', async t => {
  t.mock.method(console, 'error', () => {});
  for (const location of ['https://evil.example/', 'http://169.254.169.254/', '/products/outlook/day1otlk.html', '']) {
    const calls = stubFetch(() => redirect(location));
    const response = await ask(SPC);
    assert.equal(response.status, 502, location);
    assert.equal(calls.length, 1, `${location}: only the first page is fetched`);
  }
});

test('stops after three redirects', async t => {
  t.mock.method(console, 'error', () => {});
  let n = 1000;
  const calls = stubFetch(() => redirect(`/products/md/md${(n += 1)}.html`));
  const response = await ask(SPC);
  assert.equal(response.status, 502);
  assert.equal(calls.length, 4, 'the first request and three redirects');
});

test('an upstream error, a page with no <pre> text and a network failure are 502s', async t => {
  t.mock.method(console, 'error', () => {});
  for (const handler of [
    () => new Response('gone', { status: 404 }),
    () => html('<html><body>No product</body></html>'),
    () => html('<pre>   </pre>'),
    () => {
      throw new TypeError('fetch failed');
    },
  ]) {
    stubFetch(handler);
    const response = await ask(SPC);
    assert.equal(response.status, 502);
    assert.equal(typeof (await response.json()).error, 'string');
  }
});
