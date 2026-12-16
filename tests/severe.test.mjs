import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWeek, dayLabel, eroRatio, mainThreat, selectTop, severeGusts, sourceErrors, spcRatio,
} from '../src/components/Dashboard/extreme-weather/severe.ts';
import { hazardParts } from '@edgewarn/web-utils/alerts';
import { isSevereTabHazard } from '../src/utils/alerts/severe-scope.ts';

const ZONE = 'America/New_York';
// Wednesday 2026-09-30, 2 PM EDT.
const NOW = new Date('2026-09-30T18:00:00Z');
const FULL = { spc: [0, 1, 2], ero: [0, 1, 2] };

const hazard = overrides => ({
  type: 'severe', level: 'Elevated', dayIndex: 0, headline: '', summary: '', officialSource: 'SPC',
  officialCategory: 'SLGT', probability: null, affectsPoint: true, distanceKm: 0, sourceUpdatedAt: null, ...overrides,
});
const spc = (dayIndex, code) => hazard({ dayIndex, officialCategory: code });
const ero = (dayIndex, name) => hazard({ type: 'flood', dayIndex, officialSource: 'WPC', officialCategory: `${name} Risk` });
const prob = (dayIndex, kind, probability) => hazard({ dayIndex, officialCategory: `${kind} ${probability}%`, probability });

let alertCount = 0;
const alert = (event, { description = '', headline = '', ends = '2026-09-30T19:45:00Z' } = {}) => ({
  id: `urn:${alertCount += 1}`, type: 'Feature', geometry: null,
  properties: { id: `urn:${alertCount}`, event, description, headline, instruction: '', expires: ends, ends, sent: '2026-09-30T18:00:00Z', severity: 'Severe' },
});
const top = (input = {}) => selectTop({ alerts: [], hazards: [], coverage: FULL, discussions: [], now: NOW, zone: ZONE, ...input });

test('dayLabel says Today, Tomorrow, then the short weekday', () => {
  assert.deepEqual([0, 1, 2, 3, 6].map(day => dayLabel(day, NOW, ZONE)), ['Today', 'Tomorrow', 'Fri', 'Sat', 'Tue']);
  // 11:30 PM EDT is still Wednesday in New York, though Thursday in UTC.
  assert.equal(dayLabel(2, new Date('2026-10-01T03:30:00Z'), ZONE), 'Fri');
});

test('bar ratios follow the official scales', () => {
  assert.equal(spcRatio('TSTM'), null);
  assert.equal(spcRatio('SLGT'), 2 / 5);
  assert.equal(spcRatio('HIGH'), 1);
  assert.equal(eroRatio('MRGL'), 1 / 4);
  assert.equal(eroRatio('HIGH'), 1);
});

test('a tornado warning tops the page in its own words', () => {
  const t = top({ alerts: [alert('Severe Thunderstorm Warning'), alert('Tornado Warning')] });
  assert.equal(t.kind, 'warning');
  assert.equal(t.event, 'tor');
  assert.equal(t.command, 'Go to a basement or an interior room on the lowest floor now.');
  assert.equal(t.until, '3:45 PM');
  assert.deepEqual(t.others.map(line => line.event), ['Severe Thunderstorm Warning']);
  assert.equal(t.announcement, 'Tornado Warning until 3:45 PM. Go to a basement or an interior room on the lowest floor now.');
});

test('confirmed tornadoes and flash flood emergencies get the emergency band', () => {
  const tornado = top({ alerts: [alert('Tornado Warning', { description: '\nSOURCE...Weather spotters confirmed tornado.\n' })] });
  assert.equal(tornado.kind, 'emergency');
  assert.equal(tornado.band, 'Take cover now');
  const flood = top({ alerts: [alert('Flash Flood Warning', { description: 'This is a FLASH FLOOD EMERGENCY for Raleigh.' })] });
  assert.equal(flood.kind, 'emergency');
  assert.equal(flood.event, 'ffw');
  assert.equal(flood.band, 'Get to higher ground now');
});

test('severe thunderstorm warnings carry the parsed hazard line', () => {
  const t = top({ alerts: [alert('Severe Thunderstorm Warning', { description: '\nMAX WIND GUST...70 MPH\nMAX HAIL SIZE...1.75 IN\n' })] });
  assert.equal(t.hazards, 'Up to 70 mph winds and 1.75 inch hail.');
});

test('watches get a watch sign; advisories never reach the sign', () => {
  const t = top({ alerts: [alert('Flood Advisory'), alert('Severe Thunderstorm Watch'), alert('Tornado Watch')] });
  assert.equal(t.kind, 'watch');
  assert.equal(t.event, 'toa');
  assert.deepEqual(t.others.map(line => line.event), ['Severe Thunderstorm Watch']);
});

