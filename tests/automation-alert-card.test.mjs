import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test, { beforeEach } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { normalizeAlertGeometry } from '@edgewarn/web-utils/alerts';
import { buildAzimuthLut, NEXRAD_FOLD_COLOR, NEXRAD_MOMENT_OF, NEXRAD_SITES } from '@edgewarn/web-utils/nexrad';

import { buildAlertCard, inkFor, wallClock, whenLine } from '../src/components/Automation/alerts/model.ts';
import { ALERT_CARD_COLORS, ALERT_CARD_LAYOUT } from '../src/components/Automation/alerts/cardLayout.ts';
import { drawAlertCard, layoutAlertCard } from '../src/components/Automation/alerts/drawAlertCard.ts';
import { boundsOf, fitCamera, markerAt, project } from '../src/components/Automation/shared/camera.ts';
import { ALERT_LAYERS_BY_EVENT, ALERT_RADAR_LAYERS, alertLayersFor } from '../src/config/automationAlertLayers.ts';
import { ALERT_RATE_LIMIT } from '../src/config/automation.ts';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { colormapColor } from '../src/components/Map/layers/mrms/mrmsColor.ts';
import { resolveProductColormap } from '../src/components/Map/utils/colormapResolution.ts';
import { getNexradValueRange, resolveNexradColormap } from '../src/components/Map/layers/nexrad/nexradProducts.ts';
import { mapValueToRgba } from '@edgewarn/web-utils/colormap';
import { parseAlertCardParams } from '../src/server/automation/alerts/params.ts';
import { AlertNotFoundError } from '../src/server/automation/alerts/loadAlert.ts';
import { paintMrms } from '../src/server/automation/alerts/mrmsWindow.ts';
import { paintNexrad } from '../src/server/automation/alerts/nexradWindow.ts';
import { rankNexradStations } from '../src/server/automation/alerts/nexradStation.ts';
import { CARD_COLORMAPS } from '../src/server/automation/alerts/radarImage.ts';
import { createAlertServer } from '../src/server/automation/alerts/serveAlert.ts';
import { UpstreamError } from '../src/server/automation/http.ts';
import { rateLimit, resetRateLimit } from '../src/server/automation/rateLimit.ts';
import { issueToken } from '../src/server/automation/authToken.ts';
import { env } from '../src/server/automation/canvasEnv.ts';

const FIXTURES = new URL('./fixtures/automation/alerts/', import.meta.url);
const fixture = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), 'utf8'));
const card = (name) => {
  const { now, feature } = fixture(name);
  return buildAlertCard(feature, Date.parse(now));
};

/* ── The model ─────────────────────────────────────────────────────────── */

test('a tornado warning reads like the Severe sign', () => {
  assert.deepEqual(card('tornado-warning'), {
    title: 'Tornado Warning', band: null, lead: null, when: 'Until 4:45 PM',
    action: 'Go to a basement or an interior room on the lowest floor now.',
    hazard: 'Tornado. Radar-indicated rotation.', areas: 'Westchester, NY', issued: 'NWS Upton NY at 4:12 PM',
    field: '#ff0000', ink: '#000000', edge: '#ff0000',
  });
});

test('a tornado emergency gets the band and the lead', () => {
  const model = card('tornado-emergency');
  assert.equal(model.title, 'Tornado emergency');
  assert.equal(model.band, 'Take cover now');
  assert.equal(model.lead, 'A confirmed tornado is near you.');
  assert.equal(model.issued, 'NWS Upton NY at 4:21 PM');
});

test('a severe thunderstorm names its wind and hail', () => {
  const model = card('severe-thunderstorm');
  assert.equal(model.hazard, 'Up to 60 mph winds and 1.00 inch hail.');
  assert.equal(model.action, 'Move indoors, away from windows.');
  assert.equal(model.areas, 'Westchester, NY; Rockland, NY; Bergen, NJ');
  assert.deepEqual([model.field, model.ink], ['#ffa500', '#000000']);
});

test('a flash flood keeps its dark field, white ink and the Severe page edge', () => {
  const model = card('flash-flood');
  assert.deepEqual([model.field, model.ink, model.edge], ['#8b0000', '#ffffff', '#d9534f']);
  assert.equal(model.action, 'Move to higher ground. Never drive through flooded roads.');
});

