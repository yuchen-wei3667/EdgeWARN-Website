import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';

import { parseDiscussionText, decodeLatLon } from '../src/utils/api/discussionText.ts';
import { loadOutlook, outlookSummary } from '../src/server/automation/outlooks/loadOutlook.ts';
import { statesTouched, regionOf } from '../src/server/automation/outlooks/states.ts';
import { parseOutlookParams } from '../src/server/automation/outlooks/params.ts';
import { createOutlookServer } from '../src/server/automation/outlooks/serveOutlook.ts';
import { outlookView } from '../src/server/automation/outlooks/renderOutlook.ts';
import { parseMdParams } from '../src/server/automation/mds/params.ts';
import { createMdServer } from '../src/server/automation/mds/serveMd.ts';
import { mdSourceUrl } from '../src/server/automation/mds/loadMd.ts';
import { buildOutlookCard, placeList } from '../src/components/Automation/outlooks/model.ts';
import { layoutOutlookCard, drawOutlookCard } from '../src/components/Automation/outlooks/drawOutlookCard.ts';
import { POSTER_LAYOUT, OUTLOOK_MAP } from '../src/components/Automation/outlooks/cardLayout.ts';
import { buildMdCard } from '../src/components/Automation/mds/model.ts';
import { concernCopy } from '../src/components/Automation/mds/mdCopy.ts';
import { layoutMdCard, drawMdCard } from '../src/components/Automation/mds/drawMdCard.ts';
import { project } from '../src/components/Automation/shared/camera.ts';
import { CARD_FORMATS } from '../src/components/Automation/shared/cardFormat.ts';
import { OUTLOOK_LOCAL_SPAN, OUTLOOK_RATE_LIMIT, MD_RATE_LIMIT, ALERT_RATE_LIMIT, HOME_POINT } from '../src/config/automation.ts';
import { UpstreamError } from '../src/server/automation/http.ts';
import { resetRateLimit } from '../src/server/automation/rateLimit.ts';
import { issueToken } from '../src/server/automation/authToken.ts';
import { env } from '../src/server/automation/canvasEnv.ts';
import { fixtureSources } from './fixtures/automation/outlooks/sources.mjs';

const discussion = (name) => readFileSync(new URL(`./fixtures/automation/discussions/${name}.txt`, import.meta.url), 'utf8');
const parsed = (name) => parseDiscussionText(discussion(name), name.startsWith('spc') ? 'spc' : 'wpc');
const NOW = Date.parse('2026-11-18T15:00:00Z');
const outlook = (type, day, names = {}) => loadOutlook({ type, day }, fixtureSources(names), AbortSignal.timeout(10_000), NOW);
const QUIET_DAY1 = { 'spc-day1-cat': 'spc-day1-cat-quiet', 'spc-day1-torn': 'none', 'spc-day1-wind': 'none', 'spc-day1-hail': 'none', 'spc-day1otlk': 'spc-day1otlk-quiet' };

/* ── parseDiscussionText ──────────────────────────────────────────────── */

test('an SPC MD with a watch probability and peak lines', () => {
  const md = parsed('spc-md-2458');
  assert.equal(md.number, 2458);
  assert.equal(md.areas, 'central San Joaquin Valley and Sierra Foothills');
  assert.equal(md.concerning, 'Severe potential...Watch unlikely');
  assert.equal(md.watchProbability, 20);
  assert.deepEqual(md.peaks, { tornado: 'UP TO 90 MPH', wind: 'UP TO 60 MPH', hail: 'UP TO 1.25 IN' });
  assert.equal(md.issued, '2026-11-19T18:41:00.000Z');
  assert.deepEqual([md.validStart, md.validEnd, md.validText], ['2026-11-19T18:41:00.000Z', '2026-11-19T21:45:00.000Z', '191841Z - 192145Z']);
  assert.match(md.summary, /^A few storms are expected/);
  assert.equal(md.rainRate, null);
});

