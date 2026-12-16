import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Each raster stack stays isolated from the others (AGENTS.md): the model stack imports no MRMS, GOES or NEXRAD
 * module, and none of them imports a model module. Only the neutral shared modules (utils/s3, utils/helpers,
 * glProgram, layers/tiles, utils/grib2/sections) are common. The OM reader is further confined to its adapter.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
});
const all = walk(SRC).filter((p) => /\.(ts|tsx)$/.test(p));
const rel = (p) => path.relative(SRC, p).split(path.sep).join('/');
const specsOf = (p) => [...readFileSync(p, 'utf8').matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? m[3]);

/** The file a specifier names, relative to src (extension and index resolved), or null for a package. */
function resolve(from, spec) {
    let base;
    if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
    else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
    else return null;
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) return rel(candidate);
    }
    return rel(base);
}

const MODEL_OWNED = new Set(all.map(rel).filter((r) => {
    if (r.startsWith('utils/models/') || r.startsWith('config/models/') || r === 'config/models.ts' || r === 'workers/models.worker.ts' || r === 'workers/modelPoints.worker.ts') return true;
    if (r.startsWith('app/models/') || r.startsWith('components/ModelViewer/') || r.startsWith('components/Map/layers/models/')) return true;
    // The sounding feature stack reads model data, so it counts as model-owned: `utils/sounding/`,
    // its UI, `app/sounding/`, the worker and `utils/analysisContext.ts`.
    if (r.startsWith('utils/sounding/') || r.startsWith('components/Sounding/') || r.startsWith('app/sounding/')) return true;
    if (r === 'workers/sounding.worker.ts' || r === 'utils/analysisContext.ts') return true;
    return r.startsWith('components/Map/') && /(^|\/)(use)?[Mm]odel[A-Za-z]*\.(ts|tsx)$/.test(r);
}));
const OTHER_STACK = /(^|\/)(mrms|goes|nexrad)|(^|\/)(Mrms|Goes|Nexrad)|ewmrsScalarShader/;
const OTHER_OWNED = all.map(rel).filter((r) => OTHER_STACK.test(r) && !MODEL_OWNED.has(r));

test('the model stack is found, including the map layer files and hooks', () => {
    assert.ok(MODEL_OWNED.size >= 40, `found ${MODEL_OWNED.size} model files`);
    for (const expected of [
        'components/Map/maplibre/ModelMapLibreLayer.ts', 'components/Map/maplibre/modelsShader.ts', 'components/Map/maplibre/useModelContours.ts',
        'components/Map/layers/models/ModelTilePipeline.ts', 'utils/models/jobRunner.ts', 'workers/models.worker.ts', 'config/models.ts',
    ]) assert.ok(MODEL_OWNED.has(expected), `${expected} is checked`);
});

test('the model stack imports no MRMS, GOES or NEXRAD module', () => {
    for (const r of MODEL_OWNED) {
        const from = path.join(SRC, r);
        for (const spec of specsOf(from)) {
            const target = resolve(from, spec) ?? spec;
            assert.ok(!OTHER_STACK.test(target), `${r} imports ${spec}`);
            assert.ok(!spec.startsWith('@edgewarn/web-utils/nexrad') && !spec.startsWith('@edgewarn/web-utils/goes'), `${r} imports ${spec}`);
        }
    }
});

test('no MRMS, GOES or NEXRAD module imports a model module', () => {
    assert.ok(OTHER_OWNED.length >= 60, `found ${OTHER_OWNED.length} files of the other stacks`);
    for (const r of OTHER_OWNED) {
        const from = path.join(SRC, r);
        for (const spec of specsOf(from)) {
            const target = resolve(from, spec);
            assert.ok(!target || !MODEL_OWNED.has(target), `${r} imports ${spec}`);
        }
    }
});

test('the OM reader (GPL-2.0) is imported only by worker entry points and the job runner\'s source loader, and its package only inside utils/models/om', () => {
    const omFiles = [...MODEL_OWNED].filter((r) => r.startsWith('utils/models/om/'));
    assert.ok(omFiles.includes('utils/models/om/pointRunner.ts'));
    // The meteogram's worker, and the sounding source that runs inside the sounding worker.
    const runnerUsers = ['workers/modelPoints.worker.ts', 'utils/sounding/sources/omPointReader.ts', 'utils/models/jobRunner.ts'];
    for (const r of all.map(rel)) {
        const inside = omFiles.includes(r);
        const from = path.join(SRC, r);
        for (const spec of specsOf(from)) {
            if (spec.startsWith('@openmeteo/')) assert.ok(inside, `${r} imports ${spec}`);
            if (inside || runnerUsers.includes(r)) continue;
            const target = resolve(from, spec);
            assert.ok(!target || !target.startsWith('utils/models/om/'), `${r} imports ${spec}`);
        }
    }
});
