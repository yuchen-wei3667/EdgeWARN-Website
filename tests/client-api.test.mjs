import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';

import { fetchSPCWatchDetails, getCachedSPCWatchDetails } from '../src/utils/api/spc-watch-api.ts';
import { fetchWpcSurfaceAnalysis } from '../src/utils/api/wpc-api.ts';
import { fetchMetar, listMetarTimestamps } from '../src/utils/api/metar-client.ts';
import { fetchStationTvs } from '../src/utils/api/tvs-api.ts';
import {
  generateEndpointName,
  getSavedEndpoints,
  probeEndpoint,
  removeEndpoint,
  saveEndpoint,
  touchEndpoint,
} from '../src/utils/api/endpoint-cache.ts';
import { json, stubFetch } from './helpers/fetchStub.mjs';

// Browser-side API clients: SPC watch details, the WPC surface analysis, METAR hours, TVS detections and
// the saved data-server list. Each keeps a module-wide cache, so tests use their own watch numbers and hours.

// --- SPC watch details ------------------------------------------------------------------------

const WATCH_TEXT = `
WT 0612

Tornado Watch Probabilities for WT 0612
NWS Storm Prediction Center Norman OK
1210 PM CDT Tue May 6 2026

PROBABILITY TABLE:
PROB OF 2 OR MORE TORNADOES               : 70%
PROB OF 1 OR MORE STRONG /EF2-EF5/ TORNADOES : 50%
PROB OF 10 OR MORE SEVERE WIND EVENTS     : 30%
PROB OF 1 OR MORE WIND EVENTS >= 65 KNOTS  : 20%
PROB OF 10 OR MORE SEVERE HAIL EVENTS     : 60%
PROB OF 1 OR MORE HAIL EVENTS >= 2 INCHES : 50%
PROB OF 6 OR MORE COMBINED SEVERE HAIL/WIND EVENTS : >95%
PROB OF SOMETHING UNKNOWN : 10%

&&

ATTRIBUTE TABLE:
MAX HAIL /INCHES/                          : 2.5
MAX WIND GUSTS SURFACE /KNOTS/             : 60
MAX TOPS /X 100 FEET/                      : 500
MEAN STORM MOTION VECTOR /DEGREES AND KNOTS/ : 24035
PARTICULARLY DANGEROUS SITUATION           : YES

$$
`;

test('spc watch: the probability and attribute tables are read from the watch text', async () => {
  const calls = stubFetch(() => new Response(WATCH_TEXT));
  const details = await fetchSPCWatchDetails(612);
  assert.equal(calls[0].url, 'https://www.spc.noaa.gov/products/watch/wwp0612.txt');
  assert.equal(details.type, 'Tornado');
  assert.equal(details.watchNumber, 612);
  assert.ok(!details.metadataLines.includes('WT 0612'));
  assert.deepEqual(details.probabilities, {
    twoOrMoreTornadoes: '70%',
    strongTornadoes: '50%',
    tenOrMoreSevereWindEvents: '30%',
    windEvents65KnotsOrMore: '20%',
    tenOrMoreSevereHailEvents: '60%',
    hailEvents2InchesOrMore: '50%',
    sixOrMoreCombinedSevereHailWindEvents: '>95%',
  });
  assert.deepEqual(details.attributes, {
    maxHailInches: 2.5,
    maxWindGustKnots: 60,
    maxTopsHundredsFeet: 500,
    meanStormMotionVector: '24035',
    particularlyDangerousSituation: true,
  });
  assert.equal(getCachedSPCWatchDetails(612), details);
  assert.equal(await fetchSPCWatchDetails(612), details);
  assert.equal(calls.length, 1, 'a second ask is answered from the cache');
});

test('spc watch: bad numbers are refused, missing and empty watches cached as none, and failures not cached', async () => {
  const calls = stubFetch(() => new Response('', { status: 404 }));
  for (const number of [0, -1, 10000, 1.5, Number.NaN]) assert.equal(await fetchSPCWatchDetails(number), null);
  assert.equal(calls.length, 0);

  assert.equal(await fetchSPCWatchDetails(613), null);
  assert.equal(getCachedSPCWatchDetails(613), null);
  stubFetch(() => new Response('   \n'));
  assert.equal(await fetchSPCWatchDetails(614), null);

  stubFetch(() => new Response('busy', { status: 503, statusText: 'Service Unavailable' }));
  await assert.rejects(fetchSPCWatchDetails(615), /503/);
  assert.equal(getCachedSPCWatchDetails(615), undefined);
  const text = WATCH_TEXT.replace('Tornado Watch', 'Severe Thunderstorm Watch').replace('YES', 'NO');
  stubFetch(() => new Response(text));
  const details = await fetchSPCWatchDetails(615);
  assert.equal(details.type, 'Severe Thunderstorm');
  assert.equal(details.attributes.particularlyDangerousSituation, false);
});