test('a winter storm takes its action from the instruction, sentence-cased', () => {
  const model = card('winter-storm');
  assert.equal(model.action, 'Travel could be very difficult. If you must travel, keep an extra flashlight, food, and water in your vehicle in case of an emergency.');
  assert.equal(model.when, 'Wed 7 PM to Thu 1 PM');
  assert.equal(model.hazard, null);
  assert.equal(model.field, '#ff69b4');
});

test('a tornado watch keeps its own copy and the SPC as sender', () => {
  const model = card('tornado-watch');
  assert.equal(model.action, 'Tornadoes are possible. Know where you’d shelter and keep alerts on.');
  assert.equal(model.issued, 'NWS Storm Prediction Center at 1:55 PM');
  assert.equal(model.when, 'Until 10 PM');
  assert.deepEqual([model.field, model.ink], ['#ffff00', '#000000']);
});

/* Official colours and ink: the card and the Severe page must not drift. */
const severeCss = readFileSync(new URL('../src/components/Dashboard/extreme-weather/severe.module.css', import.meta.url), 'utf8');
const token = (name) => severeCss.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1].toLowerCase();

test('inkFor gives the Severe page ink for its seven events', () => {
  for (const key of ['tor', 'svr', 'ffw', 'toa', 'sva', 'ffa', 'sps']) {
    assert.equal(inkFor(token(`--sv-nws-${key}`)), token(`--sv-nws-${key}-ink`), key);
  }
  assert.equal(ALERT_CARD_COLORS.flashFloodEdge, token('--sv-nws-ffw-edge'));
});

/* ── When ──────────────────────────────────────────────────────────────── */

const NOW = Date.parse('2026-06-02T20:14:00Z'); // Tue 4:14 PM EDT
const props = (extra) => ({ sent: '2026-06-02T16:12:00-04:00', onset: '2026-06-02T16:12:00-04:00', effective: '2026-06-02T16:12:00-04:00', ...extra });

test('wallClock reads the time in the offset the NWS wrote', () => {
  assert.deepEqual(wallClock('2026-06-02T16:45:00-04:00'), { day: 'Tue', dayKey: '2026-06-02', time: '4:45 PM' });
  assert.deepEqual(wallClock('2026-06-03T00:00:00Z'), { day: 'Wed', dayKey: '2026-06-03', time: '12 AM' });
  assert.equal(wallClock('2026-06-02T16:45:00'), null, 'no offset, no wall clock');
  assert.equal(wallClock(null), null);
});

test('whenLine: same day, next day, starts later, missing end', () => {
  assert.equal(whenLine(props({ ends: '2026-06-02T16:45:00-04:00' }), NOW), 'Until 4:45 PM');
  assert.equal(whenLine(props({ ends: '2026-06-03T01:00:00-04:00' }), NOW), 'Until Wed 1 AM');
  assert.equal(whenLine(props({ onset: '2026-06-02T19:00:00-04:00', ends: '2026-06-02T23:00:00-04:00' }), NOW), '7 PM to 11 PM');
  assert.equal(whenLine(props({ onset: '2026-06-03T19:00:00-04:00', ends: '2026-06-04T13:00:00-04:00' }), NOW), 'Wed 7 PM to Thu 1 PM');
  assert.equal(whenLine(props({ ends: null, expires: '2026-06-02T17:00:00-04:00' }), NOW), 'Until 5 PM');
  assert.equal(whenLine(props({ ends: null, expires: null }), NOW), 'Until further notice');
});

/* ── Layers ────────────────────────────────────────────────────────────── */

test('every MRMS layer is a catalog product that is available; every NEXRAD layer has a Level II moment', () => {
  for (const [name, layer] of Object.entries(ALERT_RADAR_LAYERS)) {
    if (layer.source === 'mrms') {
      const product = getMrmsProduct(layer.product);
      assert.ok(product?.available, `${name}: ${layer.product}`);
      assert.equal(product.id, layer.product, `${name} uses the S3 name`);
    } else {
      assert.ok(NEXRAD_MOMENT_OF[layer.product], `${name}: ${layer.product}`);
    }
  }
});

