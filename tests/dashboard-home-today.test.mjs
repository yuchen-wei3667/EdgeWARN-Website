import assert from 'node:assert/strict';
import test from 'node:test';

import {
  alertMotion, buildStrip, otherOutlookRows, radarSummary, severeOutlookValue, skyFor, statusLine, warningAreaPhrase, warningHeadline,
} from '../src/components/Dashboard/home/today.ts';

const source = (data, extra = {}) => ({ data, updatedAt: '2026-11-06T16:00:00Z', error: null, loading: false, stale: false, ...extra });
const NOW = Date.parse('2026-11-06T16:04:00Z');
const alert = (event, properties = {}) => ({ id: event, type: 'Feature', geometry: null, properties: { id: event, event, description: '', ...properties } });

test('the sky follows the current condition, and a nearby storm cell outranks it', () => {
  assert.equal(skyFor('clear-day', false), 'clear-day');
  assert.equal(skyFor('clear-night', false), 'clear-night');
  assert.equal(skyFor('partly-cloudy-day', false), 'partly-cloudy');
  assert.equal(skyFor('partly-cloudy-night', false), 'partly-cloudy');
  assert.equal(skyFor('cloud-night', false), 'overcast');
  assert.equal(skyFor('heavy-rain', false), 'rain');
  assert.equal(skyFor('freezing-rain', false), 'rain');
  assert.equal(skyFor('sleet', false), 'snow');
  assert.equal(skyFor('fog', false), 'fog');
  assert.equal(skyFor('thunder', false), 'thunderstorm');
  assert.equal(skyFor('clear-day', true), 'thunderstorm');
  assert.equal(skyFor(null, false), 'partly-cloudy');
});

test('status: clear only when alerts and outlooks were both checked; freshness is not in the pill', () => {
  assert.deepEqual(statusLine(source([]), source([])), { tone: 'ok', text: 'No warnings, watches or severe outlooks' });
  assert.equal(statusLine(source([]), source([], { updatedAt: null, loading: true })).text, 'No warnings or watches');
  assert.equal(statusLine(source([], { updatedAt: null, loading: true }), source([])).tone, 'pending');
});

test('status: a failed, partial or missing alert check is never green', () => {
  const failed = statusLine(source([], { updatedAt: null, error: 'x' }), source([]));
  assert.deepEqual(failed, { tone: 'unknown', text: 'Can’t check alerts right now' });
  // The NWS point source failed but another answered: still not an all-clear.
  assert.equal(statusLine(source([], { error: 'partial' }), source([])).tone, 'unknown');
  // Never checked and not loading (for example EdgeWARN Core and NWS both down before the first poll).
  assert.equal(statusLine(source([], { updatedAt: null }), source([])).tone, 'unknown');
  // Alerts that did arrive are still shown.
  assert.equal(statusLine(source([alert('Wind Advisory')], { error: 'partial' }), source([])).text, 'Wind Advisory in effect');
});

test('status: alerts outrank outlooks, and general thunderstorms are not a severe outlook', () => {
  const tstm = { kind: 'spc', title: 'Severe Weather', summary: 'Thunderstorms are possible today.', technical: '', priority: 1, level: 'TSTM' };
  const mrgl = { ...tstm, summary: 'Isolated severe thunderstorms are possible today.', priority: 2, level: 'MRGL' };
  assert.equal(statusLine(source([]), source([tstm]), NOW).tone, 'ok');
  assert.equal(statusLine(source([]), source([mrgl]), NOW).text, 'Isolated severe thunderstorms are possible today');
  assert.equal(statusLine(source([alert('Wind Advisory')]), source([mrgl]), NOW).text, 'Wind Advisory in effect');
  assert.equal(statusLine(source([alert('Wind Advisory'), alert('Frost Advisory')]), source([]), NOW).text, 'Wind Advisory and 1 more alert in effect');
});

function hour(iso, temperature, extra = {}) {
  return { time: iso, label: new Date(iso).toISOString().slice(11, 16), temperature, category: 'partly-cloudy-day', precipitation: 0, isNow: false, ...extra };
}

// Scarsdale, NY in early November: the sun sets near 21:40 UTC.
const LAT = 40.99, LON = -73.78;
const afternoon = Array.from({ length: 12 }, (_, index) => hour(new Date(Date.parse('2026-11-06T16:00:00Z') + index * 3_600_000).toISOString(), 63 - index));

