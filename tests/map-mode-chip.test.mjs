import assert from 'node:assert/strict';
import test from 'node:test';

import { advanceAnnouncement, ageText, announcementKey, buildModeChip, leadText, radarState } from '../src/components/Map/ui/modeChip/modeChip.ts';
import { SLOT_MS } from '../src/components/Map/ui/timeline/slots.ts';
import { MODE_STALE_AFTER_MS } from '../src/config/alerts.ts';

const T = (h, m) => Date.UTC(2026, 9, 24, h, m);
const base = {
  connected: true,
  nowMs: T(10, 2),
  cursorMs: T(10, 0),
  newestObservedMs: T(10, 0),
  forecastMinutes: null,
  modelLabel: null,
  stationId: null,
  volumeLoaded: true,
  receivingKind: null,
  stationLive: false,
  alertsSnapshot: null,
  alertsSnapshotMs: null,
};
const chip = overrides => buildModeChip({ ...base, ...overrides });

test('the stale threshold is the user-approved six minutes (the other tests derive from the constant)', () => {
  assert.equal(MODE_STALE_AFTER_MS, 6 * 60 * 1000);
});

test('ages read as now, minutes up to 90, then hours', () => {
  assert.equal(ageText(0), 'now');
  assert.equal(ageText(59_999), 'now');
  assert.equal(ageText(60_000), '1 min old');
  assert.equal(ageText(90 * 60_000), '90 min old');
  assert.equal(ageText(91 * 60_000), '1 h old');
});

test('forecast leads read as +6 h, or +6 h 30 min off the hour', () => {
  assert.equal(leadText(360), '+6 h');
  assert.equal(leadText(390), '+6 h 30 min');
});

test('a fresh observed frame at the newest time is Live', () => {
  const result = chip({});
  assert.equal(result.mode.kind, 'live');
  assert.equal(result.mode.stale, false);
  assert.equal(result.text, 'Live · 2 min old');
  assert.equal(result.ariaText, 'Live, 2 min old, 10:00Z');
  assert.equal(result.secondary, null);
});

test('exactly at the threshold is still fresh; past it is Stale in words, not colour alone', () => {
  assert.equal(chip({ nowMs: T(10, 0) + MODE_STALE_AFTER_MS }).mode.stale, false);
  const stale = chip({ nowMs: T(10, 14) });
  assert.equal(stale.mode.stale, true);
  assert.equal(stale.text, 'Stale · 14 min old');
});

test('a frame before the newest one is a replay', () => {
  const result = chip({ cursorMs: T(9, 40) });
  assert.equal(result.mode.kind, 'replay');
  assert.equal(result.text, 'Replay · 22 min old');
});

test('a forecast hour shows its lead and model', () => {
  const result = chip({ cursorMs: T(16, 0), forecastMinutes: 360, modelLabel: 'HRRR' });
  assert.equal(result.mode.kind, 'forecast');
  assert.equal(result.text, 'Forecast +6 h · HRRR');
  assert.equal(result.ariaText, 'Forecast +6 h, HRRR, 16:00Z');
  assert.equal(chip({ cursorMs: T(16, 0), forecastMinutes: 360 }).text, 'Forecast +6 h');
  assert.equal(chip({ cursorMs: T(16, 0), forecastMinutes: 390 }).text, 'Forecast +6 h 30 min');
});

test('a station in radar mode is live or replay, and only live shows an age', () => {
  assert.equal(chip({ stationId: 'KOKX', stationLive: true }).text, 'KOKX live · 2 min old');
  const replay = chip({ stationId: 'KOKX', stationLive: false, cursorMs: T(9, 40) });
  assert.equal(replay.mode.kind, 'radar');
  assert.equal(replay.text, 'KOKX replay');
});

test('disconnected reads Offline and nothing else', () => {
  const result = chip({ connected: false, alertsSnapshotMs: T(9, 30) });
  assert.equal(result.mode.kind, 'offline');
  assert.equal(result.text, 'Offline');
  assert.equal(result.secondary, null);
});

test('historical alerts are a secondary label, not the mode', () => {
  const result = chip({ alertsSnapshotMs: T(9, 30) });
  assert.equal(result.mode.kind, 'live');
  assert.equal(result.secondary, 'Alerts: snapshot 09:30Z');
});

test('without a clock tick the age is left out, and a frame without a time reads as a replay', () => {
  assert.equal(chip({ nowMs: null }).text, 'Live');
  assert.equal(chip({ nowMs: null }).ariaText, 'Live, 10:00Z');
  const unknown = chip({ cursorMs: null, newestObservedMs: null });
  assert.equal(unknown.mode.kind, 'replay');
  assert.equal(unknown.text, 'Replay');
});

test('the live tolerance is one frame slot: exactly one slot behind is still Live', () => {
  const newest = T(10, 0);
  const atEdge = chip({ cursorMs: newest - SLOT_MS, nowMs: newest - SLOT_MS, newestObservedMs: newest });
  assert.equal(atEdge.mode.kind, 'live');
});

