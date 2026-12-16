import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { beforeEach } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { NextRequest } from 'next/server.js';

import { buildDashboardBrief } from '../src/components/Dashboard/utils/dashboardBrief.ts';
import { buildDailyCard, isSchoolWeekday } from '../src/components/Automation/daily/model.ts';
import { drawDailyCard } from '../src/components/Automation/daily/drawCover.ts';
import { CARD_LAYOUT } from '../src/components/Automation/daily/cardLayout.ts';
import { COPY_LIMITS, addDays, dayFacts, fallOf, plainCopy } from '../src/components/Automation/daily/copy.ts';
import { LAYOUTS_FOR, pickLayout } from '../src/components/Automation/daily/coverDesign.ts';
import { contrast, coverSkyColors } from '../src/components/Automation/daily/coverSky.ts';
import { COVER_DAY_MOMENTS, DAILY_HISTORY } from '../src/config/automation.ts';
import { readHistory, recordPost } from '../src/server/automation/dailyHistory.ts';
import { issueToken } from '../src/server/automation/authToken.ts';
import { createDailyServer } from '../src/server/automation/dailyServer.ts';
import { resetRateLimit } from '../src/server/automation/rateLimit.ts';
import { env } from '../src/server/automation/canvasEnv.ts';
import { buildBundle, loadDay } from './fixtures/automation/bundle.mjs';

const ZONE = 'America/New_York';
const LAYOUTS = ['ribbon', 'range', 'dial', 'sentence', 'timetable'];

function card(name, { spec: changes = {}, history = [], edit } = {}) {
  const spec = { ...loadDay(name), ...changes };
  const now = Date.parse(spec.now);
  const built = buildBundle(spec);
  const forecast = edit ? edit(built) : built;
  const alerts = spec.alerts ?? [];
  const brief = buildDashboardBrief({ alerts, outlook: [], forecast, discussions: [], stormProb: [], lightning: null }, now);
  return buildDailyCard({ brief, forecast, alerts, now, schoolDay: isSchoolWeekday(now, ZONE), place: 'Edgemont, NY', history });
}

/** A day of cover hours from 16 temperatures (6 AM on), with optional chances, gusts and fog. */
function hours(temps, { chance = [], gust = [], fog = [], condition = '' } = {}) {
  return temps.map((temp, index) => ({
    hour: 6 + index, temp, chance: chance[index] ?? 0, gust: gust[index] ?? 8, fog: fog.includes(6 + index),
    fall: fallOf(condition, temp, false),
  }));
}

const QUIET = [40, 41, 42, 44, 46, 48, 50, 51, 52, 52, 51, 50, 48, 46, 45, 44];
const factInput = overrides => ({
  hours: hours(QUIET), nowHour: 7, schoolDay: true, weekday: 3, dateKey: '2026-11-18', high: 52, low: 40,
  moments: COVER_DAY_MOMENTS.school, tomorrow: null, history: [], sun: { rise: 6.7, set: 16.55, riseLabel: '6:42 AM', setLabel: '4:33 PM' },
  skyWord: 'Sunny', cloud: 0.1, hazardBrief: null, ...overrides,
});
const ids = input => dayFacts(factInput(input)).map(fact => fact.id);

test('each fact appears only when its condition holds', () => {
  assert.deepEqual(ids({ sun: null }), ['quietSky']);
  assert.ok(ids({}).includes('sunsetVsPractice'));
  assert.ok(!ids({ schoolDay: false }).includes('sunsetVsPractice'));
  // 12° from the walk in to the high.
  assert.ok(ids({ hours: hours(QUIET.map((t, i) => (i >= 6 ? t + 4 : t))) , high: 56 }).includes('swing'));
  assert.ok(!ids({}).includes('swing'));
  const rain = hours(QUIET, { chance: [0, 0, 0, 0, 0, 0, 50, 70, 80, 60, 40, 10, 0, 0, 0, 0] });
  assert.deepEqual(ids({ hours: rain }).slice(0, 2), ['rainWindow', 'wetVsSchool']);
  const gusts = hours(QUIET, { gust: [8, 8, 8, 10, 14, 20, 26, 30, 34, 30, 22, 14, 10, 8, 8, 8] });
  assert.equal(ids({ hours: gusts })[0], 'gusts');
  const freeze = [24, 25, 27, 29, 31, 33, 35, 37, 38, 39, 38, 36, 33, 31, 29, 28];
  assert.equal(ids({ hours: hours(freeze), high: 39, low: 24 })[0], 'belowFreezingUntil');
  assert.ok(ids({ high: 88, hours: hours(QUIET.map(t => t + 36)) }).includes('heat'));
  assert.ok(ids({ hours: hours(QUIET, { fog: [7, 8, 9] }) }).includes('fog'));
  assert.ok(ids({ weekday: 5, cloud: 0.05 }).includes('gameNight'));
  assert.ok(ids({ cloud: 0.95 }).includes('greyDay'));
  assert.ok(ids({ weekday: 1 }).includes('weekday'));
  assert.ok(ids({ tomorrow: { name: 'Thursday', high: 42 } }).includes('vsTomorrow'));
});