test('the strip marks night from the sun, with the band starting at sunset', () => {
  const strip = buildStrip(afternoon, LAT, LON, NOW);
  assert.equal(strip.hours.length, 12);
  assert.equal(strip.hours[0].night, false);
  assert.equal(strip.hours[11].night, true);
  assert.equal(strip.night.label, 'Sunset');
  assert.ok(strip.night.from > 0 && strip.night.from < 1);
  assert.equal(strip.night.to, 1);
  assert.equal(strip.hours[0].y, 0);
  assert.equal(strip.hours[11].y, 1);
  assert.equal(strip.low, 52);
  assert.equal(strip.high, 63);
  assert.match(strip.path, /^M50 8C/);
  assert.match(strip.ariaLabel, /^Temperatures: now 63, /);
});

test('the strip summary names the rain timing, or says none is expected', () => {
  assert.equal(buildStrip(afternoon, LAT, LON, NOW).summary, 'No rain expected');
  const wetNow = afternoon.map((item, index) => ({ ...item, precipitation: index < 4 ? 80 : 5, category: index < 4 ? 'rain' : 'cloud' }));
  const strip = buildStrip(wetNow, LAT, LON, NOW);
  assert.equal(strip.summary, `Rain until about ${wetNow[4].label}`);
  assert.equal(strip.showPop, true);
  const later = afternoon.map((item, index) => ({ ...item, precipitation: index === 6 ? 70 : 0 }));
  assert.equal(buildStrip(later, LAT, LON, NOW).summary, `Rain likely from about ${later[6].label}`);
  const cold = afternoon.map(item => ({ ...item, temperature: 30, precipitation: 0 }));
  assert.equal(buildStrip(cold, LAT, LON, NOW).summary, 'No rain or snow expected');
  assert.equal(buildStrip(afternoon.map(item => ({ ...item, precipitation: null })), LAT, LON, NOW).summary, null);
  assert.equal(buildStrip([], LAT, LON, NOW), null);
});

test('details rows: SPC category, flooding and winter outlooks', () => {
  const slight = { kind: 'spc', title: '', summary: '', technical: '', priority: 3, level: 'SLGT' };
  assert.equal(severeOutlookValue(source([slight])), 'Slight risk (2 of 5)');
  assert.equal(severeOutlookValue(source([{ ...slight, level: 'TSTM', priority: 1 }])), 'None for your area');
  assert.equal(severeOutlookValue(source([], { updatedAt: null, loading: true })), 'Checking');
  assert.equal(severeOutlookValue(source([], { error: 'Some outlook sources are unavailable.' })), 'Unavailable');
  assert.deepEqual(otherOutlookRows([
    { kind: 'wpc-ero', title: '', summary: '', technical: '', priority: 3, level: 'Slight' },
    { kind: 'wpc-winter', title: '', summary: '', technical: '', priority: 2, level: 'MINOR' },
  ]), [['Flooding outlook', 'Slight risk (2 of 4)'], ['Winter outlook', 'Minor impacts']]);
});

test('radar caption only claims what the storm tracker or the point reading shows', () => {
  const storm = { id: 1, lat: 0, lon: 0, distanceMiles: 12, direction: 'SW', motion: 'NE at 35 mph', probability: 70, label: 'Strong Thunderstorm' };
  assert.equal(radarSummary(source([storm]), 0), 'Strong storm 12 mi SW, moving NE at 35 mph');
  assert.equal(radarSummary(source([]), 0.2), 'Precipitation at your location');
  assert.equal(radarSummary(source([]), 0), 'No storms nearby');
  assert.equal(radarSummary(source([], { updatedAt: null, loading: true }), null), null);
});

test('warning wording: a short instruction, the area phrase and the storm motion', () => {
  assert.equal(warningHeadline(alert('Tornado Warning')), 'Take cover now.');
  assert.equal(warningHeadline(alert('Severe Thunderstorm Warning')), 'Move indoors now.');
  assert.equal(warningHeadline(alert('Flash Flood Warning')), 'Move to higher ground.');
  assert.equal(warningHeadline(alert('Tornado Watch')), 'Be ready to act.');
  assert.equal(warningHeadline(alert('Special Weather Statement')), 'A strong storm is near.');
  assert.equal(warningAreaPhrase('Tornado Warning'), 'is inside the warning area');
  assert.equal(warningAreaPhrase('Severe Thunderstorm Watch'), 'is inside the watch area');
  assert.equal(warningAreaPhrase('Special Weather Statement'), null);
  assert.equal(alertMotion(alert('Tornado Warning', { description: 'A severe thunderstorm capable of producing a tornado was located near Yonkers, moving northeast at 35 mph.' })), 'NE at 35 mph');
  assert.equal(alertMotion(alert('Tornado Warning')), null);
});