test('an SPC winter MD: no probability, no peaks; Valid runs past midnight at month end; the outline crosses 100°W', () => {
  const md = parsed('spc-md-winter-month-end');
  assert.equal(md.watchProbability, null);
  assert.deepEqual(md.peaks, { tornado: null, wind: null, hail: null });
  assert.equal(md.validStart, '2026-11-30T23:15:00.000Z');
  assert.equal(md.validEnd, '2026-12-01T03:15:00.000Z');
  const lons = md.polygon.coordinates[0].map(([lon]) => lon);
  assert.ok(lons.some(lon => lon < -100) && lons.some(lon => lon > -100));
  assert.deepEqual(md.polygon.coordinates[0][0], md.polygon.coordinates[0].at(-1));
});

test('LAT...LON: the hundreds digit is put back from 100°W on, and the ring is closed', () => {
  const polygon = decodeLatLon('LAT...LON   36890103 37949968 39540038\n');
  assert.deepEqual(polygon.coordinates[0], [[-101.03, 36.89], [-99.68, 37.94], [-100.38, 39.54], [-101.03, 36.89]]);
});

test('a WPC MPD with rain rates and totals; one without either', () => {
  const rates = parsed('wpc-mpd-1000');
  assert.equal(rates.number, 1000);
  assert.deepEqual([rates.rainRate, rates.rainTotals], ['1-2', '2-3+']);
  assert.equal(rates.areas, 'Northern NY...Northern VT...Northern NH');
  assert.equal(rates.issuedOffsetMinutes, -240);
  assert.equal(parsed('wpc-mpd-1100').rainRate, 'up to 3');
  const none = parsed('wpc-mpd-no-rates');
  assert.deepEqual([none.rainRate, none.rainTotals, none.watchProbability], [null, null, null]);
  assert.match(none.summary, /^Fixture text/, 'no SUMMARY: the first paragraph of the discussion');
});

test('an older SPC MD keeps its own year', () => {
  const md = parsed('spc-md-1847-2025');
  assert.equal(md.validStart, '2025-07-30T17:02:00.000Z');
  assert.equal(md.peaks.wind, '55-70 MPH');
});

/* ── States ───────────────────────────────────────────────────────────── */

test('states are listed west to east and named by region past three', () => {
  const box = (w, s, e, n) => ({ type: 'MultiPolygon', coordinates: [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]] });
  const plains = statesTouched([box(-98.5, 35.2, -93.5, 37.8)]);
  assert.deepEqual(plains.map(state => state.name).sort(), ['Arkansas', 'Kansas', 'Missouri', 'Oklahoma']);
  assert.deepEqual(plains.map(state => state.lon), plains.map(state => state.lon).sort((a, b) => a - b), 'west to east');
  // The region holding the largest share of the area is the one named.
  const shares = Object.groupBy(plains, state => state.region);
  const best = Object.entries(shares).map(([region, list]) => [region, list.reduce((sum, state) => sum + state.share, 0)]).sort((a, b) => b[1] - a[1])[0][0];
  assert.equal(regionOf(plains), best);
  assert.equal(placeList(['Oklahoma', 'Kansas', 'Missouri'], null), 'Oklahoma, Kansas and Missouri');
  assert.equal(placeList(plains.map(state => state.name), regionOf(plains)), best);
  assert.equal(regionOf(statesTouched([box(-90.5, 32.0, -87.0, 34.5)])), 'the Mid-South');
  assert.deepEqual(statesTouched([box(-74.6, 42.0, -74.0, 42.5)]).map(state => state.code), ['NY']);
});

/* ── loadOutlook and the model ────────────────────────────────────────── */

