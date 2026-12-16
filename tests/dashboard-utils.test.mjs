import assert from 'node:assert/strict';
import test from 'node:test';

import { sortDashboardAlerts } from '@edgewarn/web-utils/alerts';
import { interpretOutlook } from '../src/components/Dashboard/utils/hazardInterpretation.ts';
import { hourlyHazardLabel, summarizeHazardWindow } from '../src/components/Dashboard/utils/hazardTiming.ts';
import { describeDiscussion, extractDiscussionSummary, extractPrimaryHazards, localDiscussionsAtPoint } from '../src/components/Dashboard/utils/loadDiscussions.ts';
import { shouldDeferLocationUrlSync } from '../src/components/Dashboard/utils/locationParam.ts';
import { alertsForHourlyCard, withoutDuplicateNextHour } from '../src/components/Dashboard/utils/hourlyDisplay.ts';

function alert(event, severity, expires = '2026-09-11T18:00:00Z') {
  return { id: event, type: 'Feature', geometry: null, properties: { event, severity, expires } };
}

test('dashboard alert priority puts life-threatening warnings first', () => {
  const sorted = sortDashboardAlerts([
    alert('Flood Advisory', 'Moderate'),
    alert('Severe Thunderstorm Warning', 'Severe'),
    alert('Tornado Warning', 'Extreme'),
  ]);
  assert.deepEqual(sorted.map(item => item.properties.event), ['Tornado Warning', 'Severe Thunderstorm Warning', 'Flood Advisory']);
});

test('official outlook categories receive plain-language interpretations', () => {
  assert.match(interpretOutlook('spc', 'ENH').summary, /severe thunderstorms/i);
  assert.match(interpretOutlook('wpc-ero', 'Moderate Risk').summary, /flash flood/i);
  assert.match(interpretOutlook('wpc-winter', 'MAJOR').summary, /winter-weather/i);
  assert.equal(interpretOutlook('spc', 'UNKNOWN'), null);
});

test('hourly hazard timeline does not invent minute-level precision', () => {
  const hours = [
    { label: 'Now', category: 'clear-day', precipitation: 10 },
    { label: '3 PM', category: 'thunder', precipitation: 70 },
    { label: '5 PM', category: 'rain', precipitation: 80 },
  ];
  assert.equal(hourlyHazardLabel(hours[0]), 'Quiet');
  assert.equal(summarizeHazardWindow(hours), 'Thunderstorms possible from about 3 PM through 5 PM.');
});

test('dashboard discussions include only real SPC and WPC polygons covering the selected location', () => {
  const covering = { type: 'Polygon', coordinates: [[[-101, 41], [-99, 41], [-99, 43], [-101, 43], [-101, 41]]] };
  const elsewhere = { type: 'Polygon', coordinates: [[[-90, 41], [-88, 41], [-88, 43], [-90, 43], [-90, 41]]] };
  const location = { lat: 42, lon: -100, name: 'Test', source: 'manual' };
  const spc = { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: covering, properties: { name: 'MD 0123', popupinfo: 'https://www.spc.noaa.gov/products/md/md0123.html' } },
    { type: 'Feature', geometry: covering, properties: { name: 'MD 0124', isTestData: true } },
    { type: 'Feature', geometry: elsewhere, properties: { name: 'MD 0125' } },
  ] };
  const wpc = { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: covering, properties: { mpdNumber: '0042', mpdType: 'Flash flooding likely', discussionUrl: 'https://www.wpc.ncep.noaa.gov/archives/metwatch/2026/mcd0042.html' } },
  ] };
  const discussions = localDiscussionsAtPoint(location, spc, wpc);
  assert.deepEqual(discussions.map(item => item.source), ['SPC', 'WPC']);
  assert.equal(discussions[0].summary, 'Severe weather is being monitored in your area.');
  assert.deepEqual(discussions[0].hazards, ['severe thunderstorms']);
  assert.equal(discussions[1].summary, 'Flash flooding is likely in your area.');
  assert.deepEqual(discussions[1].hazards, ['heavy rainfall', 'flash flooding']);
});

test('discussion summaries are extracted without the following technical discussion', () => {
  assert.equal(extractDiscussionSummary('SUMMARY...Storms may intensify this afternoon\n with damaging winds possible.\n\nDISCUSSION...Technical details'), 'Storms may intensify this afternoon with damaging winds possible.');
});

test('raw SPC bulletin fields become concise weather guidance', () => {
  const raw = 'Visit www.spc.noaa.gov/products/md/md2286.html for more info. Mesoscale Discussion 2286 Issued: 0252 PM CDT Sat Sep 12 2026 Areas affected — southern Kansas into northwest Oklahoma Concerning — Severe potential — Watch likely Valid 121952Z - 122145Z';
  assert.equal(describeDiscussion(raw, 'SPC'), 'Severe thunderstorms are possible from southern Kansas into northwest Oklahoma. A watch is likely.');
  assert.deepEqual(extractPrimaryHazards(raw, 'SPC'), ['severe thunderstorms']);
});

test('primary hazards reflect specific threats stated in the bulletin summary', () => {
  const raw = 'SUMMARY...Storms may produce large hail and damaging wind gusts.\n\nDISCUSSION...A low tornado risk exists.';
  assert.deepEqual(extractPrimaryHazards(raw, 'SPC'), ['large hail', 'damaging winds']);
});

test('dashboard does not overwrite a newly requested URL location with stale state', () => {
  const requested = '35.0000,-97.0000';
  assert.equal(shouldDeferLocationUrlSync(requested, requested, 40, -75), true);
  assert.equal(shouldDeferLocationUrlSync(requested, requested, 35, -97), false);
  assert.equal(shouldDeferLocationUrlSync(requested, null, 40, -75), false);
});

