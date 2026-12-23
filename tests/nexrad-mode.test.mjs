import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deriveRadarSource } from '../src/types/layers.ts';
import { familyBinding, toggleBinding, MRMS_OFF_WHILE_STATION } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';
import { useTimelineFrameStatus } from '../src/components/Map/hooks/useTimelineFrameStatus.ts';
import { isFrameFinal } from '../src/components/Map/hooks/useNexradFrameLog.ts';
import { roundTimestampToHour } from '@edgewarn/web-utils/time';

const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('radar mode needs both the visible NEXRAD layer and an open station', () => {
    assert.equal(deriveRadarSource(true, 'KTLX'), 'nexrad');
    assert.equal(deriveRadarSource(true, null), 'mrms');
    assert.equal(deriveRadarSource(false, 'KTLX'), 'mrms');
});

const layerState = new Proxy({ activeGoesProductId: null, setActiveGoesProductId() {}, showNexradRadar: true, toggleNexradRadar() {}, nexradOpacity: 0.7, setNexradOpacity() {} }, { get: (t, k) => (k in t ? t[k] : undefined) });
const mrmsFamily = { id: 'mrms:x', name: 'MRMS', source: 'mrms', category: 'radar', products: [{ id: 'MergedReflectivityQCComposite_00.50', label: 'Reflectivity', shortLabel: 'REF' }], searchText: '' };
const goesFamily = { ...mrmsFamily, id: 'goes:x', source: 'goes', products: [{ id: 'C13', label: 'Band 13', shortLabel: 'C13' }] };

test('MRMS rows are disabled while a station is open, and refuse to switch on', () => {
    let toggled = 0;
    const input = { layerState, activeLayers: { MergedReflectivityQCComposite_00_50: { visible: false, opacity: 0.7 } }, onLayerToggle: () => { toggled++; }, onOpacityChange() {}, radarSource: 'nexrad' };
    const family = familyBinding(mrmsFamily, input);
    assert.equal(family.disabledReason, MRMS_OFF_WHILE_STATION);
    assert.equal(family.activeId, null);
    family.select('MergedReflectivityQCComposite_00.50');
    family.clear();
    assert.equal(toggled, 0);
    const single = toggleBinding({ id: 'radar:SomeMosaic', label: 'x', category: 'radar', searchText: '' }, input);
    assert.equal(single.disabledReason, MRMS_OFF_WHILE_STATION);
    single.toggle();
    assert.equal(toggled, 0);
    // GOES and NEXRAD itself stay available
    assert.equal(familyBinding(goesFamily, input).disabledReason, undefined);
    assert.equal(toggleBinding({ id: 'nexrad_station_radar', label: 'n', category: 'radar', searchText: '' }, input).disabledReason, undefined);
    // and in MRMS mode nothing is disabled
    assert.equal(familyBinding(mrmsFamily, { ...input, radarSource: 'mrms' }).disabledReason, undefined);
});

// --- frame status, through the real hook rendered once -----------------------------------------------
function status(props) {
    const captured = [];
    function Probe() { captured.push(useTimelineFrameStatus(props)); return null; }
    renderToStaticMarkup(React.createElement(Probe));
    return captured[0];
}
const ids = ['20261013-000000', '20261013-000500', '20261013-001000', '20261013-001500'];
const base = (nexrad, extra = {}) => ({
    log: new Map(), timestamps: ids, currentIndex: 1, activeLayers: {}, productTimestamps: {}, shownFrames: {}, goesSatellite: 'east', goesSector: 'C',
    showStormCells: false, showNWSAlerts: false, alertsLoading: false, model: null, observedEndMs: Date.UTC(2026, 9, 13, 0, 15), nexrad, ...extra,
});
const frames = new Map();
const source = (shownId = '20261013-000500', missing = new Set()) => ({
    label: 'NEXRAD KTLX',
    has: (ts) => missing.has(ts) || isFrameFinal(frames.get(ts)),
    partial: (ts) => !!frames.get(ts) && !isFrameFinal(frames.get(ts)),
    shows: (ts) => missing.has(ts) || shownId === ts,
});

test('a volume is ready only with final data; provisional S is partial', () => {
    frames.clear();
    frames.set(ids[0], { elevationId: 0, provisional: false, incomplete: false });
    frames.set(ids[1], { elevationId: 0, provisional: true, incomplete: false });
    const result = status(base(source()));
    assert.deepEqual(result.frameStatus, ['ready', 'partial', 'pending', 'pending']);
    assert.equal(result.readyToPlay, false);
    assert.equal(result.lamps[0].label, 'NEXRAD KTLX');
    assert.equal(result.lamps[0].ready, false);
});

test('playback waits for the Doppler cut: provisional never satisfies preload', () => {
    frames.clear();
    for (const id of ids) frames.set(id, { elevationId: 0, provisional: true, incomplete: false });
    assert.equal(status(base(source())).readyToPlay, false);
    frames.set(ids[3], { elevationId: 0, provisional: false, incomplete: false });
    frames.set(ids[0], { elevationId: 0, provisional: false, incomplete: false });
    frames.set(ids[1], { elevationId: 0, provisional: false, incomplete: false });
    assert.equal(status(base(source())).readyToPlay, false); // ids[2] still waiting
    frames.set(ids[2], { elevationId: 0, provisional: false, incomplete: false });
    assert.equal(status(base(source())).readyToPlay, true);
});

