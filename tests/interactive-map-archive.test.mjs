import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ARCHIVE_START_MS, archiveTimestamps, archiveWindow, calendarMonth, calendarMonths, clampArchiveTime,
  isArchiveHours, pageSpan, parseArchiveCenter, spanAtStart, spanReachesNow,
} from '../src/components/Map/archive/archiveModel.ts';
import { announcementKey, buildModeChip } from '../src/components/Map/ui/modeChip/modeChip.ts';
import { archiveLayerView, LIVE_ONLY_FAMILIES, LIVE_ONLY_REASON, LIVE_ONLY_ROWS } from '../src/components/Map/archive/liveOnly.ts';
import { familyBinding, toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';
import { beforeLiveSatellite } from '../src/components/Map/layers/goes/goesSource.ts';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 14, 18, 3, 20);

test('archive times stay between 1 Jan 2021 and now, on the 2-minute grid', () => {
  assert.equal(clampArchiveTime(Date.UTC(2019, 5, 1), NOW), ARCHIVE_START_MS);
  assert.equal(clampArchiveTime(NOW + HOUR, NOW), Date.UTC(2026, 11, 14, 18, 2));
  assert.equal(clampArchiveTime(Date.UTC(2024, 3, 27, 21, 15, 30), NOW), Date.UTC(2024, 3, 27, 21, 14));
});

test('a window is centred on the picked time and holds every 2-minute frame', () => {
  const span = { centerMs: Date.UTC(2024, 3, 27, 21, 14), hours: 6 };
  assert.deepEqual(archiveWindow(span, NOW), { fromMs: Date.UTC(2024, 3, 27, 18, 14), toMs: Date.UTC(2024, 3, 28, 0, 14) });
  const frames = archiveTimestamps(span, NOW);
  assert.equal(frames.length, 6 * 30 + 1);
  assert.equal(frames[0], '20240427-181400');
  assert.equal(frames.at(-1), '20240428-001400');
  assert.ok(frames.includes('20240427-211400'));
});

test('windows at either end of the archive shift inside it and keep their length', () => {
  const start = archiveWindow({ centerMs: ARCHIVE_START_MS, hours: 12 }, NOW);
  assert.equal(start.fromMs, ARCHIVE_START_MS);
  assert.equal(start.toMs - start.fromMs, 12 * HOUR);
  const end = archiveWindow({ centerMs: NOW, hours: 3 }, NOW);
  assert.equal(end.toMs, Date.UTC(2026, 11, 14, 18, 2));
  assert.equal(end.toMs - end.fromMs, 3 * HOUR);
  assert.ok(spanAtStart({ centerMs: ARCHIVE_START_MS, hours: 1 }, NOW));
  assert.ok(spanReachesNow({ centerMs: NOW, hours: 1 }, NOW));
  assert.ok(!spanReachesNow({ centerMs: Date.UTC(2024, 0, 1), hours: 1 }, NOW));
});

test('paging moves one window and never leaves the archive', () => {
  const span = { centerMs: Date.UTC(2024, 3, 27, 21, 14), hours: 6 };
  assert.equal(pageSpan(span, -1, NOW).centerMs, Date.UTC(2024, 3, 27, 15, 14));
  assert.equal(pageSpan(span, 1, NOW).centerMs, Date.UTC(2024, 3, 28, 3, 14));
  assert.equal(pageSpan({ centerMs: ARCHIVE_START_MS, hours: 6 }, -1, NOW).centerMs, ARCHIVE_START_MS);
});

test('the calendar leads each month with blanks and disables days outside the archive', () => {
  const april = calendarMonth(2024, 3, NOW);
  // 1 Apr 2024 was a Monday: one blank for Sunday.
  assert.equal(april.filter(day => day.start === null).length, 1);
  assert.equal(april.filter(day => day.start !== null).length, 30);
  assert.ok(april.every(day => day.start === null || !day.disabled));
  const december = calendarMonth(2026, 11, NOW);
  assert.equal(december.find(day => day.day === 14).disabled, false);
  assert.equal(december.find(day => day.day === 15).disabled, true);
  assert.equal(calendarMonth(2021, 0, NOW).find(day => day.day === 1).disabled, false);
  assert.equal(calendarMonth(2020, 11, NOW).find(day => day.day === 31).disabled, true);
});

test('the month list runs from January 2021 to this month', () => {
  const months = calendarMonths(NOW);
  assert.deepEqual(months[0], { year: 2021, month: 0 });
  assert.deepEqual(months.at(-1), { year: 2026, month: 11 });
  assert.equal(months.length, 6 * 12);
});

test('link values are checked', () => {
  assert.equal(parseArchiveCenter('20240427-211400', NOW), Date.UTC(2024, 3, 27, 21, 14));
  assert.equal(parseArchiveCenter('20100101-000000', NOW), ARCHIVE_START_MS);
  assert.equal(parseArchiveCenter('nonsense', NOW), null);
  assert.equal(parseArchiveCenter(null, NOW), null);
  assert.ok(isArchiveHours(12));
  assert.ok(!isArchiveHours(5));
});

