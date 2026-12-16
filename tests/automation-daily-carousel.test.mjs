import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

import { buildDashboardBrief } from '../src/components/Dashboard/utils/dashboardBrief.ts';
import { buildDailyCard, isSchoolWeekday, weekWindow } from '../src/components/Automation/daily/model.ts';
import { drawHourlySlide } from '../src/components/Automation/daily/drawHourly.ts';
import { drawWeekSlide } from '../src/components/Automation/daily/drawWeek.ts';
import { CARD_COVER, CARD_LAYOUT, CARD_WEEK, COVER_PALETTES, SLIDE_TINTS } from '../src/components/Automation/daily/cardLayout.ts';
import { mix, tempColor } from '../src/components/Automation/daily/coverChrome.ts';
import { parseDailySlide } from '../src/config/automation.ts';
import { renderDailyJpeg } from '../src/server/automation/renderDaily.ts';
import { env } from '../src/server/automation/canvasEnv.ts';
import { TtlCache } from '../src/server/automation/ttlCache.ts';
import { buildBundle, loadDay } from './fixtures/automation/bundle.mjs';

const ZONE = 'America/New_York';

/** Six days after the post: rain Thursday-from-noon style, a windy day, a cold walk, a quiet run. */
const WEEK = [
  { high: 58, low: 44, sky: 'partly-cloudy-day', pop: 10 },
  { high: 52, low: 41, sky: 'rain', pop: 70, wetFrom: 12, text: 'Rain' },
  { high: 50, low: 38, sky: 'cloud', pop: 20, gust: 34 },
  { high: 40, low: 29, sky: 'clear-day', pop: 0 },
  { high: 49, low: 33, sky: 'clear-day', pop: 0 },
  { high: 55, low: 40, sky: 'partly-cloudy-day', pop: 10 },
];
const QUIET = Array.from({ length: 6 }, () => ({ high: 55, low: 44, sky: 'clear-day', pop: 0 }));
const quietWith = changes => QUIET.map((day, index) => ({ ...day, ...changes[index] }));

/** The card for a fixture day, optionally moved to another `now` and given a `week` after it. */
function card(name, { now, week, edit, schoolDay } = {}) {
  const spec = { ...loadDay(name), ...(now ? { now } : {}), ...(week ? { week } : {}) };
  const at = Date.parse(spec.now);
  const built = buildBundle(spec);
  const forecast = edit ? edit(built) : built;
  const alerts = spec.alerts ?? [];
  const brief = buildDashboardBrief({ alerts, outlook: [], forecast, discussions: [], stormProb: [], lightning: null }, at);
  return buildDailyCard({ brief, forecast, alerts, now: at, schoolDay: schoolDay ?? isSchoolWeekday(at, ZONE), place: 'Edgemont, NY' });
}

// Posting days, all at 7 AM EDT.
const MON = '2026-10-12T11:00:00Z';
const TUE = '2026-10-13T11:00:00Z';
const WED = '2026-10-14T11:00:00Z';
const THU_BEFORE_DST = '2026-10-29T11:00:00Z';
const FRI = '2026-10-16T11:00:00Z';

const week = (name, options) => card(name, options).slides.week;
const keys = slide => slide.days.map(day => day.key);
const flagged = slide => slide.days.filter(day => day.flag).map(day => day.name);

test('slide parses cover, hourly and week; empty is the cover; anything else is refused', () => {
  assert.equal(parseDailySlide(null), 'cover');
  assert.equal(parseDailySlide(''), 'cover');
  for (const slide of ['cover', 'hourly', 'week']) assert.equal(parseDailySlide(slide), slide);
  for (const bad of ['Week', 'story', '2', 'hourly ']) assert.equal(parseDailySlide(bad), null, bad);
});

