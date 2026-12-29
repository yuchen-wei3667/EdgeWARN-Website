import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(`../../src/components/${path}`, import.meta.url), 'utf8');

/** Runs the real useModelContours hook on a fake map: `load(id, set)` answers an hour's request and `idle()` lets the map settle. */
function contoursOnFakeMap() {
    const cells = [];
    let at = 0;
    const cell = make => cells[at] ? cells[at++] : (cells[at] = make(), cells[at++]);
    const react = {
        useRef: current => cell(() => ({ current })),
        useState: value => { const c = cell(() => ({ value })); return [c.value, next => { c.value = next; }]; },
        useEffect: (run, deps) => {
            const c = cell(() => ({}));
            if (c.deps?.every((dep, i) => Object.is(dep, deps[i]))) return;
            c.cleanup?.();
            c.deps = deps;
            c.cleanup = run();
        },
    };
    const answers = new Map();
    const pipeline = { request: ({ frame }, { onContours }) => ({ settled: new Promise(done => answers.set(frame.id, set => { if (set) onContours(set); done(); })), cancel() {} }) };
    const modules = {
        react,
        '@/config/modelContourStyle': { MODEL_CONTOUR_STYLE: { weights: { normal: 1 }, majorWidth: [1, 1], minorWidth: [1, 1] } },
        '../../../utils/helpers/expiringMap.ts': { ExpiringMap: Map },
        '@/config/models': { ISOBAR_CACHE_FRAMES: 8, ISOBAR_LEVEL: 1 },
        '@/utils/models/protocol': { modelFrameId: frame => frame.id },
        '../layers/models/modelPipelineSingleton': { getModelPipeline: () => pipeline },
        '../layers/models/ModelTilePipeline': { lookAheadPriority: () => 2, MODEL_PRIORITY: { coarse: 0.5 } },
        './layerOrder': { getBeforeId() {}, LAYER_SLOT: {}, trackLayer() {}, unregisterLayerSlot() {} },
        './styleRecovery': { subscribeStyleRecovery: () => () => {} },
    };
    const exports = {};
    const { outputText } = ts.transpileModule(read('Map/maplibre/useModelContours.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS } });
    vm.runInNewContext(outputText, { exports, require: id => modules[id] ?? assert.fail(`unexpected import ${id}`) });
    let waiting = [];
    const map = {
        isStyleLoaded: () => true, getLayer: () => ({}), getSource: () => ({ setData() {} }),
        setPaintProperty() {}, setLayoutProperty() {}, once: (_type, fn) => waiting.push(fn),
    };
    return {
        drawn: (id, props) => { at = 0; return exports.useModelContours({ kind: 'pressure', map, enabled: true, frame: id && { id }, preloadFrames: [], ...props }); },
        load: async (id, set = { lines: [], centers: [] }) => { answers.get(id)(set); await new Promise(setImmediate); },
        requested: id => answers.has(id),
        forgetRequests: () => answers.clear(),
        idle: () => { const run = waiting; waiting = []; run.forEach(fn => fn()); },
    };
}

test('an hour\'s contours count as drawn once the map has settled on them, not when their data is handed over', async () => {
    const env = contoursOnFakeMap();
    assert.equal(env.drawn('f1'), false, 'still loading');
    await env.load('f1');
    assert.equal(env.drawn('f1'), false, 'handed to the source, not on screen');
    env.idle();
    assert.equal(env.drawn('f1'), true);
});

test('the previous hour\'s contours do not count for the next hour', async () => {
    const env = contoursOnFakeMap();
    env.drawn('f1');
    await env.load('f1');
    env.idle();
    assert.equal(env.drawn('f1'), true);
    assert.equal(env.drawn('f2'), false, 'the lines of f1 are still on the map');
    env.idle();
    assert.equal(env.drawn('f2'), false, 'an idle map without the new lines is not enough');
    await env.load('f2');
    env.idle();
    assert.equal(env.drawn('f2'), true);
});

test('contours are kept for a map that can step back and forgotten for one that draws each hour once', async () => {
    const asksAgain = async props => {
        const env = contoursOnFakeMap();
        env.drawn('f1', props);
        await env.load('f1');
        env.drawn('f2', props);
        env.forgetRequests();
        env.drawn('f1', props);
        return env.requested('f1');
    };
    assert.equal(await asksAgain(), false);
    assert.equal(await asksAgain({ once: true }), true);
});

test('there is nothing to wait for with contours off, no frame, or an hour that has none', async () => {
    const env = contoursOnFakeMap();
    assert.equal(env.drawn('f1', { enabled: false }), true);
    assert.equal(env.drawn(null), true);
    assert.equal(env.drawn('f3'), false);
    await env.load('f3', null);
    assert.equal(env.drawn('f3'), true, 'a missing pressure field must not hold an export up');
});

test('the export waits for the contours of a frame, on a map that never fades its symbols', () => {
    const job = read('ModelViewer/export/useExportJob.ts');
    assert.match(job, /drawable: shown && [^\n]*&& contoursDrawn,/);
    assert.match(job, /\[state\.phase[^\]]*contoursDrawn/, 'and looks again when they are drawn');
    assert.match(read('ModelViewer/export/ExportRenderer.tsx'), /fadeDuration: 0/);
});