test('history facts need history: change from yesterday and the coldest so far', () => {
  assert.ok(!ids({}).includes('vsYesterday'));
  const yesterday = { dateKey: '2026-11-17', layout: 'dial', fact: 'quietSky', templateId: '', adviceIds: [], walkIn: 45, high: 59, low: 44 };
  assert.ok(ids({ history: [yesterday] }).includes('vsYesterday'));
  // Not yesterday's date: no comparison.
  assert.ok(!ids({ history: [{ ...yesterday, dateKey: '2026-11-15' }] }).includes('vsYesterday'));
  const season = Array.from({ length: 6 }, (_, i) => ({ ...yesterday, dateKey: addDays('2026-10-02', i * 7), walkIn: 45 + i }));
  const facts = dayFacts(factInput({ history: season }));
  const coldest = facts.find(fact => fact.id === 'coldestSoFar');
  assert.ok(coldest, 'the 40° walk in is under every logged one');
  assert.ok(coldest.templates.some(t => /of the season/.test(t.text)));
  // The log starts in November: the card says since when, never "of the season".
  const late = season.map((entry, i) => ({ ...entry, dateKey: addDays('2026-11-01', i * 2) }));
  const since = dayFacts(factInput({ history: late })).find(fact => fact.id === 'coldestSoFar');
  assert.ok(since.templates.every(t => !/season/.test(t.text) && /since Nov 1/.test(t.text)));
  // Too few posts in the season: no record claimed.
  assert.ok(!ids({ history: season.slice(-2) }).includes('coldestSoFar'));
});

test('a hazard brief keeps the lead on a hazard fact, else its own title', () => {
  assert.deepEqual(ids({ hazardBrief: 'Rain possible from about 1 PM.' }), ['brief']);
  const rain = hours(QUIET, { chance: [0, 0, 0, 0, 0, 0, 50, 70, 80, 60, 40, 10, 0, 0, 0, 0] });
  assert.ok(ids({ hours: rain, hazardBrief: 'Rain likely.' }).every(id => ['rainWindow', 'wetVsSchool'].includes(id)));
});

test('every layout a fact leads with has a template short enough for it', () => {
  const inputs = [
    {}, { sun: null }, { weekday: 1 }, { weekday: 5 }, { cloud: 0.95 }, { schoolDay: false },
    { hours: hours(QUIET, { chance: [0, 0, 0, 0, 0, 0, 50, 70, 80, 60, 40, 10, 0, 0, 0, 0] }) },
    { hours: hours(QUIET, { gust: [8, 8, 8, 10, 14, 20, 26, 30, 34, 30, 22, 14, 10, 8, 8, 8] }) },
    { hours: hours([24, 25, 27, 29, 31, 33, 35, 37, 38, 39, 38, 36, 33, 31, 29, 28]), high: 39 },
    { hours: hours([27, 27, 28, 28, 29, 30, 31, 32, 33, 33, 33, 32, 31, 30, 29, 29], { chance: Array(10).fill(80) }), high: 33 },
    { hours: hours(QUIET, { fog: [7, 8, 9] }) }, { high: 89, hours: hours(QUIET.map(t => t + 37)) },
    { tomorrow: { name: 'Thursday', high: 40 } },
  ];
  for (const input of inputs) {
    for (const fact of dayFacts(factInput(input))) {
      for (const layout of LAYOUTS_FOR[fact.id]) {
        assert.ok(fact.templates.some(t => plainCopy(t.text).length <= COPY_LIMITS[layout]), `${fact.id} has nothing for ${layout}`);
      }
      for (const t of fact.templates) {
        assert.doesNotMatch(t.text, /\b(ahead|today)\b/i, `${t.id} uses filler`);
        assert.doesNotMatch(t.text, /\b(am|pm)\b/, `${t.id} lowercases a clock`);
      }
    }
  }
});

