import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evictAlertStore,
  getAlertFeatureSummary,
  getAlertGeometry,
  setAlertGeometry,
  updateAlertVisualState,
  upsertAlertMetadata,
} from '../src/utils/alerts/nws-alert-store.ts';

// The shared alert store keeps one process-wide cache, so every test uses its own alert ids.

const MINUTE = 60_000;
const OPTIONS = { ttlMs: 10 * MINUTE, maxMetadataEntries: 1000, maxGeometryEntries: 1000 };

const square = (lon, lat, size = 0.5) => ({
  type: 'MultiPolygon',
  coordinates: [[[[lon - size, lat - size], [lon + size, lat - size], [lon + size, lat + size], [lon - size, lat + size], [lon - size, lat - size]]]],
});
const alert = (id, event = 'Tornado Warning', extra = {}) => ({
  type: 'Feature',
  id: `https://api.weather.gov/alerts/${id}`,
  geometry: square(-97, 35),
  properties: {
    id,
    event,
    severity: 'Extreme',
    headline: `${event} headline`,
    effective: '2026-12-01T12:00:00Z',
    expires: '2026-12-01T13:00:00Z',
    areaDesc: 'Oklahoma County',
    description: 'Long description text',
    instruction: 'Take cover now',
    affectedZones: ['OKZ025'],
    ...extra,
  },
});
const keyOf = record => record.id;

test('metadata keeps the display fields, drops the geometry and long text from the summary, and marks severe events', () => {
  const record = upsertAlertMetadata(alert('store-a1'), MINUTE);
  assert.equal(record.display.event, 'Tornado Warning');
  assert.equal(record.display.areaDesc, 'Oklahoma County');
  assert.equal(record.isSevere, true);
  assert.equal(record.geometryState, 'missing');
  const summary = getAlertFeatureSummary(keyOf(record));
  assert.equal(summary.geometry, null);
  assert.equal(summary.properties.description, '');
  assert.equal(summary.properties.instruction, '');
  assert.equal(summary.properties.headline, 'Tornado Warning headline');

  const quiet = upsertAlertMetadata(alert('store-a2', 'Wind Advisory', { severity: undefined, headline: undefined }), MINUTE);
  assert.equal(quiet.isSevere, false);
  assert.equal(quiet.display.severity, 'Unknown');
  assert.equal(quiet.display.headline, '');
});

test('geometry is kept simplified or full, with its bounds, and the metadata follows it', () => {
  const record = upsertAlertMetadata(alert('store-b1'), MINUTE);
  const id = keyOf(record);
  const simplified = setAlertGeometry(id, square(-97, 35), MINUTE, false);
  assert.equal(simplified.geometryState, 'simplified');
  assert.ok(simplified.bounds);
  assert.deepEqual(getAlertGeometry(id).geometry, square(-97, 35));
  assert.equal(getAlertGeometry(id, true).geometry, null, 'no full geometry was kept');

  const full = setAlertGeometry(id, square(-97, 35), MINUTE, true);
  assert.equal(full.geometryState, 'full');
  assert.equal(getAlertGeometry(id, true).geometryState, 'full');
  assert.deepEqual(getAlertGeometry(id, true).geometry, square(-97, 35));

  const missing = setAlertGeometry(id, null, MINUTE, false);
  assert.deepEqual(missing, { bounds: null, geometryState: 'missing', geometry: null });

  // Metadata saved after geometry picks the geometry's state up.
  setAlertGeometry(id, square(-97, 35), MINUTE, true);
  assert.equal(upsertAlertMetadata(alert('store-b1'), MINUTE).geometryState, 'full');
});