test('the week window follows the posting weekday', () => {
  const today = '2026-10-11'; // a Sunday; the keys only depend on the date given
  const titles = [0, 1, 2, 3, 4, 5, 6].map(weekday => weekWindow(weekday, today));
  assert.deepEqual(titles.map(window => window.title), [
    'Next five days', 'This school week', 'Next five days', 'Next five days', 'Next five days', 'This weekend', 'Next five days',
  ]);
  assert.deepEqual(titles[1].keys, ['2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15']);
  assert.deepEqual(titles[0].keys, ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']);
  assert.deepEqual(titles[5].keys, ['2026-10-12', '2026-10-13', '2026-10-14']);
  assert.deepEqual(titles.map(window => window.tonight), [false, false, false, false, false, true, false]);
  // Month and year ends are date arithmetic.
  assert.deepEqual(weekWindow(4, '2026-12-31').keys, ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']);
});

test('Monday shows its school week, from today', () => {
  const slide = week('cold-and-sunny', { now: MON, week: WEEK });
  assert.equal(slide.title, 'This school week');
  assert.deepEqual(keys(slide), ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']);
  assert.deepEqual(slide.days.map(day => day.name), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  assert.ok(slide.days.every(day => !day.weekend && !day.next && !day.night));
});

test('Friday shows tonight, the weekend and Monday, with Monday drawn as next week', () => {
  const slide = week('storms-after-school', { now: FRI, week: WEEK });
  assert.equal(slide.title, 'This weekend');
  assert.deepEqual(slide.days.map(day => day.name), ['Tonight', 'Sat', 'Sun', 'Mon']);
  assert.deepEqual(slide.days.map(day => [day.night, day.weekend, day.next]), [[true, false, false], [false, true, false], [false, true, false], [false, false, true]]);
  assert.equal(slide.headline, 'Dry for the game, rain Sunday.');
  assert.deepEqual(flagged(slide), ['Tonight', 'Sun']);
  const game = slide.days[0].flag;
  assert.deepEqual([game.figure, game.sub], ['72°', 'at 7 PM']);
  assert.match(game.note, /^Down to \d+° by 10 PM\.$/);
});

test('Friday\'s game: rain, cold and clear each lead the headline', () => {
  const tonight = (pop, temp) => ({ ...loadDay('cold-and-sunny'), now: FRI, week: QUIET, ...(pop ? { pop } : {}), ...(temp ? { temp } : {}) });
  const slideFor = spec => {
    const at = Date.parse(spec.now);
    const forecast = buildBundle(spec);
    const brief = buildDashboardBrief({ alerts: [], outlook: [], forecast, discussions: [], stormProb: [], lightning: null }, at);
    return buildDailyCard({ brief, forecast, alerts: [], now: at, schoolDay: true, place: 'Edgemont, NY' }).slides.week;
  };
  const base = loadDay('cold-and-sunny');
  const clear = slideFor(tonight());
  assert.equal(clear.headline, 'Clear for the game.');
  assert.equal(clear.days[0].mark, 'moon');
  const wet = slideFor(tonight([...base.pop.slice(0, 13), 60, 60, 60]));
  assert.equal(wet.headline, 'Rain for the game.');
  assert.deepEqual([wet.days[0].flag.figure, wet.days[0].flag.sub, wet.days[0].mark], ['60%', 'rain', 'rain']);
  const cold = slideFor(tonight(null, base.temp.map(temp => temp - 12)));
  assert.equal(cold.headline, 'Cold for the game.');
  assert.match(cold.days[0].flag.note, /Wear a coat\.$/);
});

test('the week crosses the end of daylight saving without moving a day or an hour', () => {
  const slide = week('rain-after-lunch', { now: THU_BEFORE_DST, week: WEEK });
  assert.equal(slide.title, 'Next five days');
  assert.deepEqual(keys(slide), ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']);
  assert.equal(slide.headline, 'Rain Saturday, windy Sunday.');
  const [saturday, sunday] = slide.days.slice(1, 3);
  assert.equal(saturday.flag.note, 'Rain from noon. Bring an umbrella.');
  // Sunday is the change itself: the gust still peaks at 2 PM local.
  assert.equal(sunday.flag.note, 'Gusts to 34 mph around 2 PM.');
  assert.deepEqual([sunday.flag.figure, sunday.flag.sub], ['34 mph', 'gusts to']);
});

test('days are found by date: an evening forecast without today\'s row gives the same week', () => {
  const morning = week('rain-after-lunch', { now: WED, week: WEEK });
  const evening = week('rain-after-lunch', {
    now: '2026-10-14T23:30:00Z',
    week: WEEK,
    edit: bundle => ({ ...bundle, daily: bundle.daily.slice(1) }),
  });
  assert.deepEqual(keys(evening), keys(morning));
  assert.deepEqual(keys(morning), ['2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18', '2026-10-19']);
  assert.deepEqual(flagged(evening), ['Fri', 'Sat']);
});

test('a forecast shorter than the window leaves the missing days out', () => {
  const slide = week('rain-after-lunch', { now: WED, week: WEEK.slice(0, 2) });
  assert.deepEqual(slide.days.map(day => day.name), ['Thu', 'Fri']);
  assert.ok(slide.days.every(day => day.high != null));
});

test('the week headline: rain, wind, the coldest walk in, a swing, else a dry or quiet week', () => {
  const on = changes => week('cold-and-sunny', { now: TUE, week: quietWith(changes) });

  const dry = on({});
  assert.equal(dry.headline, 'Dry week, highs in the 50s.');
  assert.equal(dry.calm, 'Nothing to plan around.');
  assert.deepEqual(flagged(dry), []);
  assert.equal(on({ 1: { pop: 25 } }).headline, 'Quiet week, highs in the 50s.');

  const wet = on({ 0: { sky: 'rain', pop: 70, wetFrom: 12, text: 'Rain' } });
  assert.equal(wet.headline, 'Rain Wednesday.');
  assert.deepEqual(wet.days[0].flag, { figure: '70%', sub: 'rain', note: 'Rain from noon. Bring an umbrella.', tone: 'rain' });
  assert.equal(wet.calm, null);

  const snow = on({ 0: { sky: 'snow', pop: 60, text: 'Snow' } });
  assert.match(snow.headline, /^Snow Wednesday\.$/);
  assert.match(snow.days[0].flag.note, /Wear boots with grip\.$/);

  const windy = on({ 1: { gust: 34 } });
  assert.equal(windy.headline, 'Windy Thursday.');
  assert.deepEqual([windy.days[1].flag.figure, windy.days[1].flag.sub], ['34 mph', 'gusts to']);

  // Friday's walk in is below freezing; its high also drops 15°, but a day is named once.
  const cold = on({ 2: { high: 40, low: 20 } });
  assert.equal(cold.headline, 'Coldest Friday.');
  assert.equal(cold.days[2].flag.sub, 'walk in');
  assert.match(cold.days[2].flag.note, /^\d+° on the walk in\. Wear a winter coat\.$/);

  const swing = on({ 3: { high: 70 } });
  assert.equal(swing.headline, 'Warmer Saturday.');
  assert.deepEqual(swing.days[3].flag, { figure: '70°', sub: 'high', note: '15° warmer than Friday.', tone: 70 });

  // Rule order, and at most two days named and flagged.
  const busy = on({ 0: { sky: 'rain', pop: 70 }, 1: { gust: 34 }, 2: { high: 40, low: 20 } });
  assert.equal(busy.headline, 'Rain Wednesday, windy Thursday.');
  assert.deepEqual(flagged(busy), ['Wed', 'Thu']);
});

test('the hourly headline places the rain against the school day, else the walk in and the warmest hour', () => {
  const base = loadDay('cold-and-sunny');
  const wetFrom = (from, length) => base.pop.map((pop, index) => (index >= from - 6 && index < from - 6 + length ? 60 : 0));
  const hourly = (options = {}) => card('cold-and-sunny', options).slides.hourly;

  assert.equal(hourly().headline, 'Cold walk in, 55° by 2 PM.');
  assert.equal(hourly().rain, null);

  const after = (() => {
    const spec = { ...base, pop: wetFrom(16, 4) };
    const at = Date.parse(spec.now);
    const forecast = buildBundle(spec);
    const brief = buildDashboardBrief({ alerts: [], outlook: [], forecast, discussions: [], stormProb: [], lightning: null }, at);
    return buildDailyCard({ brief, forecast, alerts: [], now: at, schoolDay: true, place: 'Edgemont, NY' }).slides.hourly;
  })();
  assert.equal(after.headline, 'Dry for school, rain 4 to 8 PM.');
  assert.deepEqual([after.rain.from, after.rain.to], [16, 20]);
  assert.equal(after.rain.text, 'Rain 4 to 8 PM, up to 60%');
  assert.deepEqual(after.moments.map(moment => moment.wet), [false, false, false, true, false]);

  const lunch = card('rain-after-lunch').slides.hourly;
  assert.equal(lunch.headline, 'Rain noon to 7 PM.');
  assert.match(lunch.rain.text, /^Rain noon to 7 PM, up to 80%$/);
  assert.deepEqual(lunch.moments.map(moment => moment.label), ['Walk in', 'Lunch', 'Dismissal', 'After school', 'Evening']);
  assert.deepEqual(lunch.moments.map(moment => moment.wet), [false, true, true, true, false]);
  assert.equal(lunch.moments[1].icon, 'cloud-rain');
});

test('the hourly slide: the wind chill when it bites, the moon after sunset, and practice heads-ups', () => {
  const cold = card('cold-and-sunny').slides.hourly;
  const walk = cold.moments[0];
  assert.ok(walk.feelsLike != null && walk.temp - walk.feelsLike >= 5, `walk in ${walk.temp}° feels ${walk.feelsLike}°`);
  assert.ok(cold.moments.slice(1, 4).every(moment => moment.feelsLike == null), 'a mild afternoon has no feels-like');
  assert.equal(cold.moments[4].icon, 'moon');
  assert.equal(cold.headsUp, 'Sunset 6:09 PM, during practice.');

  const off = card('cold-and-sunny', { schoolDay: false }).slides.hourly;
  assert.deepEqual(off.moments.map(moment => moment.label), ['Morning', 'Midday', 'Afternoon', 'Late afternoon', 'Evening']);
  assert.equal(off.headsUp, '');

  const gusty = (() => {
    const spec = { ...loadDay('cold-and-sunny'), wind: 'NW 25 mph' };
    const at = Date.parse(spec.now);
    const forecast = buildBundle(spec);
    const brief = buildDashboardBrief({ alerts: [], outlook: [], forecast, discussions: [], stormProb: [], lightning: null }, at);
    return buildDailyCard({ brief, forecast, alerts: [], now: at, schoolDay: true, place: 'Edgemont, NY' }).slides.hourly;
  })();
  assert.match(gusty.headsUp, /^Sunset 6:09 PM, during practice\. Gusts to \d+ mph after school\.$/);
});

const SLIDES = { hourly: drawHourlySlide, week: drawWeekSlide };
const LAYOUT_CASES = [
  ['cold-and-sunny', { now: MON, week: WEEK }],
  ['rain-after-lunch', { now: WED, week: WEEK }],
  ['storms-after-school', { now: FRI, week: WEEK }],
  ['rain-after-lunch', { now: THU_BEFORE_DST, week: WEEK }],
  ['warning-day', { week: WEEK }],
  ['saturday', { week: QUIET }],
  ['cold-and-sunny', { now: TUE, week: QUIET }],
];

test('the slides encode to 1080×1350 JPEGs', async () => {
  const model = card('rain-after-lunch', { now: WED, week: WEEK });
  for (const slide of ['hourly', 'week']) {
    const image = await loadImage(await renderDailyJpeg(model, 'feed', slide));
    assert.deepEqual([image.width, image.height], [CARD_LAYOUT.width, CARD_LAYOUT.height], slide);
  }
});

test('slide text is 30 px or larger, inside its layout box and inside the margins', () => {
  const left = CARD_COVER.margin;
  const right = CARD_LAYOUT.width - CARD_COVER.margin;
  for (const [name, options] of LAYOUT_CASES) {
    const model = card(name, options);
    for (const [slide, draw] of Object.entries(SLIDES)) {
      const canvas = createCanvas(CARD_LAYOUT.width, CARD_LAYOUT.height);
      const ctx = canvas.getContext('2d');
      const drawn = [];
      const fillText = ctx.fillText.bind(ctx);
      ctx.fillText = (text, x, y) => {
        const width = ctx.measureText(text).width;
        const start = ctx.textAlign === 'right' ? x - width : ctx.textAlign === 'center' ? x - width / 2 : x;
        drawn.push({ text, start, end: start + width, y, size: Number(ctx.font.match(/([\d.]+)px/)[1]) });
        fillText(text, x, y);
      };
      const runs = draw(ctx, model, env);
      const where = `${name} ${options.now ?? ''} ${slide}`;
      assert.equal(drawn.length, runs.length, where);
      drawn.forEach((run, index) => {
        const { box, text } = runs[index];
        assert.equal(run.text, text, where);
        assert.ok(run.size >= 30, `${where}: "${text}" is ${run.size} px`);
        assert.ok(run.start >= box.x - 0.5 && run.end <= box.x + box.w + 0.5, `${where}: "${text}" spans ${run.start.toFixed(1)}–${run.end.toFixed(1)}, box ${box.x.toFixed(1)}–${(box.x + box.w).toFixed(1)}`);
        assert.ok(run.start >= left - 0.5 && run.end <= right + 0.5, `${where}: "${text}" leaves the margins`);
        assert.ok(run.y >= 0 && run.y <= CARD_LAYOUT.height, `${where}: "${text}" is off the card`);
      });
    }
  }
});

const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every palette keeps slide text and marks readable on the ground and in flagged rows', () => {
  for (const [theme, colors] of Object.entries(COVER_PALETTES)) {
    assert.ok(contrast(colors.landInk, colors.land) >= 7, `${theme}: landInk on land`);
    assert.ok(contrast(colors.land, colors.landAccent) >= 7, `${theme}: swipe cue text`);
    assert.ok(contrast(colors.landAccent, colors.land) >= 3, `${theme}: swipe cue against the ground`);
    assert.ok(contrast(colors.landSun, colors.land) >= 3, `${theme}: sun mark on the ground`);
  }
});

test('every tint keeps 4.5:1 on its ground and 3:1 (large text) on the flagged rows\' block', () => {
  for (const [theme, colors] of Object.entries(COVER_PALETTES)) {
    if (!colors.tint) continue;
    const tints = SLIDE_TINTS[colors.tint];
    const block = mix(colors.land, colors.landAccent, CARD_WEEK.block.alpha);
    const swatches = [...tints.temps.map(([, color]) => color), ...[5, 40, 63, 83, 110].map(temp => tempColor(colors, temp)), tints.rain, tints.wind];
    for (const color of swatches) {
      assert.ok(contrast(color, colors.land) >= 4.5, `${theme}: ${color} on the ground`);
      assert.ok(contrast(color, block) >= 3, `${theme}: ${color} on the block ${block}`);
    }
  }
  assert.equal(tempColor(COVER_PALETTES.warning, 70), COVER_PALETTES.warning.landInk, 'the warning ground keeps its yellow');
});

test('the slide drawers take every size and colour from cardLayout', () => {
  for (const file of ['drawHourly.ts', 'drawWeek.ts']) {
    const source = readFileSync(new URL(`../src/components/Automation/daily/${file}`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/'[^']*'|`[^`]*`/g, '');
    assert.deepEqual(source.match(/#[0-9a-f]{3,8}\b/gi) ?? [], [], `${file}: hex colour`);
    const numbers = [...source.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w])/g)].map(match => match[0]).filter(value => !['0', '1', '2'].includes(value));
    assert.deepEqual(numbers, [], `${file}: numeric literal`);
  }
});

test('slides asked for at once share one model; a failure is dropped and an old entry expires', async () => {
  const models = new TtlCache(1000);
  let calls = 0;
  let fail;
  const make = () => {
    calls += 1;
    return new Promise((resolve, reject) => { fail = reject; setTimeout(() => resolve(calls), 10); });
  };
  const hourly = models.share('41,-73.8,2026-10-14,on', 0, make);
  const week = models.share('41,-73.8,2026-10-14,on', 5, make);
  assert.equal(week, hourly, 'the second slide waits on the first slide\'s work');
  assert.equal(calls, 1);
  assert.equal(await week, 1);
  models.share('41,-73.8,2026-10-14,off', 5, make);
  assert.equal(calls, 2, 'school mode is part of the key');

  const failing = models.share('40,-74,2026-10-14,on', 0, make);
  fail(new Error('NWS down'));
  await assert.rejects(failing);
  models.share('40,-74,2026-10-14,on', 1, make);
  assert.equal(calls, 4, 'the next slide after a failure tries again');

  models.share('41,-73.8,2026-10-14,on', 2000, make);
  assert.equal(calls, 5, 'an entry past its lifetime is made again');
});
