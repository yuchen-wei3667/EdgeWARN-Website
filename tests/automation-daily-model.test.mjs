import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

import { buildDashboardBrief } from '../src/components/Dashboard/utils/dashboardBrief.ts';
import { buildDailyCard, isSchoolWeekday } from '../src/components/Automation/daily/model.ts';
import { drawDailyStory } from '../src/components/Automation/daily/drawCard.ts';
import { drawDailyCard } from '../src/components/Automation/daily/drawCover.ts';
import { CARD_LAYOUT } from '../src/components/Automation/daily/cardLayout.ts';
import { renderDailyJpeg } from '../src/server/automation/renderDaily.ts';
import { env } from '../src/server/automation/canvasEnv.ts';
import { buildBundle, loadDay } from './fixtures/automation/bundle.mjs';

const ZONE = 'America/New_York';

function card(name, overrides = {}) {
  const spec = loadDay(name);
  const now = Date.parse(spec.now);
  const forecast = buildBundle(spec);
  const alerts = spec.alerts ?? [];
  const brief = buildDashboardBrief({ alerts, outlook: [], forecast, discussions: [], stormProb: [], lightning: null }, now);
  const model = buildDailyCard({ brief, forecast, alerts, now, schoolDay: isSchoolWeekday(now, ZONE), place: 'Edgemont, NY', ...overrides });
  return { spec, brief, model };
}

const DAYS = ['rain-after-lunch', 'cold-and-sunny', 'storms-after-school', 'warning-day', 'saturday'];

test('the verdict is the dashboard brief title; the sub line is the timing, else the brief detail', () => {
  for (const name of DAYS) {
    const { brief, model } = card(name);
    assert.equal(model.verdict, brief.title, name);
    const timed = /\d\s?(AM|PM)/.test(brief.title);
    if (!timed && model.strip.hours.some(hour => (hour.chance ?? 0) >= 40)) continue;
    const expected = brief.detail || (brief.kind === 'everyday' ? brief.guidance[0] ?? '' : '');
    assert.equal(model.sub, expected, name);
  }
  // The title "Rain possible from about 1 PM through 5 PM." already says when.
  assert.equal(card('storms-after-school').model.sub, card('storms-after-school').brief.detail);
  // Made at 7 AM: the 6 AM hour is drawn on the strip but is already past, so the timing starts at 7.
  assert.equal(card('warning-day').model.sub, 'Storms most likely 7 AM to noon, from the walk in.');
});