function hourlyHour(time, isNow = false) {
  return { time, label: isNow ? 'Now' : time, temperature: 70, wind: '', windDirectionDegrees: null, windSpeedMph: null, shortForecast: '', humidity: null, precipitation: null, category: 'clear-day', isNow };
}

test('Now uses the live clock for active alert accents despite an older forecast period', () => {
  const now = Date.parse('2026-09-21T14:20:00-04:00');
  const makeAlert = (id, onset, ends) => ({
    id, properties: {
      status: 'Actual', messageType: 'Alert', event: 'Flood Warning', severity: 'Severe',
      sent: '2026-09-21T13:00:00-04:00', effective: onset, onset, ends, expires: ends,
    },
  });
  const active = makeAlert('active', '2026-09-21T14:10:00-04:00', '2026-09-21T14:40:00-04:00');
  const upcoming = makeAlert('upcoming', '2026-09-21T15:10:00-04:00', '2026-09-21T15:40:00-04:00');
  const alerts = [active, upcoming];

  assert.deepEqual(alertsForHourlyCard(alerts, hourlyHour('2026-09-21T13:00:00-04:00', true), now).map(item => item.id), ['active']);
  assert.deepEqual(alertsForHourlyCard(alerts, hourlyHour('2026-09-21T15:00:00-04:00'), now).map(item => item.id), ['upcoming']);
});

test('hour after Now is removed once the clock has entered its forecast hour', () => {
  const hours = [
    hourlyHour('2026-09-21T13:00:00-04:00', true),
    hourlyHour('2026-09-21T14:00:00-04:00'),
    hourlyHour('2026-09-21T15:00:00-04:00'),
  ];
  const now = Date.parse('2026-09-21T14:20:00-04:00');
  assert.deepEqual(
    withoutDuplicateNextHour(hours, now).map(hour => hour.time),
    ['2026-09-21T13:00:00-04:00', '2026-09-21T15:00:00-04:00'],
  );
});

test('hour after Now is kept while the clock is still in an earlier hour', () => {
  const hours = [
    hourlyHour('2026-09-21T13:00:00-04:00', true),
    hourlyHour('2026-09-21T14:00:00-04:00'),
    hourlyHour('2026-09-21T15:00:00-04:00'),
  ];
  const now = Date.parse('2026-09-21T13:50:00-04:00');
  assert.equal(withoutDuplicateNextHour(hours, now).length, 3);
});

test('hour removal leaves lists without a Now card untouched', () => {
  const hours = [hourlyHour('2026-09-21T14:00:00-04:00'), hourlyHour('2026-09-21T15:00:00-04:00')];
  const now = Date.parse('2026-09-21T14:20:00-04:00');
  assert.equal(withoutDuplicateNextHour(hours, now).length, 2);
});

test('home outlooks: heat and cold outlook picks the strongest forecast day', async () => {
  const { temperatureOutlook } = await import('../src/components/Dashboard/utils/homeOutlooks.ts');
  const forecast = { daily: [{ day: 'Fri', high: 96, low: 70 }, { day: 'Sat', high: 106, low: 72 }, { day: 'Sun', high: 80, low: 20 }] };
  const top = temperatureOutlook(forecast);
  assert.equal(top.title, 'Dangerous Heat');
  assert.match(top.summary, /^Sat: high near 106°F/);
  assert.equal(temperatureOutlook({ daily: [{ day: 'Fri', high: 75, low: 50 }] }), null);
  assert.equal(temperatureOutlook(null), null);
});

test('data age labels and the ink picker', async () => {
  const { dataAgeLabel } = await import('../src/components/Dashboard/utils/dataAge.ts');
  const { readableInk } = await import('../src/components/Dashboard/utils/eventInk.ts');
  const now = Date.parse('2026-10-02T12:00:00Z');
  assert.equal(dataAgeLabel(null, now), 'waiting');
  assert.equal(dataAgeLabel('2026-10-02T11:59:40Z', now), 'just now');
  assert.equal(dataAgeLabel('2026-10-02T11:58:00Z', now), '2 min');
  assert.equal(dataAgeLabel('2026-10-02T09:00:00Z', now), '3 h');
  assert.equal(readableInk('#FFA500'), '#000000');
  assert.equal(readableInk('#8B0000'), '#ffffff');
});

test('an expired SPC or WPC discussion no longer covers the location', async () => {
  const { localDiscussionsAtPoint, activeDiscussions } = await import('../src/components/Dashboard/utils/loadDiscussions.ts');
  const square = { type: 'Polygon', coordinates: [[[-80, 40], [-70, 40], [-70, 45], [-80, 45], [-80, 40]]] };
  const location = { lat: 42, lon: -75 };
  const spc = { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'MD 1', geometry: square, properties: { name: 'MD 1', folderpath: 'Valid 071200Z - 071400Z' } }] };
  const wpc = { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'wpc-mpd-0001', geometry: square, properties: { mpdNumber: '0001', validEnd: '071400', mpdType: 'Flash Flooding Likely' } }] };
  const before = Date.parse('2026-11-07T13:00:00Z');
  const after = Date.parse('2026-11-07T14:30:00Z');
  const live = localDiscussionsAtPoint(location, spc, wpc, before);
  assert.equal(live.length, 2);
  assert.equal(localDiscussionsAtPoint(location, spc, wpc, after).length, 0);
  assert.equal(activeDiscussions(live, after).length, 0);
  assert.equal(activeDiscussions(live, before).length, 2);
});