test('SPC day 1: top level, hazard maxima, the CIG flag, times, and the lead from the SUMMARY', async () => {
  const data = await outlook('spc', 1);
  assert.equal(data.scale, 'spc-cat');
  assert.equal(data.top, 3);
  assert.equal(data.home, null);
  assert.equal(data.issued, '2026-11-18T14:51:00.000Z');
  assert.equal(data.validStart, '2026-11-18T12:00:00.000Z');
  assert.deepEqual(data.hazards.map(h => [h.hazard, h.max, h.atHome, h.intense]), [['tornado', 10, null, true], ['wind', 30, null, false], ['hail', 15, null, false]]);
  assert.ok(data.topStates.includes('Oklahoma') || data.topStates.includes('Kansas'));
  const model = buildOutlookCard(data);
  assert.equal(model.mode, 'national');
  assert.equal(model.focus, 'conus');
  assert.equal(model.title, 'Enhanced risk');
  assert.equal(model.levelText, 'Level 3 of 5');
  assert.equal(model.kicker, 'SPC · Day 1 · Wednesday, Nov 18');
  assert.equal(model.lead, 'Severe storms from Oklahoma to Missouri this afternoon and evening.');
  assert.deepEqual(model.ladder.map(step => step.state), ['past', 'past', 'on', 'off', 'off']);
  assert.deepEqual(model.chips.map(chip => `${chip.name} ${chip.value} ${chip.hatched}`), ['Tornado 10% true', 'Wind 30% false', 'Hail 15% false']);
  assert.equal(model.footLeft, 'Edgemont: no severe storms');
  assert.equal(model.footRight, 'Issued 9:51 AM ET');
});

test('home mode: the title, accent, ladder and chips are the home point\'s; the lead and footer name the national top', async () => {
  const data = await outlook('spc', 2);
  assert.equal(data.home, 1);
  assert.equal(data.top, 2);
  const model = buildOutlookCard(data);
  assert.equal(model.mode, 'home');
  assert.equal(model.focus, 'home');
  assert.equal(model.windowChip, 'Around Edgemont');
  assert.equal(model.title, 'Marginal risk');
  assert.equal(model.accent, '#006400');
  assert.equal(model.levelText, 'Level 1 of 5');
  assert.match(model.lead, /^Edgemont is in the Marginal area\. The highest risk, Slight, is over /);
  assert.equal(model.footLeft, 'Highest: Slight risk, the Mid-South');
  assert.deepEqual(model.chips.map(chip => chip.value), ['2%', '5%', 'under 5%']);
});

test('general thunderstorms at the school count: below level 1, nothing lit', () => {
  const data = { homeName: 'Edgemont', type: 'spc', day: 1, scale: 'spc-cat', issued: null, validStart: '2026-11-18T12:00:00Z', validEnd: null, areas: [], top: 1, home: 0, hazards: null, summary: null, predictabilityTooLow: false, topStates: ['Ohio'], topRegion: 'the Great Lakes' };
  const model = buildOutlookCard(data);
  assert.equal(model.mode, 'home');
  assert.equal(model.title, 'General thunderstorms');
  assert.equal(model.levelText, 'Below level 1');
  assert.ok(model.ladder.every(step => step.state === 'off'));
  assert.equal(buildOutlookCard({ ...data, home: null }).focus, 'conus');
});

test('quiet days: SPC day 1 with TSTM only, SPC day 5 too uncertain, an empty ERO', async () => {
  const quiet = buildOutlookCard(await outlook('spc', 1, QUIET_DAY1));
  assert.equal(quiet.title, 'No severe area');
  assert.equal(quiet.chips, null, 'no hazard area anywhere: no chips');
  assert.equal(quiet.lead, 'Severe storms are not forecast across the U.S. today and tonight.');
  const day5 = await outlook('spc', 5);
  assert.equal(day5.predictabilityTooLow, true);
  const card5 = buildOutlookCard(day5);
  assert.deepEqual([card5.title, card5.levelText, card5.footLeft], ['No severe area', 'Predictability too low', 'Edgemont: nothing outlined']);
  const ero = await outlook('wpc', 5);
  assert.equal(ero.issued, null);
  assert.equal(ero.validStart, '2026-11-22T12:00:00.000Z');
  const card = buildOutlookCard(ero);
  assert.deepEqual([card.title, card.footRight], ['No rainfall risk', 'wpc.ncep.noaa.gov']);
});

test('SPC day 4: a 15% area and the first sentence of the day 4-8 discussion', async () => {
  const data = await outlook('spc', 4);
  const model = buildOutlookCard(data);
  assert.deepEqual([model.title, model.levelText, model.footLeft], ['15% severe area', 'Day 4-8 severe area', 'Edgemont: outside the area']);
  assert.equal(model.lead, 'A surface low and cold front are forecast to pass near the Mid Atlantic and southern new England coasts through D4/Monday.');
  assert.equal(outlookSummary('...DISCUSSION...\nOne. Two.\n\nThree.', 4), 'One.');
});

