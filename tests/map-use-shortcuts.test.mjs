import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Runs the real useShortcuts hook without React or a browser: a fake document collects the
// keydown listener, and a tiny useRef/useEffect pair keeps state between "renders".
function harness() {
    const listeners = new Set();
    const document = {
        addEventListener(type, fn) { if (type === 'keydown') listeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'keydown') listeners.delete(fn); },
    };
    const slots = [];
    let position = 0;
    const react = {
        useRef(value) {
            const i = position++;
            slots[i] ??= { current: value };
            return slots[i];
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
    // Evaluates a TypeScript module as CommonJS and returns its exports.
    const load = (path, requireFn = () => { throw new Error('no imports expected'); }, globals = {}) => {
        const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS },
        }).outputText;
        const context = { exports: {}, require: requireFn, ...globals };
        vm.runInNewContext(code, context);
        return context.exports;
    };
    // The registry and the modal flag have no imports, so the real files are evaluated as-is.
    const registry = load('../src/components/Map/keyboard/shortcutRegistry.ts');
    const modal = load('../src/components/Map/keyboard/modalState.ts');
    // The phone check and the drag flag are stubbed; the window stub answers matchMedia with the phone switch.
    const phone = { on: false };
    const pointer = { held: false };
    const win = { matchMedia: () => ({ matches: phone.on }) };
    const imports = {
        react,
        './shortcutRegistry': registry,
        './modalState': modal,
        '../breakpoints': { MAP_PHONE_QUERY: '(max-width: 767px)' },
        './pointerHeld': { pointerHeld: () => pointer.held },
    };
    const moduleExports = load('../src/components/Map/keyboard/useShortcuts.ts', id => {
        if (!imports[id]) throw new Error(`unexpected import ${id}`);
        return imports[id];
    }, { document, window: win });
    return {
        setPhone: on => { phone.on = on; },
        setPointerHeld: on => { pointer.held = on; },
        setModalOpen: on => modal.setModalOpen(on),
        listenerCount: () => listeners.size,
        dispatch(event) { for (const fn of [...listeners]) fn(event); },
        render(handlers) {
            position = 0;
            moduleExports.useShortcuts(handlers);
        },
        unmount() {
            for (const slot of slots) slot?.cleanup?.();
        },
    };
}

const press = (env, key, extra = {}) => {
    const event = {
        key, repeat: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false,
        defaultPrevented: false, target: null, preventDefault() { this.defaultPrevented = true; }, ...extra,
    };
    env.dispatch(event);
    return event;
};

test('a bound key runs its handler and is prevented', () => {
    const env = harness();
    let calls = 0;
    env.render({ 'window.layers': () => { calls += 1; } });
    const event = press(env, 'm');
    assert.equal(calls, 1);
    assert.equal(event.defaultPrevented, true);
});

test('a handler returning false leaves the key to the browser', () => {
    const env = harness();
    let calls = 0;
    env.render({ 'timeline.back': () => { calls += 1; return false; } });
    const event = press(env, 'ArrowLeft');
    assert.equal(calls, 1);
    assert.equal(event.defaultPrevented, false);
});

test('an event another listener already prevented is ignored', () => {
    const env = harness();
    let calls = 0;
    env.render({ 'window.layers': () => { calls += 1; } });
    press(env, 'm', { defaultPrevented: true });
    assert.equal(calls, 0);
});

test('unbound keys and bindings without a handler do nothing', () => {
    const env = harness();
    let calls = 0;
    env.render({ 'window.layers': () => { calls += 1; } });
    assert.equal(press(env, 'q').defaultPrevented, false);
    assert.equal(press(env, 'h').defaultPrevented, false);
    assert.equal(calls, 0);
});

test('typing in a field does not run a letter shortcut', () => {
    const env = harness();
    let calls = 0;
    env.render({ 'window.layers': () => { calls += 1; } });
    const input = { tagName: 'INPUT', isContentEditable: false, parentElement: null, getAttribute: () => null, hasAttribute: () => false };
    press(env, 'm', { target: input });
    assert.equal(calls, 0);
});

test('unmounting removes the keydown listener', () => {
    const env = harness();
    env.render({ 'window.layers': () => {} });
    assert.equal(env.listenerCount(), 1);
    env.unmount();
    assert.equal(env.listenerCount(), 0);
});

test('re-rendering uses the latest handler without adding a second listener', () => {
    const env = harness();
    const calls = [];
    env.render({ 'window.layers': () => { calls.push('first'); } });
    env.render({ 'window.layers': () => { calls.push('second'); } });
    assert.equal(env.listenerCount(), 1);
    press(env, 'm');
    assert.deepEqual(calls, ['second']);
});

test('a held pointer keeps tool keys inert, and the tool runs once the pointer is up', () => {
    const env = harness();
    let calls = 0;
    env.render({ 'tool.measure': () => { calls += 1; } });
    env.setPointerHeld(true);
    assert.equal(press(env, 'd').defaultPrevented, false);
    assert.equal(calls, 0);
    env.setPointerHeld(false);
    press(env, 'd');
    assert.equal(calls, 1);
});

test('on a phone, desktop-only rows are inert and timeline rows still act', () => {
    const env = harness();
    let windows = 0;
    let timeline = 0;
    env.render({ 'window.layers': () => { windows += 1; }, 'timeline.now': () => { timeline += 1; } });
    env.setPhone(true);
    assert.equal(press(env, 'm').defaultPrevented, false);
    assert.equal(windows, 0);
    press(env, 'n');
    assert.equal(timeline, 1);
    env.setPhone(false);
    press(env, 'm');
    assert.equal(windows, 1);
});

test('while the sheet is open, only the help key acts: arrows, N, / and tool keys are ignored', () => {
    const env = harness();
    const calls = { help: 0, arrows: 0, now: 0, search: 0, measure: 0 };
    env.render({
        'general.help': () => { calls.help += 1; },
        'timeline.forward': () => { calls.arrows += 1; },
        'timeline.now': () => { calls.now += 1; },
        'window.search': () => { calls.search += 1; },
        'tool.measure': () => { calls.measure += 1; },
    });
    env.setModalOpen(true);
    press(env, 'ArrowRight');
    press(env, 'n');
    press(env, '/');
    press(env, 'd');
    assert.deepEqual(calls, { help: 0, arrows: 0, now: 0, search: 0, measure: 0 });
    press(env, '?');
    assert.equal(calls.help, 1);
    env.setModalOpen(false);
    press(env, 'ArrowRight');
    assert.equal(calls.arrows, 1);
});