test('every list starts with comprefqc and names only known layers', () => {
  for (const [event, list] of Object.entries(ALERT_LAYERS_BY_EVENT)) {
    assert.equal(list[0], 'comprefqc', event);
    for (const name of list) assert.ok(ALERT_RADAR_LAYERS[name], `${event}: ${name}`);
  }
});

test('alertLayersFor: emergencies use their warning list, unknown events get composite reflectivity', () => {
  const emergency = fixture('tornado-emergency').feature.properties.event;
  assert.ok(alertLayersFor(emergency).includes('nexradcc'));
  assert.deepEqual(alertLayersFor('Dense Fog Advisory'), ['comprefqc']);
  assert.ok(!alertLayersFor('Tornado Watch').some((name) => name.startsWith('nexrad')), 'watches get no NEXRAD layer');
});

/* ── Query ─────────────────────────────────────────────────────────────── */

const parse = (query) => parseAlertCardParams(new URLSearchParams(query));

test('parseAlertCardParams: defaults', () => {
  assert.deepEqual(parse(''), { id: null, point: { lat: 41, lon: -73.8 }, layer: 'comprefqc', station: null, download: false, issues: [] });
  const byUrl = parse('id=https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.4b6e01.001.1&download=1');
  assert.equal(byUrl.id, 'urn:oid:2.49.0.1.840.0.4b6e01.001.1');
  assert.equal(byUrl.download, true);
});

test('parseAlertCardParams: a lower-case station is accepted for a NEXRAD layer', () => {
  const parsed = parse('layer=nexradvel&station=kokx');
  assert.deepEqual([parsed.station, parsed.issues], ['KOKX', []]);
});

test('parseAlertCardParams: every problem is listed at once', () => {
  assert.equal(parse('location=Edgemont').issues.length, 1);
  assert.equal(parse('layer=radar').issues.length, 1);
  assert.equal(parse('layer=nexradref&station=KXYZ').issues.length, 1);
  assert.match(parse('layer=lowest&station=KOKX').issues[0], /NEXRAD layer/);
  assert.match(parse('id=12345').issues[0], /NWS alert id/);
  assert.equal(parse('id=bad&location=x&layer=radar&station=KXYZ').issues.length, 4);
});

/* ── The route, with its sources stubbed ───────────────────────────────── */

beforeEach(resetRateLimit);

const TEST_KEY = 'test-automation-key-0123456789-abcdefghijklmnop';
process.env.AUTOMATION_AUTH_KEY = TEST_KEY;

const TORNADO = fixture('tornado-warning');
const TORNADO_NOW = Date.parse(TORNADO.now);
const loaded = (feature) => ({ feature, geometry: normalizeAlertGeometry(feature) });
const sweep = (endedMs) => ({ field: {}, angle: 0.48, endedAt: new Date(endedMs).toISOString(), volumeId: '20260602-201000' });

function server(overrides = {}) {
  const calls = { load: 0, render: 0, sweeps: [], frames: [] };
  const serve = createAlertServer({
    now: () => TORNADO_NOW,
    loadAlert: async () => { calls.load++; return loaded(TORNADO.feature); },
    readSweep: async (site) => { calls.sweeps.push(site); return sweep(TORNADO_NOW - 60_000); },
    listMrmsFrame: async (product) => { calls.frames.push(product); return '20260602-201400'; },
    render: async () => { calls.render++; return Buffer.from('jpeg'); },
    ...overrides,
  });
  // The token check reads the real clock, not `now`, so each request gets a token valid now unless it names one.
  const url = (query, token) => `https://edgewarn.test/automation/alerts?${[query, token && `auth_token=${token}`].filter(Boolean).join('&')}`;
  return {
    serve: (query, format = 'post', token = issueToken(TEST_KEY, Date.now()).token) => serve(new Request(url(query, token)), format),
    calls,
  };
}

test('400 lists every issue and loads nothing', async () => {
  const { serve, calls } = server();
  const response = await serve('location=x&layer=radar');
  assert.equal(response.status, 400);
  assert.equal((await response.json()).issues.length, 2);
  assert.equal(calls.load, 0);
});