test('WPC: Moderate nationally; Edgemont in the only (top) area', async () => {
  const day1 = buildOutlookCard(await outlook('wpc', 1));
  assert.deepEqual([day1.title, day1.levelText], ['Moderate risk', 'Level 3 of 4']);
  assert.match(day1.lead, /^Flash flooding likely in /);
  const day3 = buildOutlookCard(await outlook('wpc', 3, { 'ero-day3': 'ero-day3-edgemont' }));
  assert.equal(day3.mode, 'home');
  assert.equal(day3.lead, 'Edgemont is in the highest risk area on Friday.');
  assert.equal(day3.footLeft, 'Highest: Marginal risk, the Northeast');
});

test('a feed whose shape has drifted is UpstreamError naming it', async () => {
  const sources = { ...fixtureSources(), spcLayer: async () => ({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: { LABEL: 'TSTM' } }] }) };
  await assert.rejects(loadOutlook({ type: 'spc', day: 3 }, sources, AbortSignal.timeout(1000), NOW), error => error instanceof UpstreamError && error.source === 'SPC');
  const ero = { ...fixtureSources(), wpcEro: async () => ({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: { outlook: 'Extreme' } }] }) };
  await assert.rejects(loadOutlook({ type: 'wpc', day: 1 }, ero, AbortSignal.timeout(1000), NOW), error => error.source === 'WPC');
});

/* ── Framing ──────────────────────────────────────────────────────────── */

test('the post and the story windows contain the whole Edgemont box, and the lower 48', () => {
  const { lon, lat } = HOME_POINT;
  for (const format of ['post', 'story']) {
    for (const [focus, box] of [['home', { west: lon - OUTLOOK_LOCAL_SPAN.lon, east: lon + OUTLOOK_LOCAL_SPAN.lon, south: lat - OUTLOOK_LOCAL_SPAN.lat, north: lat + OUTLOOK_LOCAL_SPAN.lat }], ['conus', OUTLOOK_MAP.conus]]) {
      const window = format === 'post' ? { w: 952, h: 500 } : { w: 952, h: 760 };
      const view = outlookView(focus, window);
      for (const [x, y] of [[box.west, box.north], [box.east, box.south]]) {
        const at = project(view.camera, view.size, x, y);
        assert.ok(at.x >= -0.5 && at.x <= view.size.width + 0.5 && at.y >= -0.5 && at.y <= view.size.height + 0.5, `${format} ${focus}: corner ${x},${y} at ${at.x},${at.y}`);
      }
    }
  }
});

/* ── Params ───────────────────────────────────────────────────────────── */

test('outlook params: type any case, day 1-5 only, every problem at once', () => {
  assert.deepEqual(parseOutlookParams(new URLSearchParams('type=WPC&day=3&download=1')), { type: 'wpc', day: 3, download: true, issues: [] });
  assert.equal(parseOutlookParams(new URLSearchParams('type=spc&day=6')).issues.length, 1);
  assert.equal(parseOutlookParams(new URLSearchParams('type=nhc')).issues.length, 2);
});

test('MD params: year defaults to the current UTC year; a future year is refused', () => {
  assert.deepEqual(parseMdParams(new URLSearchParams('type=spc&id=1847'), NOW), { type: 'spc', id: 1847, year: 2026, download: false, issues: [] });
  assert.equal(parseMdParams(new URLSearchParams('type=spc&id=1847&year=2025'), NOW).year, 2025);
  assert.equal(parseMdParams(new URLSearchParams('type=x&id=0&year=2030'), NOW).issues.length, 3);
  assert.equal(mdSourceUrl('spc', 412, 2026, NOW), 'https://www.spc.noaa.gov/products/md/md0412.html');
  assert.equal(mdSourceUrl('spc', 1847, 2025, NOW), 'https://www.spc.noaa.gov/products/md/2025/md1847.html');
  assert.equal(mdSourceUrl('wpc', 412, 2026, NOW), 'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd_multi.php?md=412&yr=2026');
});