test('the strip has 16 hours from 6 AM, hours already past still show, and thunder hours are storm', () => {
  const { model } = card('storms-after-school');
  assert.deepEqual(model.strip.hours.map(hour => hour.hour), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  // The card is made at 7 AM; the 6 AM hour is still in the forecast and is drawn.
  assert.equal(model.strip.hours[0].chance, 0);
  // An hour the forecast does not hold is null, never drawn as 0%.
  const spec = loadDay('storms-after-school');
  const forecast = buildBundle(spec);
  const sixEnd = Date.parse(spec.now);
  const trimmed = { ...forecast, details: { ...forecast.details, points: forecast.details.points.filter(point => Date.parse(point.intervalEnd) > sixEnd) } };
  const gap = card('storms-after-school', { forecast: trimmed }).model.strip.hours[0];
  assert.deepEqual([gap.chance, gap.temp, gap.tone], [null, null, 'missing']);
  const tone = hour => model.strip.hours.find(item => item.hour === hour).tone;
  assert.deepEqual([15, 16, 17].map(tone), ['storm', 'storm', 'storm']);
  assert.equal(tone(7), 'faint');
  assert.equal(tone(13), 'dim');
  assert.equal(tone(14), 'rain');
  assert.equal(model.strip.title, 'Chance of rain by hour');
  assert.equal(model.strip.note, 'peaks 70% at 3p');
});

test('a day with negligible rain shows temperature by hour instead', () => {
  const { model } = card('cold-and-sunny');
  assert.equal(model.strip.kind, 'temperature');
  assert.equal(model.strip.title, 'Temperature by hour');
  assert.equal(model.strip.note, 'warmest 55° at 2p');
  assert.equal(model.strip.hours[0].temp, 36);
  assert.equal(model.strip.hours.find(hour => hour.hour === 14).temp, 55);
  assert.equal(card('storms-after-school').model.strip.kind, 'rain');
});

test('school days get the school bands to the minute; Saturday and school=off omit schedule bands', () => {
  const minutes = model => model.strip.bands.map(band => [band.label, band.from, band.to]);
  assert.deepEqual(minutes(card('rain-after-lunch').model), [
    ['Walk in', 7 * 60 + 45, 8 * 60 + 25], ['School', 8 * 60 + 25, 15 * 60 + 7], ['Activities', 16 * 60, 19 * 60],
  ]);
  const offDay = [];
  assert.equal(isSchoolWeekday(Date.parse(loadDay('saturday').now), ZONE), false);
  assert.deepEqual(minutes(card('saturday').model), offDay);
  assert.deepEqual(minutes(card('rain-after-lunch', { schoolDay: false }).model), offDay);
});

test('there are always exactly three wear tiles, with short text from the action ids', () => {
  for (const name of DAYS) assert.equal(card(name).model.tiles.length, 3, name);
  assert.deepEqual(card('rain-after-lunch').model.tiles.map(tile => [tile.text, tile.icon]), [['Umbrella', 'umbrella'], ['Light jacket', 'shirt'], ['Nothing extra', 'check']]);
  assert.deepEqual(card('cold-and-sunny').model.tiles.map(tile => [tile.text, tile.icon, tile.tone]), [
    ['Layers you can take off', 'layers', 'normal'], ['Windbreaker', 'wind', 'normal'], ['No umbrella needed', 'umbrella', 'muted'],
  ]);
  // Thunder during activities adds the practice tile.
  assert.equal(card('storms-after-school').model.tiles.at(-1).text, 'Check before practice');
  assert.doesNotMatch(card('storms-after-school', { schoolDay: false }).model.advice, /practice/i);
  assert.equal(card('warning-day', { schoolDay: false }).model.sub, 'Storms most likely 7 AM to noon.');
});

test('the wear items read as sentences under the description, warning first and filler dropped', () => {
  assert.equal(card('cold-and-sunny').model.advice, 'Wear layers you can take off and a windbreaker.');
  assert.ok(!/needed/i.test(card('cold-and-sunny').model.advice), 'the advice never says what is not needed');
  assert.equal(card('rain-after-lunch').model.advice, 'Wear a light jacket. Bring an umbrella.');
  assert.equal(card('storms-after-school').model.advice, 'Wear a light layer. Bring an umbrella. Check the sky before practice.');
  assert.match(card('warning-day').model.advice, /^Follow NWS warnings\. /);
});

test('an alert day shows the home warning chip and "Follow NWS warnings" first', () => {
  const { brief, model } = card('warning-day');
  assert.equal(brief.kind, 'hazard');
  assert.equal(model.alert, 'Severe Thunderstorm Warning until 8:00 AM');
  assert.deepEqual(model.tiles[0], { text: 'Follow NWS warnings', icon: 'bolt', tone: 'storm' });
});

test('a hazard lead with no warning gets no warning tile', () => {
  const { brief, model } = card('rain-after-lunch');
  assert.equal(brief.kind, 'hazard');
  assert.equal(model.alert, null);
  assert.ok(!model.tiles.some(tile => tile.text === 'Follow NWS warnings'));
});

test('the header carries the date, high and low and the forecast time', () => {
  const { model } = card('rain-after-lunch');
  assert.equal(model.dateLabel, 'Friday, Oct 16');
  assert.equal(model.dateKey, '2026-10-16');
  assert.deepEqual([model.high, model.low], [61, 49]);
  assert.equal(model.footer.updated, 'NWS forecast, updated 6:15 AM');
});

test('the feed post always encodes to a 1080×1350 JPEG', async () => {
  for (const name of ['warning-day', 'cold-and-sunny']) {
    const image = await loadImage(await renderDailyJpeg(card(name).model));
    assert.deepEqual([image.width, image.height], [1080, 1350], name);
  }
});

test('the cover\'s topic picks its main element, and the weather picks its ground', () => {
  const pick = name => {
    const { topic, theme, kicker, main } = card(name).model.cover;
    return { topic, theme, kicker, main };
  };
  assert.deepEqual(pick('warning-day'), { topic: 'warning', theme: 'warning', kicker: null, main: 'Severe Thunderstorm Warning' });
  assert.deepEqual(pick('rain-after-lunch'), { topic: 'rain', theme: 'rain', kicker: 'Rain', main: 'Noon to 7 PM' });
  assert.deepEqual(pick('storms-after-school'), { topic: 'rain', theme: 'rain', kicker: 'Storms', main: '2 to 6 PM' });
  // 39° at the walk in to 55°: a swing worth leading with.
  assert.deepEqual(pick('cold-and-sunny'), { topic: 'temperature', theme: 'clearCold', kicker: null, main: '55°' });
});

test('the cover\'s moments follow the school day, or the plain day without school', () => {
  assert.deepEqual(card('cold-and-sunny').model.cover.moments, [
    { label: 'Walk in', value: '39°', temp: 39, wet: false },
    { label: 'Lunch', value: '52°', temp: 52, wet: false },
    { label: 'After school', value: '52°', temp: 52, wet: false },
  ]);
  const wet = card('rain-after-lunch').model.cover.moments;
  assert.deepEqual(wet.map(moment => moment.value), ['Dry', 'Rain', 'Rain']);
  assert.deepEqual(wet.map(moment => moment.wet), [false, true, true]);
  assert.deepEqual(card('saturday').model.cover.moments.map(moment => moment.label), ['Morning', 'Afternoon', 'Evening']);
  assert.deepEqual(card('warning-day').model.cover.moments, []);
});

test('the cover\'s headline says what the main element means, and the advice keeps one of each', () => {
  assert.equal(card('rain-after-lunch').model.cover.head, 'Dry for the walk in, rain by lunch.');
  // Lunch has a 20% chance, so it is not called dry.
  assert.equal(card('storms-after-school').model.cover.head, 'Storms after school.');
  const warning = card('warning-day').model.cover;
  assert.equal(warning.head, 'Storms most likely 7 AM to noon, from the walk in.');
  assert.equal(warning.action, 'In force until 8:00 AM. Follow NWS warnings.');
  assert.doesNotMatch(warning.advice, /NWS/);
  assert.equal(card('cold-and-sunny').model.cover.advice, 'Wear layers you can take off.');
});

test('a quiet day leads with its headline, and strong gusts make wind the topic', () => {
  const calm = buildBundle(loadDay('cold-and-sunny'));
  const steady = { ...calm, details: { ...calm.details, points: calm.details.points.map(point => ({ ...point, temperature: 12, windSpeed: 2, windGust: 3 })) } };
  const quiet = card('cold-and-sunny', { forecast: steady }).model;
  assert.equal(quiet.cover.topic, 'quiet');
  assert.equal(quiet.cover.main, quiet.verdict);
  assert.equal(quiet.cover.head, null);
  const gusty = { ...steady, details: { ...steady.details, points: steady.details.points.map(point => ({ ...point, windSpeed: 9, windGust: 17 })) } };
  const wind = card('cold-and-sunny', { forecast: gusty }).model.cover;
  assert.deepEqual([wind.topic, wind.kicker, wind.main, wind.sky], ['wind', 'Gusts to', '38 mph', 'wind']);
});

test('the story extras: wind by hour, the sun today and tomorrow\'s row', () => {
  const { model } = card('cold-and-sunny');
  assert.deepEqual(model.strip.hours.map(hour => hour.windFrom), Array(16).fill(292.5));
  assert.ok(model.strip.hours.every(hour => hour.wind > 0 && hour.gust >= hour.wind));
  assert.equal(model.story.wind.title, 'Wind by hour');
  assert.match(model.story.wind.note, /^gusts to \d+ mph from WNW$/);
  // Edgemont's sun on 16 October, to the minute the position maths allows.
  assert.equal(model.story.sun.riseLabel, '7:10 AM');
  assert.equal(model.story.sun.setLabel, '6:09 PM');
  assert.equal(model.story.sun.daylight, '10 h 59 m of daylight');
  assert.deepEqual([model.story.tomorrow.high, model.story.tomorrow.low, model.story.tomorrow.category], [51, 33, 'cloud']);
  const noTomorrow = card('cold-and-sunny', { forecast: { ...buildBundle(loadDay('cold-and-sunny')), daily: [] } });
  assert.equal(noTomorrow.model.story.tomorrow, null);
});

test('a calm day says so, and the story draws without any wind, sun or tomorrow', async () => {
  const bundle = buildBundle(loadDay('cold-and-sunny'));
  const calm = { ...bundle, daily: bundle.daily.slice(0, 1), details: { ...bundle.details, points: bundle.details.points.map(point => ({ ...point, windSpeed: 0.5, windGust: 1, windDirection: null })) } };
  const { model } = card('cold-and-sunny', { forecast: calm });
  assert.equal(model.story.wind.note, 'calm, under 5 mph');
  const bare = { ...model, story: { ...model.story, sun: null, tomorrow: null } };
  const image = await loadImage(await renderDailyJpeg(bare, 'story'));
  assert.deepEqual([image.width, image.height], [CARD_LAYOUT.width, CARD_LAYOUT.story.height]);
});

test('the story encodes to a 1080×1920 JPEG', async () => {
  const { model } = card('warning-day');
  const image = await loadImage(await renderDailyJpeg(model, 'story'));
  assert.deepEqual([image.width, image.height], [CARD_LAYOUT.width, CARD_LAYOUT.story.height]);
});

test('the story keeps every text run out of the bands Instagram covers', () => {
  const { safe, height } = CARD_LAYOUT.story;
  for (const { scroll, schoolDay } of [
    { scroll: false, schoolDay: true }, { scroll: true, schoolDay: true },
    { scroll: false, schoolDay: false }, { scroll: true, schoolDay: false },
  ]) {
    const model = { ...card('warning-day', { schoolDay }).model, scroll };
    const canvas = createCanvas(CARD_LAYOUT.width, height);
    const runs = drawDailyStory(canvas.getContext('2d'), model, env);
    assert.ok(runs.length > 0);
    for (const { box, text } of runs) {
      assert.ok(box.y >= safe.top && box.y + box.h <= height - safe.bottom, `"${text}" at ${box.y.toFixed(1)}–${(box.y + box.h).toFixed(1)} is under Instagram's UI`);
    }
  }
});

test('no text run leaves its layout box, even with the longest title', () => {
  const long = card('warning-day').model;
  const verdict = 'Severe storms with large hail and damaging winds possible — watch likely across the region this afternoon and evening';
  const advice = 'Wear light, breathable clothes for the whole afternoon and a rain jacket. Bring an umbrella for the walk home after practice.';
  const cases = [long, {
    ...long,
    scroll: true,
    footer: { ...long.footer, updated: 'Open-Meteo forecast and SPC outlook, updated 11:45 AM' },
    cover: {
      ...long.cover,
      main: 'Extreme Wind Warning for the whole of southern Westchester County',
      head: verdict,
      advice,
      action: 'In force until 11:45 PM Wednesday. Follow NWS warnings and stay indoors away from windows until it ends.',
    },
  }, { ...card('cold-and-sunny').model, cover: { ...card('cold-and-sunny').model.cover, topic: 'quiet', main: verdict, head: null, advice } },
  { ...card('rain-after-lunch').model, cover: { ...card('rain-after-lunch').model.cover, main: 'Midnight to 11 AM', head: verdict, advice } }];
  for (const model of cases) {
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
    const runs = drawDailyCard(ctx, model, env);
    assert.equal(drawn.length, runs.length);
    drawn.forEach((run, index) => {
      const { box, text } = runs[index];
      assert.equal(run.text, text);
      assert.ok(run.left >= box.x - 0.5 && run.right <= box.x + box.w + 0.5, `"${text}" spans ${run.left.toFixed(1)}–${run.right.toFixed(1)}, box ${box.x.toFixed(1)}–${(box.x + box.w).toFixed(1)}`);
      assert.ok(run.y >= box.y && run.y <= box.y + box.h, `"${text}" at y ${run.y.toFixed(1)} outside ${box.y.toFixed(1)}–${(box.y + box.h).toFixed(1)}`);
      // Inside the margins, so the profile grid's 3:4 crop keeps every word.
      assert.ok(box.x >= 70 && box.x + box.w <= CARD_LAYOUT.width - 70 && box.y >= 0 && box.y + box.h <= CARD_LAYOUT.height, `"${text}" box leaves the margins`);
    });
  }
});