test('spc watch: asks for one watch made at once share one request', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const calls = stubFetch(async () => { await gate; return new Response(WATCH_TEXT); });
  const asks = [fetchSPCWatchDetails(616), fetchSPCWatchDetails(616), fetchSPCWatchDetails(616)];
  release();
  const [a, b, c] = await Promise.all(asks);
  assert.equal(calls.length, 1);
  assert.equal(a, b);
  assert.equal(b, c);
});

// --- WPC surface analysis ---------------------------------------------------------------------

const CODSUS = `CODED SURFACE FRONTAL POSITIONS (0.1 DEGREE)
NWS WEATHER PREDICTION CENTER COLLEGE PARK MD
VALID 120112Z
HIGHS 1030 4011234
LOWS 998 3500971
COLD 3500971 3300950
$$`;

test('wpc surface analysis: the bulletin nearest the asked time is read once and stamped with its time', async t => {
  t.mock.method(console, 'error', () => {});
  const list = {
    '@graph': [
      { id: 'old', wmoCollectiveId: 'ASUS02', issuanceTime: '2026-12-01T06:00:00Z' },
      { id: 'near', wmoCollectiveId: 'ASUS02', issuanceTime: '2026-12-01T12:00:00Z' },
      { id: 'whole-degree', wmoCollectiveId: 'ASUS01', issuanceTime: '2026-12-01T12:05:00Z' },
      { id: 'broken', wmoCollectiveId: 'ASUS02', issuanceTime: 'not a time' },
    ],
  };
  const calls = stubFetch(url => (url.endsWith('/types/COD') ? json(list) : json({ productText: CODSUS })));
  const chart = await fetchWpcSurfaceAnalysis('20261201-130000');
  assert.equal(chart.type, 'FeatureCollection');
  assert.deepEqual(chart.features.map(f => f.properties.type), ['HIGH', 'LOW', 'COLD']);
  assert.ok(chart.features.every(feature => feature.properties.issued === '2026-12-01T12:00:00.000Z'));
  assert.deepEqual(calls.map(c => c.url), ['https://api.weather.gov/products/types/COD', 'https://api.weather.gov/products/near']);

  await fetchWpcSurfaceAnalysis('20261201-110000');
  assert.equal(calls.length, 2, 'the list and the chart are reused');
});

test('wpc surface analysis: a failure is an empty collection', async t => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60_000 });
  stubFetch(() => new Response('', { status: 500, statusText: 'Server Error' }));
  assert.deepEqual(await fetchWpcSurfaceAnalysis(), { type: 'FeatureCollection', features: [] });
});

// --- METAR and TVS clients --------------------------------------------------------------------

test('metar client: the last 24 whole hours are offered, and an hour is asked of the site once', async () => {
  const stamps = listMetarTimestamps(Date.UTC(2026, 11, 1, 12, 30));
  assert.equal(stamps.length, 24);
  assert.equal(stamps.at(-1), '20261201-120000');
  const calls = stubFetch(() => json([{ station: 'KOKC' }]));
  const first = await fetchMetar('20261201-120000');
  assert.deepEqual(first, { type: 'metar', timestamp: '20261201-120000', data: [{ station: 'KOKC' }] });
  await fetchMetar('20261201-120000');
  assert.deepEqual(calls.map(c => c.url), ['/api/metar?time=2026-12-01T12%3A00%3A00Z']);
  await assert.rejects(fetchMetar('not-a-stamp'), /Invalid METAR timestamp/);
});

test('metar client: a failed hour is asked again next time', async () => {
  stubFetch(() => new Response('', { status: 502 }));
  await assert.rejects(fetchMetar('20261201-110000'), /502/);
  const calls = stubFetch(() => json([]));
  assert.deepEqual((await fetchMetar('20261201-110000')).data, []);
  assert.equal(calls.length, 1);
});

test('tvs client: the station id is encoded into the site\'s route and failures throw', async () => {
  const calls = stubFetch(() => json({ detections: [{ kind: 'TVS' }] }));
  assert.deepEqual(await fetchStationTvs('KTLX'), [{ kind: 'TVS' }]);
  await fetchStationTvs('../x');
  assert.deepEqual(calls.map(c => c.url), ['/api/nexrad/tvs/KTLX', '/api/nexrad/tvs/..%2Fx']);
  stubFetch(() => new Response('', { status: 404 }));
  await assert.rejects(fetchStationTvs('ZZZZ'), /TVS 404/);
});

// --- Saved data servers -----------------------------------------------------------------------

