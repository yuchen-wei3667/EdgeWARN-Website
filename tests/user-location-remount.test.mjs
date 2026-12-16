import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

/** A one-component React stand-in: state, refs and effects by call order, with StrictMode's unmount and remount. */
function harness() {
    const slots = [];
    let position = 0;
    let effects = [];
    const react = {
        useState(initial) {
            const i = position++;
            if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial };
            return [slots[i].value, (next) => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
        },
        useRef(initial) { const i = position++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
        useCallback(fn) { position++; return fn; },
        useEffect(run, deps) {
            const i = position++;
            const previous = slots[i];
            const changed = !previous || !deps || previous.remounted || deps.some((d, k) => d !== previous.deps[k]);
            if (!changed) return;
            effects.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: run() }; });
        },
    };
    return {
        react,
        render(hook) { position = 0; const out = hook(); const run = effects; effects = []; run.forEach((e) => e()); return out; },
        /** StrictMode in development: every effect's cleanup runs, then every effect runs again. */
        strictRemount() {
            for (const slot of slots) if (slot && 'cleanup' in slot) { slot.cleanup?.(); delete slot.cleanup; slot.remounted = true; }
        },
    };
}

test('the location watch resumes after a remount, so "Alerts at my location" gets a position', () => {
    const h = harness();
    const watches = new Map();
    let nextId = 0;
    const geolocation = {
        watchPosition(ok) { const id = ++nextId; watches.set(id, ok); return id; },
        clearWatch(id) { watches.delete(id); },
    };
    const navigator = { geolocation };
    const loaded = { exports: {} };
    const code = ts.transpileModule(readFileSync(new URL('../src/hooks/useUserLocation.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, { exports: loaded.exports, require: (id) => (id === 'react' ? h.react : {}), navigator, Date });
    const use = () => loaded.exports.useUserLocation({});

    let state = h.render(use);
    state.startTracking();
    state = h.render(use);
    assert.equal(watches.size, 1);
    h.strictRemount();
    assert.equal(watches.size, 0, 'the unmount cleared the watch');
    state = h.render(use);
    assert.equal(watches.size, 1, 'the remount started it again');
    [...watches.values()][0]({ coords: { latitude: 32.99, longitude: -113.285, accuracy: 10 }, timestamp: 1 });
    state = h.render(use);
    assert.deepEqual([state.location.lat, state.location.lon], [32.99, -113.285]);

    state.stopTracking();
    h.strictRemount();
    h.render(use);
    assert.equal(watches.size, 0, 'a stopped watch stays stopped');
});
