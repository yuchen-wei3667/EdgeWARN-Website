import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

/**
 * Runs the real useModelBarbs hook without React or a browser: a tiny useRef/useEffect/useState set keeps state
 * between "renders", the timers the hook sets are recorded instead of run, and the map is a fake that records
 * what is drawn and which one-shot listeners wait for `idle`.
 */
function harness() {
    const slots = [];
    let position = 0;
    const react = {
        useRef(value) {
            const i = position++;
            slots[i] ??= { current: value };
            return slots[i];
        },
        useState(value) {
            const i = position++;
            slots[i] ??= { value };
            return [slots[i].value, next => { slots[i].value = next; }];
        },
        useEffect(run, deps) {
            const i = position++;
            const previous = slots[i];
            const changed = !previous || !deps || deps.length !== previous.deps.length || deps.some((dep, j) => !Object.is(dep, previous.deps[j]));
            if (changed) {
                previous?.cleanup?.();
                slots[i] = { deps, cleanup: run() };
            }
        },
    };
    const timers = [];
    const globals = { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} };
    const code = ts.transpileModule(readFileSync(new URL('../../src/components/Map/maplibre/useModelBarbs.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    const imports = {
        react,
        '@edgewarn/web-utils/models': { speedAndDirection: () => ({ speed: 0, direction: 0 }) },
        '@edgewarn/web-utils/met': { convertMetersPerSecond: () => 0 },
        './layerOrder': { getBeforeId: () => undefined, LAYER_SLOT: {}, trackLayer() {}, unregisterLayerSlot() {} },
        './styleRecovery': { subscribeStyleRecovery: () => () => {} },
    };
    const context = { exports: {}, require: id => { if (!imports[id]) throw new Error(`unexpected import ${id}`); return imports[id]; }, ...globals };
    vm.runInNewContext(code, context);
    const idle = [];
    const sources = new Map();
    const map = {
        on() {}, off() {}, once: (type, fn) => { if (type === 'idle') idle.push(fn); },
        isStyleLoaded: () => true, hasImage: () => true, addImage() {}, getLayer: () => ({}),
        getSource: id => sources.get(id) ?? (sources.set(id, { setData() {} }), sources.get(id)),
        getCanvas: () => ({ clientWidth: 0, clientHeight: 0 }), unproject: () => ({ lng: 0, lat: 0 }),
    };
    const layer = { hasPendingFrame: false, shownFrame: 'f', readoutPending: false, sampler: () => () => null };
    const layerRef = { current: layer };
    return {
        timers, idle, layer, map,
        render: props => { position = 0; return context.exports.useModelBarbs({ map, layerRef, enabled: true, shownFrame: 'f', ...props }); },
    };
}

test('barbs redraw when the shown frame\'s readout data lands, with the shown frame unchanged', () => {
    const env = harness();
    env.render({ readoutVersion: 0 });
    const afterMount = env.timers.length;
    assert.ok(afterMount >= 1, 'a draw is scheduled on mount');
    env.render({ readoutVersion: 0 });
    assert.equal(env.timers.length, afterMount, 'a render with nothing changed schedules nothing');
    env.render({ readoutVersion: 1 });
    assert.equal(env.timers.length, afterMount + 1, 'a new readout version schedules a redraw');
});

test('the hook reports the frame its barbs are on screen for: not while the readout is pending, not before the map is idle', () => {
    const env = harness();
    env.layer.readoutPending = true;
    assert.equal(env.render({ readoutVersion: 0 }), null);
    env.timers.at(-1).fn();
    assert.equal(env.render({ readoutVersion: 0 }), null, 'an empty draw made before the readout data landed does not count');
    assert.equal(env.idle.length, 0);
    env.layer.readoutPending = false;
    env.render({ readoutVersion: 1 });
    env.timers.at(-1).fn();
    assert.equal(env.render({ readoutVersion: 1 }), null, 'drawn, but the source has not loaded the data yet');
    env.idle.at(-1)();
    assert.equal(env.render({ readoutVersion: 1 }), 'f', 'on screen at the next idle');
});

test('a draw that finds the style still loading is made again once the map settles', () => {
    const env = harness();
    env.map.isStyleLoaded = () => false;
    env.render({ readoutVersion: 0, spacingPx: 36 });
    env.timers.at(-1).fn();
    assert.equal(env.idle.length, 1, 'it waits for the map');
    env.map.isStyleLoaded = () => true;
    const before = env.timers.length;
    env.idle.at(-1)();
    assert.equal(env.timers.length, before + 1, 'and draws again');
});

test('barbs settle after a move before they draw, unless the caller says the camera never moves', () => {
    const env = harness();
    env.render({ readoutVersion: 0 });
    assert.ok(env.timers.at(-1).ms > 0);
    const still = harness();
    still.render({ readoutVersion: 0, settleMs: 0 });
    assert.equal(still.timers.at(-1).ms, 0);
});

test('the export waits for the barbs of a frame before it draws it', () => {
    const source = readFileSync(new URL('../../src/components/ModelViewer/export/useExportJob.ts', import.meta.url), 'utf8');
    assert.match(source, /drawable: shown && panel\.drawableAt\(t\) && barbsDrawn/);
    assert.match(source, /\[state\.phase[^\]]*barbsDrawn/, 'and looks again when they are drawn');
});