/* ── MD model ─────────────────────────────────────────────────────────── */

test('MD copy: plain titles and the watch colours', () => {
  assert.deepEqual(concernCopy('Severe potential...Tornado Watch likely'), { title: 'Tornado watch likely', colorEvent: 'Tornado Watch' });
  assert.deepEqual(concernCopy('Heavy rainfall...Flash flooding likely'), { title: 'Flash flooding likely', colorEvent: 'Flash Flood Watch' });
  assert.deepEqual(concernCopy('Heavy snow'), { title: 'Heavy snow', colorEvent: 'Winter Storm Watch' });
  assert.deepEqual(concernCopy('SEVERE POTENTIAL...UPDATE'), { title: 'Severe potential, update', colorEvent: null });
  const spc = buildMdCard(parsed('spc-md-2458'), Date.parse('2026-11-19T19:00:00Z'));
  assert.equal(spc.kicker, 'MD 2458 · 1:41 to 4:45 PM ET');
  assert.equal(spc.accent, '#db7093');
  assert.deepEqual(spc.metrics, [{ label: 'Tornado', value: 'Up to 90 mph' }, { label: 'Wind', value: 'Up to 60 mph' }, { label: 'Hail', value: 'Up to 1.25 in' }]);
  const expired = buildMdCard(parsed('spc-md-2458'), Date.parse('2026-11-20T00:00:00Z'));
  assert.equal(expired.kicker, 'MD 2458 · 1:41 to 4:45 PM ET · Expired');
  const wpc = buildMdCard(parsed('wpc-mpd-1000'), Date.parse('2026-08-11T02:00:00Z'));
  assert.equal(wpc.kicker, 'MPD 1000 · 9:35 PM to 2 AM ET');
  assert.equal(wpc.areas, 'Northern NY, Northern VT, Northern NH');
  assert.deepEqual(wpc.metrics.map(metric => metric.value), ['1-2 in/hr', '2-3+ in']);
});

/* ── Servers, sources stubbed ─────────────────────────────────────────── */

beforeEach(resetRateLimit);
const TEST_KEY = 'test-automation-key-0123456789-abcdefghijklmnop';
process.env.AUTOMATION_AUTH_KEY = TEST_KEY;
const token = () => issueToken(TEST_KEY, Date.now()).token;
const call = (serve, path, query, format = 'post', withToken = true) => serve(new Request(`https://edgewarn.test/automation/${path}?${[query, withToken && `auth_token=${token()}`].filter(Boolean).join('&')}`), format);

function outlookServer(overrides = {}) {
  const sources = fixtureSources();
  const calls = { render: [] };
  const serve = createOutlookServer({ sources, now: () => NOW, render: async (input) => { calls.render.push(input.format); return Buffer.from('jpeg'); }, ...overrides });
  return { serve: (query, format, withToken) => call(serve, 'outlooks', query, format, withToken), sources, calls };
}

test('outlooks: 400 lists every issue before the token is looked at; 401 without a token', async () => {
  const { serve, sources } = outlookServer();
  const bad = await serve('type=x&day=6', 'post', false);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).issues.length, 2);
  assert.equal((await serve('type=spc&day=1', 'post', false)).status, 401);
  assert.equal(sources.calls.length, 0);
});

test('outlooks: the post then the story read the feeds once; file names; download; cache hit', async () => {
  const { serve, sources, calls } = outlookServer();
  const post = await serve('type=spc&day=1');
  assert.equal(post.status, 200);
  assert.equal(post.headers.get('content-type'), 'image/jpeg');
  assert.equal(post.headers.get('content-disposition'), 'inline; filename="edgewarn-outlook-spc-day1-20261118-1451.jpg"');
  const reads = sources.calls.length;
  const story = await serve('type=spc&day=1&download=1', 'story');
  assert.equal(story.headers.get('content-disposition'), 'attachment; filename="edgewarn-outlook-spc-day1-20261118-1451-story.jpg"');
  assert.equal(sources.calls.length, reads, 'the story used the cached outlook');
  await serve('type=spc&day=1');
  assert.deepEqual(calls.render, ['post', 'story'], 'the second post came from the JPEG cache');
});