test('the outlook sign names the worst day, earliest on ties', () => {
  const t = top({ hazards: [spc(0, 'MRGL'), spc(1, 'ENH'), spc(2, 'ENH'), prob(1, 'wind', 30), prob(1, 'tornado', 5)] });
  assert.equal(t.kind, 'outlook');
  assert.equal(t.category, 'spc-enh');
  assert.equal(t.headline, 'Numerous severe storms tomorrow');
  assert.equal(t.official, 'SPC Enhanced risk, 3 of 5.');
  assert.equal(t.threat, 'Damaging wind is the main threat.');
  assert.equal(t.command, 'Keep alerts turned on tomorrow and know where you’d shelter.');
});

test('a flood outlook leads only when it sits higher on its own scale', () => {
  const t = top({ hazards: [spc(0, 'SLGT'), ero(2, 'Moderate')] });
  assert.equal(t.source, 'WPC');
  assert.equal(t.headline, 'Numerous flash floods on Fri');
  assert.equal(t.also, 'Also: scattered severe storms possible today (SPC Slight risk, 2 of 5).');
});

test('calm days say one thing, and marginal risk stays in the calm line', () => {
  assert.equal(top().message, 'No severe storms or flooding expected through Fri.');
  assert.equal(top({ hazards: [spc(1, 'MRGL')] }).message, 'Isolated severe storms possible tomorrow (SPC Marginal risk, 1 of 5). Nothing more through Fri.');
  assert.equal(top({ coverage: { spc: [0], ero: [0, 1, 2] } }).message, 'No severe weather alerts for your location right now.');
});

test('the main threat is the hazard with the highest categorical equivalent', () => {
  assert.equal(mainThreat([prob(0, 'tornado', 5), prob(0, 'wind', 15)], 0).kind, 'tornado');
  assert.equal(mainThreat([prob(0, 'tornado', 5), prob(0, 'wind', 30)], 0).kind, 'wind');
  assert.equal(mainThreat([prob(0, 'hail', 15)], 1), null);
});

test('the week collapses empty runs and never draws Days 4–7', () => {
  const week = buildWeek([spc(0, 'SLGT'), spc(1, 'TSTM')], FULL, [], NOW, ZONE);
  assert.deepEqual(week.storms.rows.map(row => [row.kind, row.day]), [['level', 'Today'], ['tstm', 'Tomorrow'], ['quiet', 'Fri']]);
  assert.equal(week.storms.rows[0].official, 'SPC Slight risk (2 of 5)');
  assert.equal(week.flood.empty, 'No flooding risk in WPC’s outlook through Fri.');
  assert.equal(week.beyond.days, 'Sat to Tue');

  const partial = buildWeek([ero(0, 'Marginal')], { spc: [0, 1, 2], ero: [0] }, [], NOW, ZONE);
  assert.deepEqual(partial.flood.rows.map(row => [row.kind, row.day, row.text ?? row.verdict]), [
    ['level', 'Today', 'Isolated flash flooding possible'],
    ['quiet', 'Tomorrow, Fri', 'WPC rainfall outlook unavailable right now'],
  ]);
  // A collapsed run spans one chart column per day it covers.
  assert.equal(partial.flood.rows[1].span, 2);
  assert.equal(week.storms.rows[2].span, 1);
});

test('only severe-criterion forecast gusts reach the page', () => {
  const day = wind => ({ key: wind, day: '', date: '', high: null, low: null, wind, precipitation: null, category: 'clear', shortForecast: '' });
  assert.deepEqual(severeGusts([day('10 to 20 mph'), day('30 to 60 mph'), day('45 mph')]), [{ dayIndex: 1, mph: 60 }]);
  const week = buildWeek([], FULL, [day('10 mph'), day('60 mph')], NOW, ZONE);
  assert.deepEqual(week.storms.rows.map(row => [row.day, row.notes]), [['Today', []], ['Tomorrow', ['NWS forecast: gusts near 60 mph']], ['Fri', []]]);
  assert.equal(isSevereTabHazard(hazard({ type: 'wind' })), false);
});

test('source errors become one plain line each and ignore winter outlooks', () => {
  assert.deepEqual(sourceErrors(['SPC Day 1 outlook is unavailable.', 'SPC Day 2 tornado outlook is unavailable.', 'Winter storm outlook Day 1 is unavailable.'], null),
    ['Can’t load SPC outlooks right now. Warnings below are still live.']);
});

test('hazardParts keeps the dashboard home wording', () => {
  assert.deepEqual(hazardParts(alert('Tornado Warning', { description: '\nSOURCE...Radar indicated rotation.\nMAX HAIL SIZE...1.00 IN\n' })), ['1.00 IN hail', 'radar-indicated rotation']);
});
