import assert from 'node:assert/strict';
import test from 'node:test';

import { loadLocationAlerts } from '../src/components/Dashboard/utils/loadAlerts.ts';
import { loadOutlookHits } from '../src/components/Dashboard/utils/loadOutlooks.ts';
import { loadStormProbImpacts } from '../src/components/Dashboard/utils/loadStormProb.ts';
import { json, stubFetch } from './helpers/fetchStub.mjs';

// The dashboard's data loaders against stubbed sources: alerts at the home location, the day 1 outlooks
// and StormProb impacts from a storm-cell snapshot.

const HOME = { lat: 35.4, lon: -97.6 };
const box = (lon, lat, size = 0.5) => ({
  type: 'Polygon',
  coordinates: [[[lon - size, lat - size], [lon + size, lat - size], [lon + size, lat + size], [lon - size, lat + size], [lon - size, lat - size]]],
});

// --- loadLocationAlerts -----------------------------------------------------------------------

const nwsAlert = (id, event, extra = {}) => ({
  id: `https://api.weather.gov/alerts/${id}`,
  type: 'Feature',
  geometry: box(HOME.lon, HOME.lat),
  properties: {
    id,
    '@id': `https://api.weather.gov/alerts/${id}`,
    event,
    severity: 'Severe',
    urgency: 'Immediate',
    certainty: 'Observed',
    headline: `${event} from the point source`,
    effective: '2026-12-01T12:00:00Z',
    onset: '2026-12-01T12:00:00Z',
    expires: '2099-12-01T13:00:00Z',
    ends: null,
    sent: '2026-12-01T12:00:00Z',
    status: 'Actual',
    messageType: 'Alert',
    areaDesc: 'Oklahoma County',
    parameters: {},
    ...extra,
  },
});
const POINT_URL = 'https://api.weather.gov/alerts/active?point=35.4000,-97.6000';
const isWwa = url => url.startsWith('https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/');

test('alerts: the NWS point alerts are returned in dashboard order and marked complete', async () => {
  stubFetch(url => {
    if (url === POINT_URL) return json({ type: 'FeatureCollection', features: [nwsAlert('a1', 'Wind Advisory'), nwsAlert('a2', 'Tornado Warning')] });
    if (isWwa(url)) return new Response('', { status: 500 });
    return new Response('', { status: 404 });
  });
  const { alerts, complete } = await loadLocationAlerts(HOME, null);
  assert.equal(complete, true);
  assert.deepEqual(alerts.map(a => a.properties.event), ['Tornado Warning', 'Wind Advisory']);
});

test('alerts: with the point source down the list is not complete, and with every source down it throws', async () => {
  stubFetch(url => (isWwa(url) ? json({ type: 'FeatureCollection', features: [] }) : new Response('', { status: 503 })));
  const partial = await loadLocationAlerts(HOME, null);
  assert.deepEqual(partial, { alerts: [], complete: false });

  stubFetch(() => new Response('', { status: 503 }));
  await assert.rejects(loadLocationAlerts(HOME, null), /No alert source is available/);
});

test('alerts: an alert from several sources is listed once, and the NWS point copy wins', async () => {
  const fromWwa = nwsAlert('dup', 'Severe Thunderstorm Warning', { headline: 'from the layer' });
  stubFetch(url => {
    if (url === POINT_URL) return json({ type: 'FeatureCollection', features: [nwsAlert('dup', 'Severe Thunderstorm Warning')] });
    if (isWwa(url)) {
      return json({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: box(HOME.lon, HOME.lat), properties: { phenom: 'SV', sig: 'W', wfo: 'OUN', cap_id: 'dup' } }] });
    }
    if (url.startsWith('https://api.weather.gov/alerts/')) return json(fromWwa);
    return new Response('', { status: 404 });
  });
  const snapshot = { getAlertsForPoint: async () => [fromWwa], downloadNWSAlerts: async () => [fromWwa] };
  const { alerts, complete } = await loadLocationAlerts(HOME, snapshot);
  assert.equal(complete, true);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].properties.headline, 'Severe Thunderstorm Warning from the point source');
});

// --- loadOutlookHits --------------------------------------------------------------------------

const SPC_URL = 'https://www.spc.noaa.gov/products/outlook/day1otlk_cat.lyr.geojson';
const isEro = url => url.includes('/wpc_precip_hazards/');
const isWssi = url => url.includes('/wpc_wssi/');
const collection = (...features) => ({ type: 'FeatureCollection', features });
const area = (properties, geometry = box(HOME.lon, HOME.lat)) => ({ type: 'Feature', geometry, properties });

test('outlooks: the strongest hit per outlook at the point, and partial when one outlook fails', async () => {
  stubFetch(url => {
    if (url === SPC_URL) return json(collection(area({ LABEL: 'MRGL' }), area({ LABEL: 'ENH' }), area({ LABEL: 'HIGH' }, box(-80, 30))));
    if (isEro(url)) return json(collection(area({ outlook: 'Slight (at least 15%)' })));
    if (isWssi(url)) return new Response('', { status: 500 });
    return new Response('', { status: 404 });
  });
  const { hits, partial } = await loadOutlookHits(HOME);
  assert.equal(partial, true);
  const spc = hits.find(hit => hit.kind === 'spc');
  assert.equal(spc.level, 'ENH');
  assert.ok(hits.find(hit => hit.kind === 'wpc-ero'));
  assert.equal(hits.some(hit => hit.kind === 'wpc-winter'), false);
});

