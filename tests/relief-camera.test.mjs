import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

/** The real camera hook with a minimal React: each call renders once and runs its effect. */
function camera() {
    let ref;
    const imports = {
        react: { useRef: (value) => (ref ??= { current: value }), useEffect: (run) => { run(); } },
        '@/utils/helpers/dom': { prefersReducedMotion: () => false },
        '../layers/models/modelRelief': { RELIEF_CAMERA: { pitch: 55, bearing: -15 }, RELIEF_CAMERA_MS: 900 },
    };
    const loaded = { exports: {} };
    const code = ts.transpileModule(readFileSync(new URL('../src/components/Map/maplibre/useReliefCamera.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, { exports: loaded.exports, require: (id) => { assert.ok(imports[id], id); return imports[id]; } });
    return loaded.exports.useReliefCamera;
}

function fakeMap(pitch = 0, bearing = 0) {
    const moves = [];
    const handler = { enable() {}, disable() {}, enableRotation() {}, disableRotation() {} };
    return {
        moves, getPitch: () => pitch, getBearing: () => bearing,
        easeTo: (to) => { moves.push(to.duration); ({ pitch, bearing } = to); },
        dragRotate: handler, touchPitch: handler, touchZoomRotate: handler, keyboard: handler,
    };
}

test('maps that open on a tilted camera with the 3D view off are laid flat at once', () => {
    const useReliefCamera = camera();
    const panel = fakeMap();
    useReliefCamera([panel], true);
    assert.deepEqual([panel.getPitch(), panel.getBearing()], [55, -15]);
    // A run set opens: its maps take the shared camera, and 3D is off for them.
    const runSet = fakeMap(55, -15);
    useReliefCamera([runSet], false);
    assert.deepEqual([runSet.getPitch(), runSet.getBearing(), runSet.moves], [0, 0, [0]]);
    const flat = fakeMap();
    useReliefCamera([flat], false);
    assert.deepEqual(flat.moves, [], 'a flat map is not moved');
});