test('404 none when nothing is in force; 404 not_found for an id the NWS does not know', async () => {
  const none = server({ loadAlert: async () => null });
  const response = await none.serve('');
  assert.equal(response.status, 404);
  assert.equal((await response.json()).status, 'none');
  const unknown = server({ loadAlert: async () => { throw new AlertNotFoundError('x'); } });
  assert.equal((await (await unknown.serve('id=urn:oid:2.49.0.1.840.0.abc.001.1')).json()).status, 'not_found');
});

test('422 lists the layers the alert allows', async () => {
  const watch = fixture('tornado-watch').feature;
  const { serve } = server({ loadAlert: async () => ({ feature: watch, geometry: null }) });
  const response = await serve('layer=nexradvel');
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.equal(body.status, 'layer_not_allowed');
  assert.deepEqual(body.allowed, ['comprefqc', 'lowest', 'echotop18', 'lightning30']);
});

test('422 station_out_of_range for a named radar that does not reach the area', async () => {
  const { serve, calls } = server();
  const response = await serve('layer=nexradvel&station=KTLX');
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { status: 'station_out_of_range', error: 'KTLX does not reach the whole alert area.', station: 'KTLX', rangeKm: 300 });
  assert.deepEqual(calls.sweeps, []);
});

test('the first ranked station with no recent volume is passed over for the second; the filename carries it', async () => {
  const ranked = rankNexradStations(normalizeAlertGeometry(TORNADO.feature), NEXRAD_SITES).map((choice) => choice.site.id);
  const { serve, calls } = server({
    readSweep: async (site) => { calls.sweeps.push(site); return site === ranked[0] ? null : sweep(TORNADO_NOW - 60_000); },
  });
  const response = await serve('layer=nexradvel&download=1');
  assert.equal(response.status, 200);
  assert.deepEqual(calls.sweeps, ranked.slice(0, 2));
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('x-edgewarn-layer'), 'nexradvel');
  assert.equal(response.headers.get('x-edgewarn-fallback'), null);
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="edgewarn-alert-tornado-warning-nexradvel-${ranked[1].toLowerCase()}-20260602-2013.jpg"`);
});

test('a sweep older than 15 minutes does not count for an alert in force', async () => {
  const { serve, calls } = server({ readSweep: async (site) => { calls.sweeps.push(site); return sweep(TORNADO_NOW - 20 * 60_000); } });
  const response = await serve('layer=nexradref');
  assert.equal(response.headers.get('x-edgewarn-fallback'), 'no_station');
  assert.equal(calls.sweeps.length, 3);
});

test('inline by default; the story names itself; a repeat is served from the cache', async () => {
  const { serve, calls } = server();
  const post = await serve('');
  assert.equal(post.headers.get('content-disposition'), 'inline; filename="edgewarn-alert-tornado-warning-comprefqc-20260602-2014.jpg"');
  assert.equal(post.headers.get('x-edgewarn-layer'), 'comprefqc');
  const story = await serve('', 'story');
  assert.match(story.headers.get('content-disposition'), /-story\.jpg"$/);
  await serve('');
  assert.equal(calls.render, 2, 'the second post came from the cache');
});

test('fallback: an empty ranking renders comprefqc and says so', async () => {
  // Wider than any radar can cover from 230 km.
  const huge = { type: 'MultiPolygon', coordinates: [[[[-80, 38], [-70, 38], [-70, 45], [-80, 45], [-80, 38]]]] };
  const { serve, calls } = server({ loadAlert: async () => ({ feature: TORNADO.feature, geometry: huge }) });
  const response = await serve('layer=nexradvel');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-edgewarn-layer'), 'comprefqc');
  assert.equal(response.headers.get('x-edgewarn-fallback'), 'no_station');
  assert.match(response.headers.get('content-disposition'), /-comprefqc-/);
  assert.deepEqual(calls.sweeps, []);
  assert.deepEqual(calls.frames, ['MergedReflectivityQCComposite_00.50']);
});

test('fallback: candidates that all lack a volume render comprefqc', async () => {
  const { serve, calls } = server({ readSweep: async (site) => { calls.sweeps.push(site); return null; } });
  const response = await serve('layer=nexradref');
  assert.equal(response.headers.get('x-edgewarn-fallback'), 'no_station');
  assert.equal(calls.sweeps.length, 3);
});

test('a named station with no volume is 502, not a fallback', async () => {
  const { serve, calls } = server({ readSweep: async () => null });
  const response = await serve('layer=nexradvel&station=KOKX');
  assert.equal(response.status, 502);
  assert.equal((await response.json()).source, 'NEXRAD listing');
  assert.equal(calls.render, 0);
});

test('an MRMS listing failure is 502 naming it; nothing is drawn', async () => {
  const { serve, calls } = server({ listMrmsFrame: async () => { throw new UpstreamError('MRMS listing'); } });
  const response = await serve('');
  assert.equal(response.status, 502);
  assert.equal((await response.json()).source, 'MRMS listing');
  assert.equal(calls.render, 0);
});

test('the alert route has a rate limit of its own', () => {
  const limit = { ...ALERT_RATE_LIMIT, max: 1 };
  const request = new Request('https://edgewarn.test/', { headers: { 'x-forwarded-for': '9.9.9.9' } });
  assert.equal(rateLimit(request, limit, 1000), null);
  assert.equal(rateLimit(request, limit, 1001).status, 429);
  assert.equal(rateLimit(request, { max: 1, windowMs: 60_000 }, 1002), null, 'the daily card counts separately');
});

test('no token: 401, and nothing is loaded', async () => {
  const { serve, calls } = server();
  const response = await serve('', 'post', null);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual([calls.load, calls.render, calls.frames.length], [0, 0, 0]);
});

test('a bad query is 400 before the token is looked at, and does not count against it', async () => {
  const { serve } = server();
  assert.equal((await serve('layer=radar', 'post', null)).status, 400, 'no token');
  const { token } = issueToken(TEST_KEY, Date.now());
  for (let i = 0; i < 10; i++) assert.equal((await serve('layer=radar', 'post', token)).status, 400);
  for (let i = 0; i < 10; i++) assert.equal((await serve('', 'post', token)).status, 200, `use ${i + 1}`);
});

test('one token: the post, the post again and the story; all 401 after 180 s', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { serve, calls } = server();
  const { token } = issueToken(TEST_KEY, Date.now());
  const asks = [['', 'post'], ['', 'post'], ['', 'story']];
  for (const [query, format] of asks) assert.equal((await serve(query, format, token)).status, 200, format);
  assert.equal(calls.render, 2, 'the repeated post came from the cache');

  t.mock.timers.tick(180_000);
  for (const [query, format] of asks) assert.equal((await serve(query, format, token)).status, 401, `${format} after 180 s`);
});

test('an upstream failure is 502, and the same token works for the next request', async () => {
  let fail = true;
  const { serve } = server({
    listMrmsFrame: async () => {
      if (fail) { fail = false; throw new UpstreamError('MRMS listing'); }
      return '20260602-201400';
    },
  });
  const { token } = issueToken(TEST_KEY, Date.now());
  assert.equal((await serve('', 'post', token)).status, 502);
  assert.equal((await serve('', 'post', token)).status, 200);
});

test('the eleventh request in a minute on one token is 429', async () => {
  const { serve } = server();
  const { token } = issueToken(TEST_KEY, Date.now());
  for (let i = 0; i < 10; i++) assert.equal((await serve('', i % 2 ? 'story' : 'post', token)).status, 200);
  const limited = await serve('', 'post', token);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

/* ── Camera ────────────────────────────────────────────────────────────── */

const SIZE = { width: 476, height: 260 };
const OPTIONS = { padding: ALERT_CARD_LAYOUT.map.padding, maxZoom: ALERT_CARD_LAYOUT.map.maxZoom };

test('fitCamera: a small polygon stops at maxZoom', () => {
  const camera = fitCamera({ west: -73.81, south: 40.99, east: -73.8, north: 41 }, SIZE, OPTIONS);
  assert.equal(camera.zoom, 9);
});

test('fitCamera: a large polygon fits with 10 % padding', () => {
  const bounds = { west: -76, south: 39, east: -71, north: 43 };
  const camera = fitCamera(bounds, SIZE, OPTIONS);
  assert.ok(camera.zoom < 9);
  const nw = project(camera, SIZE, bounds.west, bounds.north);
  const se = project(camera, SIZE, bounds.east, bounds.south);
  const margins = [nw.x / SIZE.width, nw.y / SIZE.height, 1 - se.x / SIZE.width, 1 - se.y / SIZE.height];
  assert.ok(margins.every((margin) => margin >= 0.1 - 1e-9), margins.join(', '));
  assert.ok(Math.abs(Math.min(...margins) - 0.1) < 1e-9, 'the tighter axis touches the padding');
});

test('the school dot is drawn only inside the window', () => {
  const camera = fitCamera(boundsOf(normalizeAlertGeometry(TORNADO.feature)), SIZE, OPTIONS);
  assert.ok(markerAt(camera, SIZE, { lat: 41, lon: -73.8 }));
  assert.equal(markerAt(camera, SIZE, { lat: 35.3, lon: -97.3 }), null);
});

/* ── Radar colouring ───────────────────────────────────────────────────── */

// About 4.4° of longitude by 2° of latitude round (40, -100).
const VIEW = { camera: { center: [-100, 40], zoom: 4 }, size: { width: 100, height: 60 }, scale: 2 };
const pixel = (rgba, view, lon, lat) => {
  const at = project(view.camera, view.size, lon, lat);
  assert.ok(at.x >= 0 && at.x < view.size.width && at.y >= 0 && at.y < view.size.height, `${lon}, ${lat} is outside the window`);
  const width = view.size.width * view.scale;
  const index = (Math.floor(at.y * view.scale) * width + Math.floor(at.x * view.scale)) * 4;
  return [...rgba.slice(index, index + 4)];
};

test('MRMS: values under hideBelow stay transparent; the rest take the colormap at the card opacity', () => {
  const product = getMrmsProduct('MergedReflectivityQCComposite_00.50');
  const colormap = resolveProductColormap(product.id, CARD_COLORMAPS);
  const cols = 400;
  const rows = 200;
  const values = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) values[r * cols + c] = c < cols / 2 ? product.hideBelow - 5 : 45;
  values.fill(NaN, 0, cols * 20); // the northern rows have no data
  const crop = { lon0: -102, lat0: 41, di: 0.01, dj: 0.01, cols, rows, values };
  const rgba = paintMrms(crop, product, colormap, VIEW);
  assert.deepEqual(pixel(rgba, VIEW, -100.5, 40), [0, 0, 0, 0], 'hidden');
  assert.deepEqual(pixel(rgba, VIEW, -100.5, 40.9), [0, 0, 0, 0], 'no data');
  const [r, g, b, a] = colormapColor(colormap, 45);
  assert.deepEqual(pixel(rgba, VIEW, -99.5, 40), [...Uint8ClampedArray.of(r, g, b, a * ALERT_CARD_LAYOUT.map.radarOpacity)]);
});

/** A full sweep round the site: no data to 10 km, folded to 20 km, then one value, out to 100 km. */
function sweepField(valueCode) {
  const rows = 360;
  const gates = 100;
  const data = new Uint8Array(rows * gates);
  for (let row = 0; row < rows; row++) for (let gate = 0; gate < gates; gate++) data[row * gates + gate] = gate < 10 ? 0 : gate < 20 ? 1 : valueCode;
  const azimuths = Float32Array.from({ length: rows }, (_, i) => i + 0.5);
  return {
    moment: 'VEL', cut: 2, rows, gates, wordSize: 8, scale: 2, offset: 129, firstGateMeters: 500, gateSpacingMeters: 1000,
    data, azimuths, azimuthLut: buildAzimuthLut(azimuths, rows), elevation: 0.5, scanTimeMs: 0, complete: true, sweepAzimuth: 0,
  };
}

const SITE = { id: 'KTST', name: 'Test', lat: 40, lon: -100 };
const kmEast = (km) => -100 + km / (111.195 * Math.cos(40 * Math.PI / 180));

test('NEXRAD: no data and beyond range are transparent; folded velocity takes the fold colour; values take the colormap', () => {
  const field = sweepField(129 + 2 * 20); // 20 m/s
  const rgba = paintNexrad(field, SITE, 'VRADH', VIEW);
  assert.deepEqual(pixel(rgba, VIEW, kmEast(5), 40), [0, 0, 0, 0], 'no data');
  assert.deepEqual(pixel(rgba, VIEW, kmEast(120), 40), [0, 0, 0, 0], 'beyond range');
  const opacity = ALERT_CARD_LAYOUT.map.radarOpacity;
  const fold = NEXRAD_FOLD_COLOR.VRADH;
  assert.deepEqual(pixel(rgba, VIEW, kmEast(15), 40), [...Uint8ClampedArray.of(fold[0] * 255, fold[1] * 255, fold[2] * 255, opacity * 255)]);
  const colormap = resolveNexradColormap('VRADH', CARD_COLORMAPS);
  const [r, g, b, a] = mapValueToRgba(20, colormap, getNexradValueRange('VRADH', colormap));
  assert.deepEqual(pixel(rgba, VIEW, kmEast(50), 40), [...Uint8ClampedArray.of(r, g, b, a * opacity)]);
});

test('NEXRAD: folded gates are hidden on every product but velocity, and values at the floor are hidden', () => {
  const reflectivity = { ...sweepField(3), moment: 'REF', scale: 2, offset: 66 }; // -31.5 dBZ, under the floor
  const rgba = paintNexrad(reflectivity, SITE, 'DBZH', VIEW);
  assert.deepEqual(pixel(rgba, VIEW, kmEast(15), 40), [0, 0, 0, 0], 'folded');
  assert.deepEqual(pixel(rgba, VIEW, kmEast(50), 40), [0, 0, 0, 0], 'under the colormap floor');
});

/* ── Drawing ───────────────────────────────────────────────────────────── */

const NAMES = readdirSync(FIXTURES).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));

test('every fixture draws in both formats: text inside its boxes, the window above its minimum, nothing under 30 px', () => {
  assert.equal(NAMES.length, 6);
  const L = ALERT_CARD_LAYOUT;
  for (const name of NAMES) {
    const model = card(name);
    for (const format of ['post', 'story']) {
      const F = L[format];
      const canvas = createCanvas(L.width, F.height);
      const ctx = canvas.getContext('2d');
      const layout = layoutAlertCard(ctx, model, format, env.fontFamily);
      const runs = drawAlertCard(ctx, layout, model, { chip: 'KOKX 0.5° velocity, 4:13 PM' }, env);
      const where = `${name} ${format}`;
      assert.ok(layout.window.h >= L.map.minHeight, `${where}: window ${layout.window.h}`);
      assert.ok(runs.length >= layout.lines.length, where);
      const top = L.pad + F.safeTop;
      const bottom = F.height - L.pad - F.safeBottom;
      for (const line of layout.lines) {
        assert.ok(line.size >= L.minText, `${where}: "${line.text}" at ${line.size}`);
        ctx.font = `${line.weight} ${line.size}px ${env.fontFamily}`;
        ctx.letterSpacing = `${line.tracking * line.size}px`;
        assert.ok(ctx.measureText(line.text).width <= line.box.w + 0.5, `${where}: "${line.text}" overflows`);
        assert.ok(line.box.x >= L.pad && line.box.x + line.box.w <= L.width - L.pad, `${where}: "${line.text}" leaves the margins`);
        assert.ok(line.box.y >= top - 1e-6 && line.box.y + line.box.h <= bottom + 1e-6, `${where}: "${line.text}" leaves the safe area`);
        const overlaps = line.box.y < layout.window.y + layout.window.h && line.box.y + line.box.h > layout.window.y;
        assert.ok(!overlaps, `${where}: "${line.text}" runs into the window`);
      }
    }
  }
});

test('the title steps down to fit; a name too long for two lines takes three at the smallest size', () => {
  const ctx = createCanvas(1, 1).getContext('2d');
  const severe = layoutAlertCard(ctx, card('severe-thunderstorm'), 'post', env.fontFamily);
  assert.equal(severe.titleSize, ALERT_CARD_LAYOUT.post.titleSizes.at(-1));
  assert.deepEqual(severe.lines.filter((line) => line.size === severe.titleSize).map((line) => line.text), ['SEVERE', 'THUNDERSTORM', 'WARNING']);
  const watch = layoutAlertCard(ctx, card('tornado-watch'), 'post', env.fontFamily);
  assert.equal(watch.titleSize, ALERT_CARD_LAYOUT.post.titleSizes[0]);
});