test('outlooks: all three failing throws, and none covering the point is no hits', async () => {
  stubFetch(() => new Response('', { status: 500 }));
  await assert.rejects(loadOutlookHits(HOME), /temporarily unavailable/);

  stubFetch(() => json(collection(area({ LABEL: 'SLGT', outlook: 'Slight', impact: 'Moderate' }, box(-80, 30)))));
  assert.deepEqual(await loadOutlookHits(HOME), { hits: [], partial: false });
});

// --- loadStormProbImpacts ---------------------------------------------------------------------

const NOW = Date.UTC(2026, 8, 22, 20, 0, 0);
const SNAPSHOT = '20260922-195900';
const lead = (minutes, lon, lat, size = 0.08) => ({
  lead_minutes: minutes,
  status: 'success',
  valid_time: new Date(NOW + minutes * 60000).toISOString(),
  predicted_centroid: [lat, lon],
  polygon: box(lon, lat, size),
});
const bboxAt = (lon, lat) => [[lat - 0.02, lon - 0.02], [lat + 0.02, lon - 0.02], [lat + 0.02, lon + 0.02], [lat - 0.02, lon + 0.02]];
const fullCell = (id, lon, lat, leads) => ({
  id,
  bbox: bboxAt(lon, lat),
  properties: { ProbSevere: 60 },
  modules: { StormProb: { status: 'success', model_version: 'stormprob/v1', analysis_time: new Date(NOW - 120000).toISOString(), leads } },
});
const lightCell = (id, lon, lat) => ({ id, bbox: bboxAt(lon, lat), properties: { ProbSevere: 60 }, modules: ['StormProb'] });
const at = { lat: 42, lon: -100 };

function fakeApi(cells, history = {}) {
  const asked = [];
  let inFlight = 0;
  let peak = 0;
  return {
    asked,
    peak: () => peak,
    downloadStormcellList: async (timestamp) => {
      assert.equal(timestamp, SNAPSHOT);
      return { cells: { type: 'FeatureCollection', features: cells } };
    },
    downloadCellHistory: async (id) => {
      asked.push(id);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise(resolve => setImmediate(resolve));
      inFlight -= 1;
      if (history[id] instanceof Error) throw history[id];
      return history[id] ?? [];
    },
  };
}

test('stormprob: storms whose forecast footprint covers the location are returned, earliest first', async () => {
  const api = fakeApi([
    fullCell('later', -100.3, 42, [lead(30, -100, 42)]),
    fullCell('sooner', -100.2, 42, [lead(15, -100, 42)]),
    fullCell('misses', -90, 35, [lead(15, -90, 35)]),
  ]);
  const impacts = await loadStormProbImpacts(at, api, SNAPSHOT, [], NOW);
  assert.deepEqual(impacts.map(impact => impact.stormId), ['sooner', 'later']);
  assert.deepEqual(api.asked, []);
});

test('stormprob: cells that only name the module are filled in from their history, nearest first and at most twelve', async () => {
  const cells = [];
  const history = {};
  for (let i = 0; i < 15; i += 1) {
    const id = `near-${String(i).padStart(2, '0')}`;
    cells.push(lightCell(id, -100 - 0.05 * (i + 1), 42));
    history[id] = [
      { ...fullCell(id, -100, 42, [lead(60, -100, 42)]), timestamp: '2026-09-22T19:00:00Z' },
      { ...fullCell(id, -100, 42, [lead(20, -100, 42)]), timestamp: '2026-09-22T19:58:00Z' },
    ];
  }
  cells.push(lightCell('far-away', -80, 30));
  history['near-03'] = new Error('history unavailable');
  const api = fakeApi(cells, history);
  const impacts = await loadStormProbImpacts(at, api, SNAPSHOT, [], NOW);
  assert.equal(api.asked.length, 12);
  assert.ok(!api.asked.includes('far-away'), 'storms over 150 miles away are not fetched');
  assert.deepEqual([...api.asked].sort(), cells.slice(0, 12).map(cell => cell.id));
  assert.ok(api.peak() <= 6, `peak ${api.peak()} parallel history requests`);
  assert.equal(impacts.length, 11, 'a failed history read drops that storm only');
  // The history entry nearest the snapshot time (20-minute lead) is the one evaluated.
  assert.ok(impacts.every(impact => impact.minutesUntilImpact !== undefined && impact.minutesUntilImpact <= 25));
});

test('stormprob: a snapshot with no cells, or that fails to download, behaves as such', async () => {
  assert.deepEqual(await loadStormProbImpacts(at, fakeApi([]), SNAPSHOT, [], NOW), []);
  const broken = { downloadStormcellList: async () => { throw new Error('snapshot missing'); } };
  await assert.rejects(loadStormProbImpacts(at, broken, SNAPSHOT, [], NOW), /snapshot missing/);
});
