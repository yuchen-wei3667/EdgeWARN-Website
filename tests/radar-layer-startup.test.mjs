import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const SCANS = ['20261221-195400', '20261221-195600', '20261221-195800', '20261221-200000'];

/** Runs the real useRadarMapLibreLayer hook against a fake map, with every import but the hook's own logic stubbed. */
function harness(props = {}) {
    const cleanups = [];
    const react = {
        useRef: (value) => ({ current: value }),
        useCallback: (fn) => fn,
        useEffect: (run) => { const stop = run(); if (stop) cleanups.push(stop); },
    };
    class Layer {
        constructor(options) { this.options = options; this.id = `mrms-${options.product.id}`; }
        dispose() {}
        setSource(timestamp) { this.timestamp = timestamp; return this; }
        setOpacity() { return this; }
        setCrisp() { return this; }
        setPlaying() { return this; }
        setColormap() { return this; }
        setPrefetch(frames) { this.ahead = frames; return this; }
        setPreload() { return this; }
    }
    class Other {}
    const listeners = new Map();
    const layers = new Map();
    const map = {
        parsed: false,
        // Basemap tiles are loading for the whole test.
        isStyleLoaded: () => false,
        getZoom: () => 4,
        getLayer: (id) => layers.get(id),
        addLayer(layer) { if (!this.parsed) throw new Error('Style is not done loading'); layers.set(layer.id, layer); },
        removeLayer: (id) => layers.delete(id),
        moveLayer() {},
        on: (type, fn) => { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
        off: (type, fn) => { listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)); },
        emit: (type) => { for (const fn of listeners.get(type) ?? []) fn(); },
        listenerCount: () => [...listeners.values()].reduce((n, list) => n + list.length, 0),
    };
    const imports = {
        react,
        './styleRecovery': { subscribeStyleRecovery: () => () => {} },
        './geojsonUtils': { isStyleReady: (m) => m.parsed },
        './layerOrder': { getBeforeId: () => undefined, LAYER_SLOT: {} },
        './MrmsMapLibreLayer': { MrmsMapLibreLayer: Layer },
        './GoesMapLibreLayer': { GoesMapLibreLayer: Other },
        './GoesCompositeMapLibreLayer': { GoesCompositeMapLibreLayer: Other },
        '../layers/mrms/mrmsPipelineSingleton': { getMrmsPipeline: () => ({}), isMrmsPipelineSupported: () => true },
        '../layers/mrms/mrmsSource': { isMrmsProduct: () => true, pickMrmsFrame: (cursor) => cursor },
        '../layers/goes/goesPipelineSingleton': {},
        '../layers/goes/goesSource': { isGoesS3Product: () => false },
        '../layers/goes/goesSectorStore': {},
        '../layers/goes/goesView': {},
        '../utils/colormapResolution': { resolveProductColormap: () => null },
        '@edgewarn/web-utils/goes': { GOES_PRODUCTS: [], GOES_RGB_PRODUCTS: [], DEFAULT_GOES_SECTOR: 'C' },
        '@edgewarn/web-utils/mrms': { getMrmsProduct: (id) => ({ id }) },
        '@/config/mrms': { getMrmsBudgets: () => ({ prefetchFrames: 0 }) },
        '@/config/goes': {},
        '@/utils/helpers/device': { isPhoneClass: () => false, readDeviceEnv: () => ({}) },
    };
    const code = ts.transpileModule(readFileSync(new URL('../src/components/Map/maplibre/useRadarMapLibreLayer.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const context = { exports: {}, require: (id) => { if (!imports[id]) throw new Error(`unexpected import ${id}`); return imports[id]; } };
    vm.runInNewContext(code, context);
    context.exports.useRadarMapLibreLayer({
        map, activeLayers: { Refl: { visible: true, opacity: 1 } }, productTimestamps: { Refl: SCANS },
        currentTimestamp: '20261221-200000', crisp: false, ...props,
    });
    return { map, layers, unmount: () => { for (const stop of cleanups) stop(); } };
}

test('the radar layer is added when the style is parsed, while basemap tiles are still loading', () => {
    const { map, layers } = harness();
    assert.equal(layers.size, 0, 'nothing to add the layer to yet');
    map.parsed = true;
    map.emit('style.load');
    assert.deepEqual([...layers.keys()], ['mrms-Refl']);
});

test('a style replacement that dropped the radar layer adds it again on style.load', () => {
    const { map, layers } = harness();
    map.parsed = true;
    map.emit('style.load');
    layers.clear();
    map.emit('style.load');
    assert.deepEqual([...layers.keys()], ['mrms-Refl']);
});

test('unmounting leaves no listener on the map', () => {
    const { map, unmount } = harness();
    unmount();
    assert.equal(map.listenerCount(), 0);
});

test('at the newest scan the ones before it load ahead, nearest first, where the timeline can step back', () => {
    const ahead = (props) => {
        const { map, layers } = harness(props);
        map.parsed = true;
        map.emit('style.load');
        return layers.get('mrms-Refl').ahead;
    };
    assert.deepEqual([...ahead({ stepsBack: true })], SCANS.slice(0, 3).reverse());
    assert.deepEqual([...ahead({ stepsBack: true, currentTimestamp: SCANS[1] })], [SCANS[2], SCANS[3], SCANS[0]], 'the next ones come first');
    assert.deepEqual([...ahead()], [], 'the homepage map has no timeline');
});