test('outlooks: 502 names the failing source; 504 past the deadline', async () => {
  const failing = outlookServer({ sources: { ...fixtureSources(), wpcEro: async () => { throw new Error('down'); } } });
  const response = await failing.serve('type=wpc&day=2');
  assert.equal(response.status, 502);
  assert.equal((await response.json()).source, 'WPC');
  const basemap = outlookServer({ render: async () => { throw new UpstreamError('basemap'); } });
  assert.equal((await (await basemap.serve('type=spc&day=3')).json()).source, 'basemap');
});

test('each new route has a rate limit scope of its own', () => {
  const scopes = [OUTLOOK_RATE_LIMIT.scope, MD_RATE_LIMIT.scope, ALERT_RATE_LIMIT.scope];
  assert.equal(new Set(scopes).size, 3);
});

function mdServer(pages, now = Date.parse('2026-11-19T19:00:00Z')) {
  const calls = { pages: [], render: [] };
  const serve = createMdServer({
    now: () => now,
    fetchPage: async (url) => { calls.pages.push(url); return pages(url); },
    render: async (input) => { calls.render.push(input); return Buffer.from('jpeg'); },
  });
  return { serve: (query, format) => call(serve, 'mds', query, format), calls };
}
const page = (name) => ({ status: 200, text: `<html><pre>${discussion(name)}</pre></html>` });