// ---- archive mode outside the model: the chip, the live-only layers, the GOES bucket ----

const chipInput = {
  connected: true, nowMs: NOW, cursorMs: Date.UTC(2024, 3, 27, 21, 14), newestObservedMs: Date.UTC(2024, 3, 27, 21, 14),
  forecastMinutes: null, modelLabel: null, stationId: null, volumeLoaded: true, receivingKind: null, stationLive: false,
  alertsSnapshot: '20240427-211400', alertsSnapshotMs: Date.UTC(2024, 3, 27, 21, 14),
};

test('in archive mode the chip says Archive with the window, never Live, and drops the alert snapshot note', () => {
  const live = buildModeChip({ ...chipInput, alertsSnapshot: null, alertsSnapshotMs: null });
  assert.equal(live.mode.kind, 'live');
  const archived = buildModeChip({ ...chipInput, archiveHours: 6 });
  assert.equal(archived.text, 'Archive · 6 h');
  assert.deepEqual(archived.mode, { kind: 'replay', validMs: chipInput.cursorMs, ageMs: NOW - chipInput.cursorMs, archive: true, loading: false });
  assert.equal(archived.secondary, null);
  assert.equal(announcementKey(archived.mode), 'archive');
  // While the window's frame lists load, the chip says so and announces it once.
  const loading = buildModeChip({ ...chipInput, archiveHours: 6, archiveLoading: true });
  assert.equal(loading.text, 'Loading archive · 6 h');
  assert.equal(announcementKey(loading.mode), 'archive:loading');
  // A station keeps its own word.
  assert.equal(buildModeChip({ ...chipInput, archiveHours: 6, stationId: 'KOAX' }).text, 'KOAX replay');
});

const layerState = {
  showStormCells: true, toggleStormCells: () => {}, showNWSAlerts: true, toggleNWSAlerts: () => {}, nwsAlertOpacity: 1,
  setNwsAlertOpacity: () => {}, showWarningReplay: false, showLSR: true, toggleLSR: () => {}, showLightning: true,
  toggleLightning: () => {}, activeSpcDay: 1, toggleSpcDay: () => {}, activeModelField: 'HRRR_REFC', showModelIsobars: true,
  showModelBarbs: true,
};
const bindingInput = (archive) => ({ layerState, activeLayers: {}, onLayerToggle: () => {}, onOpacityChange: () => {}, archive });

test('live-only rows and outlook families are disabled in archive mode and say why; the archived ones stay', () => {
  for (const id of LIVE_ONLY_ROWS) {
    assert.deepEqual(toggleBinding({ id }, bindingInput(true)).disabledReason, LIVE_ONLY_REASON, id);
  }
  assert.equal(toggleBinding({ id: 'storm_cells' }, bindingInput(false)).disabledReason, undefined);
  for (const id of ['lsr', 'lightning', 'nws_alerts']) assert.equal(toggleBinding({ id }, bindingInput(true)).disabledReason, undefined, id);
  for (const source of LIVE_ONLY_FAMILIES) {
    assert.equal(familyBinding({ source, products: [] }, bindingInput(true)).disabledReason, LIVE_ONLY_REASON, source);
  }
  assert.equal(familyBinding({ source: 'spc', products: [{ id: 'spc_day1' }] }, bindingInput(false)).activeId, 'spc_day1');
});

test('the map draws live-only layers off, NWS alerts from the IEM archive and no model, keeping the setters', () => {
  const view = archiveLayerView(layerState);
  assert.equal(view.showStormCells, false);
  assert.equal(view.showNWSAlerts, false);
  assert.equal(view.showWarningReplay, true);
  assert.equal(view.activeSpcDay, null);
  assert.equal(view.activeModelField, null);
  assert.equal(view.showModelIsobars, false);
  assert.equal(view.showLSR, true);
  assert.equal(view.toggleStormCells, layerState.toggleStormCells);
  // The person's own choices are untouched, so LIVE restores them.
  assert.equal(layerState.showStormCells, true);
});

test('GOES lists an older satellite\'s archive only before the current GOES-East took its slot', () => {
  assert.ok(beforeLiveSatellite('east', Date.UTC(2021, 0, 1), NOW));
  assert.ok(beforeLiveSatellite('east', Date.UTC(2024, 3, 27), NOW));
  assert.ok(!beforeLiveSatellite('east', Date.UTC(2025, 5, 1), NOW));
  assert.ok(!beforeLiveSatellite('east', NOW, NOW));
});

test('GOES-West lists GOES-17\'s archive only before GOES-18 took its slot', () => {
  assert.ok(beforeLiveSatellite('west', Date.UTC(2023, 0, 3), NOW));
  assert.ok(!beforeLiveSatellite('west', Date.UTC(2023, 0, 4), NOW));
  assert.ok(!beforeLiveSatellite('west', NOW, NOW));
});