test('seven days of the same quiet forecast give seven headlines, and layouts rotate', () => {
  const heads = [];
  const layouts = [];
  let history = [];
  for (let day = 0; day < 7; day += 1) {
    const now = new Date(Date.parse('2026-10-12T11:00:00Z') + day * 86_400_000).toISOString();
    const model = card('cold-and-sunny', { spec: { now }, history });
    heads.push(model.cover.design.head);
    layouts.push(model.cover.design.layout);
    history = [...history, model.post];
  }
  assert.equal(new Set(heads).size, 7, heads.join(' | '));
  for (let i = 1; i < 7; i += 1) assert.notEqual(layouts[i], layouts[i - 1], layouts.join(', '));
});

test('the layout picker skips the last three posts\' layouts', () => {
  const entry = layout => ({ dateKey: '2026-11-01', layout, fact: '', templateId: '', adviceIds: [], walkIn: null, high: null, low: null });
  assert.equal(pickLayout('quietSky', []), 'sentence');
  assert.equal(pickLayout('quietSky', [entry('sentence')]), 'ribbon');
  assert.equal(pickLayout('quietSky', [entry('sentence'), entry('ribbon'), entry('timetable')]), 'sentence', 'all used: the oldest');
  assert.equal(pickLayout('quietSky', [entry('ribbon'), entry('timetable'), entry('sentence')]), 'ribbon');
  assert.equal(pickLayout('quietSky', [entry('sentence'), entry('dial'), entry('range'), entry('dial')]), 'sentence');
});

test('the same forecast, date and history always give the same cover', () => {
  const a = card('rain-after-lunch');
  const b = card('rain-after-lunch');
  assert.deepEqual(a.cover.design, b.cover.design);
  assert.deepEqual(a.post, { ...a.post, dateKey: '2026-10-16', layout: a.cover.design.layout });
});

test('a warning day keeps the horizon cover and logs it as such', () => {
  const model = card('warning-day');
  assert.equal(model.cover.design, null);
  assert.equal(model.post.layout, 'horizon');
});

test('ink keeps WCAG AA on both ends of the sky over sun, cloud, rain, snow and fog', () => {
  for (const altitudeDeg of [-30, -12, -4, 0, 4, 10, 20, 35, 60]) {
    for (const cloud of [0, 0.3, 0.6, 0.9, 1]) {
      for (const [wet, falls, fog] of [[false, [], false], [true, ['rain'], false], [true, ['snow'], false], [true, ['storm'], false], [true, ['ice', 'rain'], false], [false, [], true], [true, ['snow', 'mix'], false]]) {
        const sky = coverSkyColors({ hour: 12, altitudeDeg, cloud, wet, falls, fog, windy: false, seed: 'x' });
        for (const end of [sky.top, sky.horizon]) assert.ok(contrast(end, sky.ink) >= 4.5, `${altitudeDeg}° ${cloud} ${falls} ${fog}: ${contrast(end, sky.ink).toFixed(2)}`);
      }
    }
  }
});

test('every layout keeps every text run in its box and inside the margins, on every fixture', () => {
  const days = ['rain-after-lunch', 'cold-and-sunny', 'storms-after-school', 'saturday'];
  const long = 'Rain, then storms from 2 PM, heaviest around 4 PM, with gusts to 45 mph through practice and the walk home.';
  for (const name of days) {
    const model = card(name);
    for (const layout of LAYOUTS) {
      for (const head of [model.cover.design.head, long]) {
        const design = { ...model.cover.design, layout, head, copy: head, note: head, advice: head };
        const canvas = createCanvas(CARD_LAYOUT.width, CARD_LAYOUT.height);
        const ctx = canvas.getContext('2d');
        const drawn = [];
        const fillText = ctx.fillText.bind(ctx);
        ctx.fillText = (text, x, y) => {
          const width = ctx.measureText(text).width;
          const left = ctx.textAlign === 'right' ? x - width : ctx.textAlign === 'center' ? x - width / 2 : x;
          drawn.push({ text, left, right: left + width, y });
          fillText(text, x, y);
        };
        const runs = drawDailyCard(ctx, { ...model, cover: { ...model.cover, design } }, env);
        assert.equal(drawn.length, runs.length, `${name} ${layout}`);
        drawn.forEach((run, index) => {
          const { box, text } = runs[index];
          const where = `${name} ${layout} "${text}"`;
          assert.ok(run.left >= box.x - 0.5 && run.right <= box.x + box.w + 0.5, `${where} leaves its box`);
          assert.ok(run.y >= box.y && run.y <= box.y + box.h, `${where} y outside its box`);
          assert.ok(box.x >= 69.5 && box.x + box.w <= CARD_LAYOUT.width - 69.5 && box.y >= 0 && box.y + box.h <= CARD_LAYOUT.height - 69.5, `${where} leaves the margins`);
        });
      }
    }
  }
});

