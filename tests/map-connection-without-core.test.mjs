import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { fillTimelineGaps } from '../src/utils/helpers/timelineGaps.ts';
import { CORE_AVAILABILITY_TEXT, probeCoreAvailability, withTimeout } from '../src/utils/api/coreStatus.ts';
import { EDGEWARN_CORE_STATE_HEADER } from '../src/config/api.ts';
import { nearestIndexByTime } from '../src/components/Map/ui/timeline/timelineModel.ts';

const DEFAULT_LIVE_CLOCK = { kind: 'mrms', product: 'MergedReflectivityQCComposite_00.50' };

const MRMS_FRAMES = ['20261011-114000', '20261011-115000', '20261011-120000'];
const CORE_FRAMES = ['20261011-115800', '20261011-120000'];

// Runs the real connection hook with a minimal React: state lives in slots, `read()` renders again to see it.
function harness({ pathname = '/interactive-map', core, coreHealth = null, probe = null, mrms = async () => MRMS_FRAMES, online = true } = {}) {
    const slots = [];
    let position = 0;
    const react = {
        useRef(value) { const i = position++; return slots[i] ??= { current: value }; },
        useCallback(fn) { position++; return fn; },
        useState(value) {
            const i = position++;
            slots[i] ??= { value, set(next) { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; } };
            return [slots[i].value, slots[i].set];
        },
        useEffect() { position++; },
    };
    const probeUrls = [];
    // The products whose scans were listed for the frames.
    const listed = [];
    // The products whose scans were listed ahead of need.
    const warmed = [];
    const imports = {
        react,
        'next/navigation': { usePathname: () => pathname },
        '@/utils/colormaps/bundle': { loadBundledColormaps: async () => [] },
        '@/utils/api/clients': { createEdgeWARNClient: () => ({ fetchTimestamps: core, checkHealth: async () => ({}) }) },
        '../constants': { DEFAULT_MAP_PRODUCT: 'PrecipFlag_00.00', DEFAULT_PRODUCT: 'MergedReflectivityQCComposite_00.50' },
        '@/hooks/useSettings': { radarOpacityDefault: () => 0.8 },
        '@/utils/api/endpoint-cache': { touchEndpoint() {}, saveEndpoint() {}, generateEndpointName: () => 'Core' },
        '@/utils/api/defaultBaseUrl': { DEFAULT_API_BASE_URL: '/edgewarn-api' },
        '@/utils/helpers/debug': { debugLog() {} },
        './mrms/mrmsSource': {
            fetchMrmsTimelineNear: async () => MRMS_FRAMES, isMrmsProduct: (id) => !id.startsWith('ABI'),
            MRMS_UNAVAILABLE_REASON: 'MRMS radar is unavailable', MRMS_UNSUPPORTED_REASON: 'MRMS unsupported',
        },
        './mrms/mrmsPipelineSingleton': { isMrmsPipelineSupported: () => true },
        '@edgewarn/web-utils/goes': { GOES_PRODUCTS: ['ABI_C13'], GOES_RGB_PRODUCTS: [], DEFAULT_GOES_SECTOR: 'C' },
        './goes/goesView': { goesViewKey: (id) => id },
        '@/config/goes': { DEFAULT_GOES_SATELLITE: 'east' },
        './goes/goesSource': { fetchGoesBandTimelineNear: async () => [], isGoesS3Product: (id) => id.startsWith('ABI'), GOES_UNAVAILABLE_REASON: 'GOES satellite is unavailable' },
        '@edgewarn/web-utils/mrms': { MRMS_PRODUCTS: [{ id: 'MergedReflectivityQCComposite_00.50', available: true }, { id: 'PrecipFlag_00.00', available: true }] },
        '@edgewarn/web-utils/time': { parseTimestampUTC },
        '@/utils/helpers/timelineGaps': { fillTimelineGaps },
        '../archive/archiveModel': { archiveTimestamps: () => [] },
        './liveClock': {
            DEFAULT_LIVE_CLOCK, liveClockKey: (clock) => `${clock.kind}:${clock.product}`,
            fetchLiveClockFrames: (clock) => { listed.push(clock.product); return mrms(clock); },
            warmLiveClock: (clock) => { warmed.push(clock.product); },
            refreshLiveClockFrames: async (clock, existing) => [...existing, '20261011-121000'],
        },
        '../ui/timeline/timelineModel': { nearestIndexByTime },
        '@/utils/api/coreStatus': {
            CORE_AVAILABILITY_TEXT, withTimeout,
            probeCoreAvailability: (url) => {
                probeUrls.push(url);
                if (probe) return probe;
                return probeCoreAvailability(url, async () => {
                    if (coreHealth === 'throws') throw new TypeError('Failed to fetch');
                    return new Response('Upstream unavailable', {
                        status: 502, headers: coreHealth ? { [EDGEWARN_CORE_STATE_HEADER]: coreHealth } : {},
                    });
                });
            },
        },
    };
    const loaded = { exports: {} };
    const code = ts.transpileModule(readFileSync(new URL('../src/components/Map/layers/useMapConnection.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, {
        exports: loaded.exports, require: (id) => { assert.ok(imports[id], id); return imports[id]; },
        console: { warn() {} }, setTimeout, clearTimeout, setInterval, clearInterval, URL, Promise,
        navigator: { onLine: online },
        window: { location: { protocol: 'http:' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout },
    });
    const render = () => { position = 0; return loaded.exports.useMapConnection(); };
    const first = render();
    return { connect: (url) => first.handleConnect(url), read: render, probeUrls, listed, warmed, slots };
}

const unreachableCore = async () => { throw new Error('Failed to fetch'); };

test('on the interactive map an unreachable Core leaves the map on the latest MRMS scans', async () => {
    const h = harness({ core: unreachableCore });
    await h.connect();
    const state = h.read();
    assert.equal(state.connectionStatus, 'standalone');
    assert.equal(state.coreAvailability, 'unreachable');
    assert.equal(state.isConnected, false);
    assert.equal(state.error, null);
    assert.equal(state.liveLoading, null);
    assert.equal(state.loading, false);
    assert.deepEqual(state.timestamps, MRMS_FRAMES, 'the product\'s own scans, with no frames added between them');
    assert.deepEqual(h.listed, ['MergedReflectivityQCComposite_00.50']);
    assert.equal(state.currentIndex, state.timestamps.length - 1, 'the cursor opens on the newest scan');
    assert.ok(state.products.includes('MergedReflectivityQCComposite_00.50'), 'the layer catalog loads without Core');
    assert.deepEqual(h.probeUrls, ['/edgewarn-api']);
});

test('a Core with no frames yet leaves the map on the latest MRMS scans', async () => {
    const h = harness({ core: async () => [] });
    await h.connect();
    const state = h.read();
    assert.equal(state.connectionStatus, 'standalone');
    assert.equal(state.coreAvailability, 'no-frames');
    assert.equal(state.isConnected, false);
    assert.equal(state.error, null);
    assert.equal(state.liveLoading, null);
    assert.equal(state.loading, false);
    assert.deepEqual(state.timestamps, MRMS_FRAMES);
    assert.equal(state.currentIndex, MRMS_FRAMES.length - 1);
    assert.deepEqual(h.probeUrls, [], 'Core answered, so it is not probed');
    // The refresh lists newer scans, not Core's empty list.
    assert.deepEqual(await state.fetchLiveFrames(), [...MRMS_FRAMES, '20261011-121000']);

    // The homepage has no Core-less mode: it stays connected to Core with an empty timeline, as before.
    const home = harness({ pathname: '/', core: async () => [] });
    await home.connect();
    assert.equal(home.read().connectionStatus, 'online');
    assert.deepEqual(home.read().timestamps, []);
});

test('the proxy saying Core is not configured is shown as not configured', async () => {
    const h = harness({ core: unreachableCore, coreHealth: 'not-configured' });
    await h.connect();
    assert.equal(h.read().coreAvailability, 'not-configured');
    assert.equal(h.read().connectionStatus, 'standalone');
});

test('a Core that never answers falls back once the connect timeout runs out', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness({ core: () => new Promise(() => {}) });
    const done = h.connect();
    assert.equal(h.read().liveLoading, 'core', 'the map says it is connecting to Core while it waits');
    t.mock.timers.tick(12_000);
    await done;
    assert.equal(h.read().connectionStatus, 'standalone');
    assert.equal(h.read().coreAvailability, 'unreachable');
});

test('the scans are listed while Core is still being asked', async () => {
    let answer;
    const h = harness({ core: () => new Promise((resolve) => { answer = resolve; }) });
    const done = h.connect();
    assert.deepEqual(h.warmed, ['MergedReflectivityQCComposite_00.50']);
    answer(CORE_FRAMES);
    await done;
    assert.equal(h.read().connectionStatus, 'online');

    const home = harness({ pathname: '/', core: async () => CORE_FRAMES });
    await home.connect();
    assert.deepEqual(home.warmed, [], 'the homepage never runs without Core');
});

test('the map opens without waiting for the health check that says why Core is missing', async () => {
    let answer;
    const h = harness({ core: unreachableCore, probe: new Promise((resolve) => { answer = resolve; }) });
    await h.connect();
    assert.equal(h.read().connectionStatus, 'standalone');
    assert.deepEqual(h.read().timestamps, MRMS_FRAMES);
    assert.equal(h.read().coreAvailability, null, 'not known yet');
    answer('not-configured');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(h.read().coreAvailability, 'not-configured');
});

test('the live refresh lists newer MRMS scans without Core, and Core\'s own frames once it connects', async () => {
    const h = harness({ core: unreachableCore });
    await h.connect();
    assert.deepEqual(await h.read().fetchLiveFrames(), [...MRMS_FRAMES, '20261011-121000']);

    const online = harness({ core: async () => CORE_FRAMES });
    await online.connect();
    assert.equal(online.read().connectionStatus, 'online');
    assert.equal(online.read().coreAvailability, null);
    assert.deepEqual(await online.read().fetchLiveFrames(), CORE_FRAMES);
});

test('Core\'s frames have their gaps filled; without Core the frames are left as listed', async () => {
    const gappy = ['20261011-114000', '20261011-115000'];
    const online = harness({ core: async () => gappy });
    await online.connect();
    assert.deepEqual(await online.read().fetchLiveFrames(), fillTimelineGaps(gappy));
    assert.ok((await online.read().fetchLiveFrames()).length > gappy.length);
});

const GOES_FRAMES = ['20261011-114118', '20261011-114618', '20261011-115118'];
const byClock = async (clock) => (clock.kind === 'goes' ? GOES_FRAMES : MRMS_FRAMES);

test('without Core, putting satellite on the map makes its scans the frames', async () => {
    const h = harness({ core: unreachableCore, mrms: byClock });
    await h.connect();
    h.read().setLiveClock({ kind: 'goes', product: 'ABI_C13', sector: 'C' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const state = h.read();
    assert.deepEqual(state.timestamps, GOES_FRAMES);
    assert.equal(state.currentIndex, GOES_FRAMES.length - 1, 'on the newest scan, as it was');
    assert.deepEqual(h.listed, ['MergedReflectivityQCComposite_00.50', 'ABI_C13']);
    // The refresh follows the new product too.
    assert.deepEqual(await state.fetchLiveFrames(), [...GOES_FRAMES, '20261011-121000']);
    // The same clock again lists nothing.
    state.setLiveClock({ kind: 'goes', product: 'ABI_C13', sector: 'C' });
    assert.equal(h.listed.length, 2);
});

test('a product chosen while the first scans are listed is the one the map opens on', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let first = true;
    const h = harness({
        core: unreachableCore,
        mrms: async (clock) => {
            if (first) { first = false; await gate; }
            return byClock(clock);
        },
    });
    const done = h.connect();
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.read().setLiveClock({ kind: 'goes', product: 'ABI_C13', sector: 'C' });
    release();
    await done;
    assert.deepEqual(h.read().timestamps, GOES_FRAMES);
    assert.equal(h.read().connectionStatus, 'standalone');
    assert.deepEqual(h.listed, ['MergedReflectivityQCComposite_00.50', 'ABI_C13'], 'listed again for the new product, once');
});

test('without Core, a GOES product with no scans says satellite is unavailable', async () => {
    const h = harness({ core: unreachableCore, mrms: async () => { throw new Error('NOAA down'); } });
    // The URL opened the map on satellite before Core was asked.
    h.read().setLiveClock({ kind: 'goes', product: 'ABI_C13', sector: 'C' });
    await h.connect();
    assert.equal(h.read().error, 'EdgeWARN-Core is unreachable, and GOES satellite is unavailable.');
});

test('when MRMS is out of reach too the map says both, and goes offline', async () => {
    const h = harness({ core: unreachableCore, coreHealth: 'not-configured', mrms: async () => { throw new Error('NOAA down'); } });
    await h.connect();
    const state = h.read();
    assert.equal(state.connectionStatus, 'offline');
    assert.equal(state.error, 'EdgeWARN-Core is not configured, and MRMS radar is unavailable.');
    assert.equal(state.liveLoading, null);
});

test('the homepage and an offline browser keep the old offline behaviour', async () => {
    const home = harness({ pathname: '/', core: unreachableCore });
    await home.connect();
    assert.equal(home.read().connectionStatus, 'offline');
    assert.equal(home.read().coreAvailability, null);
    assert.deepEqual(home.probeUrls, []);

    const offline = harness({ core: unreachableCore, online: false });
    await offline.connect();
    assert.equal(offline.read().connectionStatus, 'offline');
    assert.deepEqual(offline.probeUrls, []);
});