class MemoryStorage {
  constructor() { this.items = new Map(); this.full = false; }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) {
    if (this.full) throw new DOMException('quota exceeded', 'QuotaExceededError');
    this.items.set(key, String(value));
  }
  removeItem(key) { this.items.delete(key); }
}

let storage;
beforeEach(() => {
  storage = new MemoryStorage();
  globalThis.window = globalThis;
  globalThis.localStorage = storage;
});
afterEach(() => {
  delete globalThis.window;
  delete globalThis.localStorage;
});

test('saved servers: saving adds to the front, keeps ten, and saving a known URL renames it', () => {
  for (let i = 0; i < 12; i += 1) saveEndpoint({ name: `Server ${i}`, apiUrl: `https://core${i}.example` });
  const saved = getSavedEndpoints();
  assert.equal(saved.length, 10);
  assert.equal(saved[0].apiUrl, 'https://core11.example');
  assert.ok(saved.every(entry => entry.id && entry.lastUsed));

  const renamed = saveEndpoint({ name: 'Renamed', apiUrl: 'https://core5.example' });
  assert.equal(renamed.id, saved.find(e => e.apiUrl === 'https://core5.example').id);
  assert.equal(getSavedEndpoints().length, 10);
  assert.equal(getSavedEndpoints().find(e => e.id === renamed.id).name, 'Renamed');

  removeEndpoint(renamed.id);
  assert.equal(getSavedEndpoints().some(e => e.id === renamed.id), false);
});

test('saved servers: stored junk is ignored, and old fields are dropped', () => {
  storage.setItem('edgewarn-saved-endpoints', '{not json');
  assert.deepEqual(getSavedEndpoints(), []);
  storage.setItem('edgewarn-saved-endpoints', JSON.stringify([
    { id: 'a', name: 'A', apiUrl: 'https://a.example', lastUsed: 1, ewmrsUrl: 'https://old.example' },
    { id: 'b', name: 'B', apiUrl: 42 },
    null,
  ]));
  assert.deepEqual(getSavedEndpoints(), [{ id: 'a', name: 'A', apiUrl: 'https://a.example', lastUsed: 1 }]);
  delete globalThis.window;
  assert.deepEqual(getSavedEndpoints(), [], 'nothing on the server');
});

test('saved servers: touching a server updates its time and remembers it for autofill', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  saveEndpoint({ name: 'A', apiUrl: 'https://a.example' });
  t.mock.timers.tick(5000);
  touchEndpoint('https://a.example');
  assert.equal(getSavedEndpoints()[0].lastUsed, 6000);
  assert.deepEqual(JSON.parse(storage.getItem('edgewarn-last-endpoint')), { apiUrl: 'https://a.example' });
  touchEndpoint('https://unknown.example');
  assert.deepEqual(JSON.parse(storage.getItem('edgewarn-last-endpoint')), { apiUrl: 'https://unknown.example' });
});

test('saved servers: a full or blocked localStorage does not break saving, it only goes unremembered', () => {
  // A throw here used to reach the caller, which then treated the data server as offline.
  saveEndpoint({ name: 'A', apiUrl: 'https://a.example' });
  storage.full = true;
  const saved = saveEndpoint({ name: 'B', apiUrl: 'https://b.example' });
  assert.equal(saved.apiUrl, 'https://b.example');
  assert.doesNotThrow(() => touchEndpoint('https://a.example'));
  assert.doesNotThrow(() => removeEndpoint(getSavedEndpoints()[0].id));
  assert.deepEqual(getSavedEndpoints().map(e => e.apiUrl), ['https://a.example'], 'the stored list is unchanged');
});

test('saved servers: names come from the host, with the port for local servers', () => {
  assert.equal(generateEndpointName('https://core.edgewarn.org/api'), 'core');
  assert.equal(generateEndpointName('http://localhost:8000'), 'Local (8000)');
  assert.equal(generateEndpointName('http://127.0.0.1'), 'Local (80)');
  assert.equal(generateEndpointName('not a url'), 'Custom Endpoint');
});

test('saved servers: a probe times the health check and answers null on an error or no answer', async t => {
  const calls = stubFetch(() => new Response('ok'));
  assert.equal(typeof await probeEndpoint('https://core.example/'), 'number');
  assert.match(calls[0].url, /^https:\/\/core\.example\/[^/]/);
  stubFetch(() => new Response('', { status: 503 }));
  assert.equal(await probeEndpoint('https://core.example'), null);
  stubFetch(() => { throw new TypeError('fetch failed'); });
  assert.equal(await probeEndpoint('https://core.example'), null);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  stubFetch((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))));
  const pending = probeEndpoint('https://slow.example');
  t.mock.timers.tick(8000);
  assert.equal(await pending, null);
});