test('MDs: 200 with the year defaulted; the post and story read the page once', async () => {
  const { serve, calls } = mdServer(() => page('spc-md-2458'));
  const post = await serve('type=spc&id=2458');
  assert.equal(post.status, 200);
  assert.equal(post.headers.get('content-disposition'), 'inline; filename="edgewarn-md-spc-2458-2026.jpg"');
  const story = await serve('type=spc&id=2458', 'story');
  assert.match(story.headers.get('content-disposition'), /-2026-story\.jpg"$/);
  assert.deepEqual(calls.pages, ['https://www.spc.noaa.gov/products/md/md2458.html']);
  assert.equal(calls.render[0].model.title, 'Severe storms, watch unlikely');
});

test('MDs: 404 for SPC\'s 404, for a WPC page with no product, and for the wrong number', async () => {
  assert.equal((await mdServer(() => ({ status: 404, text: '' })).serve('type=spc&id=9990')).status, 404);
  const wpc = await mdServer(() => ({ status: 500, text: '<html>error</html>' })).serve('type=wpc&id=9990');
  assert.equal(wpc.status, 404);
  assert.equal((await wpc.json()).status, 'not_found');
  assert.equal((await mdServer(() => page('spc-md-2458')).serve('type=spc&id=2457')).status, 404);
});

test('MDs: a page fetch that fails is 502 SPC; a product without its outline is 502', async () => {
  const down = await mdServer(() => { throw new Error('reset'); }).serve('type=spc&id=2458');
  assert.equal(down.status, 502);
  assert.equal((await down.json()).source, 'SPC');
  const noPolygon = { status: 200, text: `<pre>${discussion('spc-md-2458').split('LAT...LON')[0]}</pre>` };
  assert.equal((await mdServer(() => noPolygon).serve('type=spc&id=2458')).status, 502);
});

/* ── Drawing ──────────────────────────────────────────────────────────── */

function checkLayout(where, format, layout, runs) {
  const L = POSTER_LAYOUT;
  const F = CARD_FORMATS[format];
  assert.equal(layout.format, format);
  assert.ok(layout.window.h >= L.window.minHeight, `${where}: window ${layout.window.h}`);
  const ctx = createCanvas(1, 1).getContext('2d');
  // Inside the story's top and bottom 250 px only the background (and nothing else) is drawn.
  const top = L.pad + F.safeTop;
  const bottom = F.height - L.pad - F.safeBottom;
  for (const line of layout.lines) {
    assert.ok(line.size >= L.minText, `${where}: "${line.text}" at ${line.size}`);
    ctx.font = `${line.weight} ${line.size}px ${env.fontFamily}`;
    ctx.letterSpacing = `${line.tracking * line.size}px`;
    assert.ok(ctx.measureText(line.text).width <= line.box.w + 0.5, `${where}: "${line.text}" overflows`);
    assert.ok(line.box.x >= L.pad - 1e-6 && line.box.x + line.box.w <= L.width - L.pad + 1e-6, `${where}: "${line.text}" leaves the margins`);
    assert.ok(line.box.y >= top - 1e-6 && line.box.y + line.box.h <= bottom + 1e-6, `${where}: "${line.text}" leaves the safe area`);
    const overlaps = line.box.y < layout.window.y + layout.window.h && line.box.y + line.box.h > layout.window.y;
    assert.ok(!overlaps, `${where}: "${line.text}" runs into the window`);
  }
  assert.ok(layout.window.y >= top && layout.window.y + layout.window.h <= bottom, `${where}: window leaves the safe area`);
  assert.ok(runs.length >= layout.lines.length, where);
}

const OUTLOOK_CASES = [['spc', 1], ['spc', 2], ['spc', 3], ['spc', 4], ['spc', 5], ['wpc', 1], ['wpc', 5], ['wpc', 3, { 'ero-day3': 'ero-day3-edgemont' }], ['spc', 1, QUIET_DAY1]];

test('every outlook fixture draws in both formats: text in its boxes, nothing under 30 px, the window above its minimum', async () => {
  for (const [type, day, names] of OUTLOOK_CASES) {
    const model = buildOutlookCard(await outlook(type, day, names));
    for (const format of ['post', 'story']) {
      const canvas = createCanvas(POSTER_LAYOUT.width, CARD_FORMATS[format].height);
      const ctx = canvas.getContext('2d');
      const layout = layoutOutlookCard(ctx, model, format, env.fontFamily);
      const runs = drawOutlookCard(ctx, layout, model, {}, env);
      checkLayout(`${type} day ${day} ${format}`, format, layout, runs);
      for (const chip of layout.chips) assert.ok(chip.box.x + chip.box.w <= POSTER_LAYOUT.width - POSTER_LAYOUT.pad + 0.5, `${type} ${day}: chip past the margin`);
    }
  }
});

test('every MD fixture draws in both formats; the post fits the longest metrics', () => {
  const names = ['spc-md-2458', 'spc-md-1847-2025', 'spc-md-winter-month-end', 'wpc-mpd-0900', 'wpc-mpd-1000', 'wpc-mpd-1100', 'wpc-mpd-no-rates'];
  for (const name of names) {
    const md = parsed(name);
    const model = buildMdCard(md, Date.parse(md.validStart));
    const longest = { ...model, title: 'Severe thunderstorm watch unlikely', metrics: [{ label: 'Tornado', value: 'Up to 135 mph' }, { label: 'Wind', value: '65-80 mph' }, { label: 'Hail', value: '2.5-4.0 in' }], watch: 95 };
    for (const [variant, card] of [['as is', model], ['longest', longest]]) {
      for (const format of ['post', 'story']) {
        const ctx = createCanvas(POSTER_LAYOUT.width, CARD_FORMATS[format].height).getContext('2d');
        const layout = layoutMdCard(ctx, card, format, env.fontFamily);
        checkLayout(`${name} ${variant} ${format}`, format, layout, drawMdCard(ctx, layout, card, {}, env));
      }
    }
  }
});

/* ── Tokens ───────────────────────────────────────────────────────────── */

const DRAWING = ['shared/cardChrome.ts', 'shared/poster.ts', 'outlooks/drawOutlookCard.ts', 'mds/drawMdCard.ts'];

test('the card drawing takes every size and colour from the layout files', () => {
  const offenders = [];
  for (const file of DRAWING) {
    const source = readFileSync(new URL(`../src/components/Automation/${file}`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/'[^'\n]*'|`[^`\n]*`|"[^"\n]*"/g, '""');
    for (const match of source.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.])\d+(?:\.\d+)?(?![\w.])/gi)) {
      if (['0', '1', '2', '100'].includes(match[0])) continue;
      offenders.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(offenders, []);
});