test('one millisecond past the live tolerance is a replay', () => {
  const newest = T(10, 0);
  const outside = chip({ cursorMs: newest - SLOT_MS - 1, nowMs: newest - SLOT_MS - 1, newestObservedMs: newest });
  assert.equal(outside.mode.kind, 'replay');
});

test('stale starts one millisecond past the threshold, and not exactly at it', () => {
  const cursorMs = T(10, 0);
  assert.equal(chip({ cursorMs, nowMs: cursorMs + MODE_STALE_AFTER_MS, newestObservedMs: cursorMs }).mode.stale, false);
  assert.equal(chip({ cursorMs, nowMs: cursorMs + MODE_STALE_AFTER_MS + 1, newestObservedMs: cursorMs }).mode.stale, true);
});

test('a station whose volumes have not loaded reads loading, never live or replay', () => {
  const result = chip({ stationId: 'KOKX', volumeLoaded: false, stationLive: true });
  assert.equal(result.mode.kind, 'radar');
  assert.equal(result.text, 'KOKX loading');
  assert.doesNotMatch(result.text, /live|replay/);
});

test('an overdue, offline or unreachable station shows its receiving word, not live', () => {
  assert.equal(chip({ stationId: 'KOKX', stationLive: true, receivingKind: 'overdue' }).text, 'KOKX overdue');
  assert.equal(chip({ stationId: 'KOKX', stationLive: true, receivingKind: 'offline' }).text, 'KOKX offline');
  assert.equal(chip({ stationId: 'KOKX', stationLive: true, receivingKind: 'error' }).text, 'KOKX unreachable');
});

test('a receiving or up-to-date station keeps live and replay', () => {
  assert.equal(chip({ stationId: 'KOKX', stationLive: true, receivingKind: 'receiving' }).text, 'KOKX live · 2 min old');
  assert.equal(chip({ stationId: 'KOKX', stationLive: true, receivingKind: 'idle' }).text, 'KOKX live · 2 min old');
});

test('the radar state table: loading first, then the receiving problem, then live or replay', () => {
  const cases = [
    [{ volumeLoaded: false, receivingKind: 'overdue', stationLive: true }, 'loading'],
    [{ volumeLoaded: true, receivingKind: 'offline', stationLive: true }, 'offline'],
    [{ volumeLoaded: true, receivingKind: 'error', stationLive: false }, 'error'],
    [{ volumeLoaded: true, receivingKind: 'overdue', stationLive: false }, 'overdue'],
    [{ volumeLoaded: true, receivingKind: 'idle', stationLive: true }, 'live'],
    [{ volumeLoaded: true, receivingKind: null, stationLive: false }, 'replay'],
  ];
  for (const [input, expected] of cases) assert.equal(radarState(input), expected, JSON.stringify(input));
});

test('the announcement key separates live from stale and one radar state from another', () => {
  assert.equal(announcementKey(chip({}).mode), 'live');
  assert.equal(announcementKey(chip({ nowMs: T(10, 14) }).mode), 'liveStale');
  assert.equal(announcementKey(chip({ stationId: 'KOKX', volumeLoaded: false }).mode), 'radar:loading');
  assert.equal(announcementKey(chip({ connected: false }).mode), 'offline');
});

test('the first key is silent, a change announces the new text once, and the same key is silent', () => {
  assert.deepEqual(advanceAnnouncement(null, 'live', 'Live, 2 min old, 10:00Z'), { seen: 'live', announce: null });
  assert.deepEqual(advanceAnnouncement('live', 'live', 'Live, 2 min old, 10:00Z'), { seen: 'live', announce: null });
  assert.deepEqual(advanceAnnouncement('live', 'liveStale', 'Stale, 14 min old, 10:00Z'), { seen: 'liveStale', announce: 'Stale, 14 min old, 10:00Z' });
  assert.deepEqual(advanceAnnouncement('liveStale', 'liveStale', 'Stale, 20 min old, 10:00Z'), { seen: 'liveStale', announce: null });
});

test('Offline is announced when the chip changes to it, and only then', () => {
  const live = chip({});
  const offline = chip({ connected: false });
  assert.equal(announcementKey(offline.mode), 'offline');
  assert.deepEqual(
    advanceAnnouncement(announcementKey(live.mode), announcementKey(offline.mode), offline.ariaText),
    { seen: 'offline', announce: 'Offline' },
  );
});

test('a page that loads already stale is announced once, on the first tick', () => {
  // The first render has no clock, so it reads live and is recorded silently.
  const mount = advanceAnnouncement(null, announcementKey(chip({ nowMs: null }).mode), 'Live, 10:00Z');
  assert.equal(mount.announce, null);
  // The first tick finds it stale.
  const stale = chip({ nowMs: T(10, 14) });
  const tick = advanceAnnouncement(mount.seen, announcementKey(stale.mode), stale.ariaText);
  assert.equal(tick.announce, 'Stale, 14 min old, 10:00Z');
  // Later ticks stay quiet.
  const later = chip({ nowMs: T(10, 20) });
  assert.equal(advanceAnnouncement(tick.seen, announcementKey(later.mode), later.ariaText).announce, null);
});
