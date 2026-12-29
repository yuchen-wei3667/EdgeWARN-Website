import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';

// Execute the actual hook with controlled effects and deferred NOAA listings. This exercises
// timeline changes and cleanup without a map, worker, or live NOAA connection.
function harness() {
    const slots = [], effects = [], requests = [], timers = new Map(), warnings = [];
    let position = 0, timerId = 0, productTimes = {};
    const react = {
        useRef(value) { const i = position++; return slots[i] ??= { current: value }; },
        useCallback(fn) { position++; return fn; },
        useState(value) {
            const i = position++;
            slots[i] ??= { value, set(next) { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; } };
            return [slots[i].value, slots[i].set];
        },
        useEffect(run, deps) {
            const i = position++;
            if (!slots[i] || deps.some((value, j) => !Object.is(value, slots[i].deps[j]))) {
                effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: run() }; });
            }
        },
    };
    const list = (product, satellite, sector, times, opts) => new Promise((resolve, reject) => requests.push({ product, satellite, sector, times, signal: opts.signal, resolve, reject }));
    const imports = {
        react,
        '@/utils/helpers/debug': { debugLog() {} },
        '@/utils/helpers/listingFetch': { dropLiveListings: () => props.dropLiveListings?.() },
        '@edgewarn/web-utils/time': { parseTimestampUTC },
        '../layers/mrms/mrmsSource': { isMrmsProduct: (id) => id === 'mrms', MRMS_UNAVAILABLE_REASON: 'MRMS unavailable', fetchMrmsTimelineFor: (id, times, opts) => list(id, null, null, times, opts) },
        '../layers/goes/goesSource': { isGoesS3Product: (id) => id === 'goes', GOES_UNAVAILABLE_REASON: 'GOES unavailable', fetchGoesBandTimelineFor: list },
        '@edgewarn/web-utils/goes': { DEFAULT_GOES_SECTOR: 'C' },
        '@/config/goes': { DEFAULT_GOES_SATELLITE: 'east' },
        '../layers/goes/goesView': { goesViewKey: (id, satellite, sector) => `${id}@${sector}${satellite === 'west' ? '-west' : ''}` },
        '@/config/models': { MODEL_FORECAST_DWELL_MULTIPLIER: 5 },
        '../ui/mobile/timeline': { nextPlaybackIndex() { throw new Error('Playback is disabled in this test'); } },
        // Key bindings are covered by tests/map-shortcut-registry.test.mjs; this harness has no document.
        '../keyboard/useShortcuts': { useShortcuts() {} },
    };
    const loaded = { exports: {} };
    const code = ts.transpileModule(readFileSync(new URL('../src/components/Map/hooks/useMapTimelineControls.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, {
        exports: loaded.exports, require: (id) => { assert.ok(imports[id], id); return imports[id]; },
        AbortController, console: { warn: (...args) => warnings.push(args) },
        setInterval: (run, delay) => { const id = ++timerId; timers.set(id, { run, delay }); return id; },
        clearInterval: (id) => timers.delete(id), setTimeout: () => 0,
        window: { addEventListener() {}, removeEventListener() {} },
    });
    const props = {
        fetchLiveFrames: async () => props.timestamps,
        timestamps: ['20261011-110000', '20261011-120000'], currentIndex: 0, isConnected: true,
        activeLayers: { mrms: { visible: true, opacity: 1 }, goes: { visible: true, opacity: 1 } },
        goesSatellite: 'east', goesSector: 'C',
        setProductTimestamps: (update) => { productTimes = update(productTimes); },
        setTimestamps() {}, setCurrentIndex() {}, setIsFlashing() {},
        settings: { autoSnapToLatest: false, playbackSpeed: 500 }, isPlaying: false, setIsPlaying() {},
        setServiceWarning: (...args) => warnings.push(args),
    };
    return {
        props, requests, timers, warnings, times: () => productTimes,
        render() { position = 0; loaded.exports.useMapTimelineControls(props); for (const run of effects.splice(0)) run(); },
        dispose() { for (const slot of slots) slot?.cleanup?.(); },
    };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

const iso = (request) => request.times.map((time) => time.toISOString());

test('NOAA products are listed for the whole timeline; a new timeline re-lists and ignores obsolete responses and failures', async () => {
    const h = harness();
    h.render();
    assert.equal(h.requests.length, 2);
    assert.ok(h.requests.every((request) => iso(request).join() === '2026-10-11T11:00:00.000Z,2026-10-11T12:00:00.000Z'));
    h.props.currentIndex = 1;
    h.render();
    assert.equal(h.requests.length, 2, 'moving the cursor does not re-list');
    h.props.timestamps = [...h.props.timestamps, '20261011-130000'];
    h.render();
    assert.equal(h.requests.length, 4);
    assert.ok(h.requests.slice(0, 2).every((request) => request.signal.aborted));
    for (const request of h.requests.slice(2)) request.resolve(['20261011-120000']);
    await flush();
    h.requests[0].resolve(['20261011-110000']);
    h.requests[1].reject(new Error('Obsolete network failure'));
    await flush();
    assert.deepEqual(JSON.parse(JSON.stringify(h.times())), { mrms: ['20261011-120000'], 'goes@C': ['20261011-120000'] });
    assert.ok(h.warnings.every(([, active]) => active === false));
    h.dispose();
});

test('sector changes and periodic refresh re-list the same timeline; opacity does not re-list', async () => {
    const h = harness();
    h.render();
    h.props.activeLayers = { ...h.props.activeLayers, goes: { visible: true, opacity: 0.5 } };
    h.render();
    assert.equal(h.requests.length, 2);
    h.props.goesSector = 'M1';
    h.render();
    assert.equal(h.requests.slice(2).find((request) => request.product === 'goes').sector, 'M1');
    for (const request of h.requests) request.resolve(['20261011-110000']);
    await flush();
    const refresh = [...h.timers.values()].find((timer) => timer.delay === 30000);
    await refresh.run();
    h.render();
    assert.equal(h.requests.length, 6);
    assert.ok(h.requests.slice(4).every((request) => iso(request).join() === '2026-10-11T11:00:00.000Z,2026-10-11T12:00:00.000Z'));
    h.dispose();
    assert.ok(h.requests.slice(4).every((request) => request.signal.aborted));
});

test('a satellite change cancels the old listing and lists the same sector from the other one, under its own key', async () => {
    const h = harness();
    h.render();
    h.props.goesSatellite = 'west';
    h.render();
    assert.ok(h.requests.slice(0, 2).every((request) => request.signal.aborted));
    const west = h.requests.slice(2).find((request) => request.product === 'goes');
    assert.deepEqual([west.satellite, west.sector], ['west', 'C']);
    for (const request of h.requests) request.resolve(['20261011-110000']);
    await flush();
    assert.deepEqual(Object.keys(h.times()).sort(), ['goes@C-west', 'mrms']);
    h.dispose();
});

test('the 30 s refresh takes the live frames from whichever source the map runs on and keeps the cursor on the shown time', async () => {
    const h = harness();
    const set = { timestamps: [], index: [] };
    h.props.setTimestamps = (next) => set.timestamps.push(next);
    h.props.setCurrentIndex = (next) => set.index.push(next);
    h.props.timestamps = ['20261011-120000', '20261011-120200'];
    h.props.currentIndex = 1;
    let calls = 0;
    const setBeforeDrop = [];
    h.props.dropLiveListings = () => setBeforeDrop.push(set.timestamps.length);
    // A slid window: the oldest frame dropped off, a new one arrived, as the MRMS live listing does without Core.
    h.props.fetchLiveFrames = async () => { calls += 1; return ['20261011-120200', '20261011-120400']; };
    h.render();
    const refresh = [...h.timers.values()].find((timer) => timer.delay === 30000);
    await refresh.run();
    assert.equal(calls, 1);
    // Copied into this realm: the hook runs in a vm context, whose arrays are not this one's.
    assert.deepEqual([...set.timestamps.at(-1)], ['20261011-120200', '20261011-120400']);
    assert.deepEqual(set.index, [0], 'the cursor stays on 12:02 now that it is the first frame');
    assert.deepEqual(setBeforeDrop, [0], 'listings from before the new scan are dropped before the layers list for it');
    h.dispose();
});

test('no refresh timer runs while the map has no live source', () => {
    const offline = harness();
    offline.props.isConnected = false;
    offline.render();
    assert.ok(![...offline.timers.values()].some((timer) => timer.delay === 30000));
    offline.dispose();
    const sourceless = harness();
    sourceless.props.fetchLiveFrames = undefined;
    sourceless.render();
    assert.ok(![...sourceless.timers.values()].some((timer) => timer.delay === 30000));
    sourceless.dispose();
});