test('the post log reads, writes once per date, and survives a corrupt file', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'daily-history-'));
  const file = path.join(dir, 'log.json');
  const point = { lat: 41, lon: -73.8 };
  const entry = dateKey => ({ dateKey, layout: 'dial', fact: 'rainWindow', templateId: 'rainWindow.1', adviceIds: ['Umbrella#0'], walkIn: 50, high: 60, low: 45 });
  assert.deepEqual(await readHistory(point, '2026-11-16', file), []);
  await recordPost(point, entry('2026-11-14'), file);
  await Promise.all([recordPost(point, entry('2026-11-15'), file), recordPost(point, { ...entry('2026-11-15'), fact: 'other' }, file)]);
  const log = await readHistory(point, '2026-11-16', file);
  assert.deepEqual(log.map(item => [item.dateKey, item.fact]), [['2026-11-14', 'rainWindow'], ['2026-11-15', 'rainWindow']]);
  assert.deepEqual((await readHistory(point, '2026-11-15', file)).map(item => item.dateKey), ['2026-11-14'], 'only days before');
  assert.deepEqual(await readHistory({ lat: 40, lon: -74 }, '2026-11-16', file), [], 'per place');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.places['41,-73.8'].push({ dateKey: 'nope', layout: 'dial' }, { dateKey: '2026-11-10', layout: 'spiral' });
  writeFileSync(file, JSON.stringify(saved));
  assert.equal((await readHistory(point, '2026-11-16', file)).length, 2, 'malformed entries are dropped');
  writeFileSync(file, '{ not json');
  assert.deepEqual(await readHistory(point, '2026-11-16', file), []);
});

test('the post log keeps at most maxPlaces places, dropping the ones posted for least recently', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'daily-history-cap-'));
  const file = path.join(dir, 'log.json');
  const entry = dateKey => ({ dateKey, layout: 'dial', fact: 'rainWindow', templateId: 'rainWindow.1', adviceIds: [], walkIn: null, high: 60, low: 45 });
  const places = {};
  for (let i = 0; i < DAILY_HISTORY.maxPlaces; i++) places[`${i},0`] = [entry(i === 0 ? '2026-01-01' : '2026-11-01')];
  writeFileSync(file, JSON.stringify({ version: 1, places }));
  await recordPost({ lat: 41, lon: -73.8 }, entry('2026-11-20'), file);
  const saved = JSON.parse(readFileSync(file, 'utf8')).places;
  assert.equal(Object.keys(saved).length, DAILY_HISTORY.maxPlaces);
  assert.ok(saved['41,-73.8'], 'the place just posted for stays');
  assert.equal(saved['0,0'], undefined, 'the place posted for longest ago goes');
});

beforeEach(resetRateLimit);

test('the server logs a post after drawing the feed cover only, and a failed write still answers', async () => {
  const KEY = 'test-automation-key-0123456789-abcdefghijklmnop';
  process.env.AUTOMATION_AUTH_KEY = KEY;
  process.env.AUTOMATION_TRUSTED_PROXIES = '1';
  const NOW = Date.parse('2026-11-11T11:30:00Z');
  const recorded = [];
  let fail = false;
  const serve = createDailyServer({
    now: () => NOW,
    loadModel: async () => ({ post: { dateKey: '2026-11-11' } }),
    render: async () => Buffer.from('jpeg'),
    record: async (point, model) => { if (fail) throw new Error('disk full'); recorded.push([point, model.post.dateKey]); },
  });
  const { token } = issueToken(KEY, NOW);
  const get = (query, format = 'feed') => serve(new NextRequest(new URL(`/automation/daily?${query}&auth_token=${token}`, 'https://edgewarn.test'), { headers: { 'x-forwarded-for': '2.2.2.2' } }), format);
  assert.equal((await get('slide=hourly')).status, 200);
  assert.equal((await get('slide=cover', 'story')).status, 200);
  assert.deepEqual(recorded, []);
  assert.equal((await get('slide=cover')).status, 200);
  assert.deepEqual(recorded, [[{ lat: 41, lon: -73.8 }, '2026-11-11']]);
  fail = true;
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await get('slide=cover&location=40,-74')).status, 200);
  } finally {
    console.warn = warn;
  }
});