test('entries past their time to live are not served, and eviction drops them', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 1, 12) });
  const id = keyOf(upsertAlertMetadata(alert('store-c1'), MINUTE));
  setAlertGeometry(id, square(-97, 35), MINUTE, false);
  assert.ok(getAlertFeatureSummary(id));
  t.mock.timers.tick(MINUTE + 1);
  assert.equal(getAlertFeatureSummary(id), null);
  assert.equal(getAlertGeometry(id), null);
  evictAlertStore(OPTIONS);
  // Fresh metadata for the same alert starts again with no geometry.
  assert.equal(upsertAlertMetadata(alert('store-c1'), MINUTE).geometryState, 'missing');
});

test('over the geometry cap, quiet alerts lose their geometry before severe ones, and shown ones are kept', t => {
  // Far enough ahead that every earlier test's entries have expired and are dropped first.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2030, 0, 1) });
  evictAlertStore(OPTIONS);
  const ids = {};
  for (const [name, event] of [['shown', 'Wind Advisory'], ['severe', 'Tornado Warning'], ['quiet', 'Frost Advisory']]) {
    ids[name] = keyOf(upsertAlertMetadata(alert(`store-d-${name}`, event), 10 * MINUTE));
    setAlertGeometry(ids[name], square(-97, 35), 10 * MINUTE, false);
    t.mock.timers.tick(1000);
  }
  updateAlertVisualState(ids.shown, { isVisible: true });
  evictAlertStore({ ...OPTIONS, maxGeometryEntries: 2 });
  assert.equal(getAlertGeometry(ids.quiet), null, 'the quiet alert went first');
  assert.ok(getAlertGeometry(ids.severe));
  assert.ok(getAlertGeometry(ids.shown));
  assert.equal(upsertAlertMetadata(alert('store-d-quiet', 'Frost Advisory'), 10 * MINUTE).geometryState, 'missing');

  evictAlertStore({ ...OPTIONS, maxGeometryEntries: 1 });
  assert.equal(getAlertGeometry(ids.severe), null, 'then the severe one');
  assert.ok(getAlertGeometry(ids.shown), 'a shown alert keeps its geometry over the cap');
});

test('over the metadata cap, the least recently read hidden alerts are dropped with their geometry', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2031, 0, 1) });
  evictAlertStore(OPTIONS);
  const ids = ['old', 'mid', 'new'].map(name => {
    const id = keyOf(upsertAlertMetadata(alert(`store-g-${name}`), 10 * MINUTE));
    setAlertGeometry(id, square(-97, 35), 10 * MINUTE, false);
    t.mock.timers.tick(1000);
    return id;
  });
  updateAlertVisualState(ids[0], { isHighlighted: true });
  evictAlertStore({ ...OPTIONS, maxMetadataEntries: 2 });
  assert.ok(getAlertFeatureSummary(ids[0]), 'highlighted, so kept');
  assert.equal(getAlertFeatureSummary(ids[1]), null);
  assert.equal(getAlertGeometry(ids[1]), null);
  assert.ok(getAlertFeatureSummary(ids[2]));
});

test('alerts not seen for a full time to live keep only their simplified geometry', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 3, 12) });
  const id = keyOf(upsertAlertMetadata(alert('store-e1'), 60 * MINUTE));
  setAlertGeometry(id, square(-97, 35), 60 * MINUTE, true);
  t.mock.timers.tick(11 * MINUTE);
  evictAlertStore(OPTIONS);
  const kept = getAlertGeometry(id, true);
  assert.equal(kept.geometry, null);
  assert.equal(kept.geometryState, 'simplified');
  assert.ok(getAlertGeometry(id).geometry, 'the simplified copy is still served');
});

test('a highlighted alert is not dehydrated however long it goes unread', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 4, 12) });
  const id = keyOf(upsertAlertMetadata(alert('store-f1'), 60 * MINUTE));
  setAlertGeometry(id, square(-97, 35), 60 * MINUTE, true);
  updateAlertVisualState(id, { isHighlighted: true, lastAccessedAt: Date.now() - 30 * MINUTE });
  evictAlertStore(OPTIONS);
  assert.equal(getAlertGeometry(id, true).geometryState, 'full');
  updateAlertVisualState('no-such-alert', { isVisible: true });
});