test('a volume that ended without D is an explicit incomplete fallback and does not block playback', () => {
    frames.clear();
    for (const id of ids) frames.set(id, { elevationId: 0, provisional: true, incomplete: true });
    assert.equal(isFrameFinal(frames.get(ids[0])), true);
    assert.equal(status(base(source())).readyToPlay, true);
});

test('missing volumes count as ready and never hold playback', () => {
    frames.clear();
    for (const id of [ids[0], ids[2], ids[3]]) frames.set(id, { elevationId: 0, provisional: false, incomplete: false });
    const missing = new Set([ids[1]]);
    const result = status(base(source(ids[1], missing)));
    assert.equal(result.readyToPlay, true);
    assert.equal(result.currentFrameReady, true);
});

test('the current frame is ready only once the layer draws that volume', () => {
    frames.clear();
    for (const id of ids) frames.set(id, { elevationId: 0, provisional: false, incomplete: false });
    assert.equal(status(base(source(ids[0]))).currentFrameReady, false);
    assert.equal(status(base(source(ids[1]))).currentFrameReady, true);
});

test('storm cells follow the nearest EdgeWARN frame: none near means nothing to wait for', () => {
    frames.clear();
    for (const id of ids) frames.set(id, { elevationId: 0, provisional: false, incomplete: false });
    const edgewarn = { '20261013-000000': '20261013-000100' };
    const log = new Map([['cells', [Date.UTC(2026, 9, 13, 0, 1)]]]);
    const mapped = status(base(source(), { showStormCells: true, log, cellFrameFor: (ts) => edgewarn[ts] ?? null }));
    // only the first volume has an EdgeWARN frame (loaded); the others have none to wait for
    assert.deepEqual(mapped.frameStatus, ['ready', 'ready', 'ready', 'ready']);
    const unloaded = status(base(source(), { showStormCells: true, log: new Map(), cellFrameFor: (ts) => edgewarn[ts] ?? null }));
    assert.equal(unloaded.frameStatus[0], 'partial');
});

test('forecast frames count only the model, not the station', () => {
    frames.clear();
    const timestamps = [...ids, '20261013-010000'];
    const result = status(base(source(), { timestamps, currentIndex: 4, model: { label: 'HRRR', has: () => true, shows: () => true } }));
    assert.equal(result.frameStatus[4], 'ready');
});

// --- every consumer of the cursor and the timeline --------------------------------------------------
test('consumer audit: the timeline, playback and the layers read the right list in radar mode', () => {
    const page = src('components/Map/InteractiveMap.tsx');
    // timeline and playback: the scans of the chosen elevation, not EdgeWARN
    assert.match(page, /timestamps: observedList,\s*\n\s*edgewarnTimestamps: timestamps/);
    assert.match(page, /volumeMode: timelineMode === 'scans'/);
    assert.match(page, /skipIndices: timelineMode === 'scans' \? missingIndices\(playableNexradScans\)/);
    // storm cells go with the nearest EdgeWARN frame
    assert.match(page, /currentIndex: cellIndex/);
    assert.match(page, /edgewarnIndexFor\(currentTimestamp, timestamps, EDGEWARN_MAX_FRAME_GAP_MS\) \?\? -1/);
    // alerts follow the timeline only on a historical frame
    assert.match(page, /alertHistoricalTimestamp,/);
    // GOES and the model read the timeline list
    assert.match(page, /modelTimestamp = timelineTimestamps\[currentIndex\]/);
    assert.match(page, /modelTimelineTimestamps: timelineTimestamps\.slice\(0, lastPlayableIndex \+ 1\)/);
    assert.match(page, /observedEndMs = observedCount > 0 \? timestampToMs\(observedList\[observedCount - 1\]\)/);
    // phones step the same list through the dock
    assert.match(page, /timestamps=\{timelineTimestamps\}/);
});

test('consumer audit: hourly layers round the cursor, so volume steps do not reload them', () => {
    const weather = src('components/Map/maplibre/useMapLibreWeatherLayers.ts');
    const hourly = [...weather.matchAll(/currentTimestamp: hourTimestamp/g)].length;
    assert.ok(hourly >= 3, `LSR, CoCoRaHS and WPC use the hour (${hourly})`);
    // volumes minutes apart land on the same hour, so playback steps do not reload hourly layers
    assert.equal(roundTimestampToHour('20261013-001027'), roundTimestampToHour('20261013-002227'));
    assert.notEqual(roundTimestampToHour('20261013-002227'), roundTimestampToHour('20261013-005227'));
});

test('consumer audit: the playback controls keep EdgeWARN refresh separate from the volume cursor', () => {
    const controls = src('components/Map/hooks/useMapTimelineControls.ts');
    assert.match(controls, /edgewarnRef\.current/);
    assert.match(controls, /volumeModeRef\.current/);
    assert.match(controls, /skipRef\.current\?\.has\(index\) \? 0/);
    assert.match(controls, /if \(hasGlobalUpdate && !volumeModeRef\.current\)/);
});

test('consumer audit: MRMS is hidden when radar mode starts and restored when it ends', () => {
    const page = src('components/Map/InteractiveMap.tsx');
    assert.match(page, /savedMrmsRef/);
    assert.match(page, /if \(radarMode && isMrmsProduct\(product\)\) return;/);
    assert.match(page, /visible: id === restore/);
});
