import assert from 'node:assert/strict';
import test from 'node:test';
import { assessHour, buildTop, coldRisk, findStretch, formatTemp, heatRisk, overnightLows, riskWindow, summarizeDays, windowText } from '../src/components/Dashboard/heat-cold/heatCold.ts';

const ZONE = 'America/New_York';
// 2026-07-14 00:00 UTC is 8 PM EDT on the 13th.
const at = (offsetHours, base = '2026-07-14T04:00:00Z') => new Date(Date.parse(base) + offsetHours * 3_600_000).toISOString();
const hour = (temperature, apparentTemperature = temperature, time = at(0)) => ({ time, temperature, apparentTemperature, humidity: 50, windSpeed: 5 });
const series = (feels, base) => feels.map((value, index) => hour(value, value, at(index, base)));

test('heat and cold risk levels follow feels-like thresholds', () => {
  assert.equal(heatRisk(103), 'High');
  assert.equal(heatRisk(88), 'Low');
  assert.equal(heatRisk(110), 'Extreme');
  assert.equal(coldRisk(-8), 'High');
  assert.equal(coldRisk(45), 'Low');
  assert.equal(coldRisk(-20), 'Extreme');
});

test('assessHour grades heat and cold with one function', () => {
  assert.deepEqual(assessHour(hour(94, 103)), { season: 'heat', level: 'High' });
  assert.deepEqual(assessHour(hour(30, 12)), { season: 'cold', level: 'Moderate' });
  assert.deepEqual(assessHour(hour(70)), { season: null, level: 'Low' });
});

test('riskWindow returns the first contiguous run at or above the level', () => {
  const hours = series([88, 101, 104, 103, 95, 102, 101]);
  const window = riskWindow(hours, 'heat', 'High');
  assert.equal(window.start, hours[1].time);
  assert.equal(window.end, at(4));
  assert.equal(riskWindow(series([70, 72]), 'heat', 'Moderate'), null);
});

test('window text collapses a shared AM/PM', () => {
  assert.equal(windowText('2026-07-14T17:00:00Z', '2026-07-14T22:00:00Z', ZONE), '1 to 6 PM');
  assert.equal(windowText('2026-07-14T15:00:00Z', '2026-07-14T18:00:00Z', ZONE), '11 AM to 2 PM');
});

test('overnight low is the coldest hour from 6 PM to 9 AM, not the last hour of the calendar day', () => {
  const base = '2026-07-14T18:00:00Z'; // 2 PM EDT
  const hours = Array.from({ length: 24 }, (_, i) => hour(i === 16 ? 66 : 80, 80, at(i, base)));
  const [tonight] = overnightLows(hours, ZONE);
  assert.equal(tonight.lowAir, 66);
  assert.equal(tonight.lowAirTime, at(16, base));
});

test('stretch groups consecutive risky days', () => {
  const day = (label, level, season = 'heat') => ({ key: label, label, level, season });
  assert.deepEqual(findStretch([day('Mon', 'High'), day('Tue', 'Low', null), day('Wed', 'Moderate'), day('Thu', 'High'), day('Fri', 'Moderate')]), { kind: 'run', season: 'heat', from: 'Wed', to: 'Fri' });
  assert.deepEqual(findStretch([day('Mon', 'High'), day('Tue', 'Low', null), day('Wed', 'Moderate')]), { kind: 'count', season: 'heat', count: 2 });
  assert.equal(findStretch([day('Mon', 'High'), day('Tue', 'Low', null)]), null);
});

test('summarizeDays labels the first day Today and flags partial days', () => {
  const days = summarizeDays(series([80, 85, 95]), ZONE);
  assert.equal(days[0].label, 'Today');
  assert.equal(days[0].partial, true);
  assert.equal(days[0].level, 'Moderate');
});

test('the sign is a calm line on a low day and incomplete data raises no alarm', () => {
  const calm = buildTop(series(Array.from({ length: 24 }, () => 70)), ZONE, 'F', []);
  assert.equal(calm.kind, 'calm');
  assert.match(calm.message, /No heat or cold concerns/);
  const partial = buildTop(series([104, 104]), ZONE, 'F', []);
  assert.equal(partial.kind, 'calm');
  assert.match(partial.message, /missing/);
});

test('the sign picks the more severe season and names the other one', () => {
  const feels = Array.from({ length: 24 }, (_, i) => i === 3 ? 104 : i === 20 ? 20 : 70);
  const top = buildTop(series(feels), ZONE, 'F', []);
  assert.equal(top.kind, 'sign');
  assert.equal(top.sign.season, 'heat');
  assert.equal(top.sign.level, 'High');
  assert.match(top.sign.also, /Cold risk also reaches Moderate/);
  assert.match(top.sign.command, /^Stay out of the sun/);
});

test('an official alert becomes the sign and keeps its own season', () => {
  const alerts = [{ event: 'Extreme Cold Warning', id: 'abc', until: '2026-07-15T12:00:00Z' }];
  const top = buildTop(series(Array.from({ length: 24 }, () => 70)), ZONE, 'F', alerts);
  assert.equal(top.kind, 'sign');
  assert.equal(top.sign.official.primary.event, 'Extreme Cold Warning');
  assert.equal(top.sign.season, 'cold');
  assert.equal(top.sign.level, 'Extreme');
});

test('temperatures convert for the selected unit', () => {
  assert.equal(formatTemp(104, 'F'), '104°F');
  assert.equal(formatTemp(104, 'C'), '40°C');
  assert.equal(formatTemp(null, 'F'), '—');
});
