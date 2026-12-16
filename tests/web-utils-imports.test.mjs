import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `@edgewarn/web-utils` is imported by subpath only, and each raster stack
 * imports only its own decoder subpath.
 * The root entry (`EdgeWARNDecoder`) loads every format and would blur the
 * raster-stack boundaries the isolation tests enforce. Neutral subpaths
 * (/geo, /time, /net, /alerts, /met) are shared by every stack.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
});
const all = walk(SRC).filter((p) => /\.(ts|tsx)$/.test(p));
const rel = (p) => path.relative(SRC, p).split(path.sep).join('/');
const specsOf = (p) => [...readFileSync(p, 'utf8').matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? m[3]);
const subpathOf = (spec) => (spec === '@edgewarn/web-utils' ? '' : spec.startsWith('@edgewarn/web-utils/') ? spec.slice('@edgewarn/web-utils/'.length) : null);

/** Decoder subpaths (plus the root) each stack is forbidden to import. */
const FORBIDDEN = {
    mrms: ['/nexrad', '/goes'],
    models: ['/nexrad', '/goes'],
    goes: ['/grib2', '/nexrad'],
    nexrad: ['/grib2', '/goes'],
};

const PREDATES_GOES = new Set(['components/Map/layers/goesCatalog.ts', 'components/Map/hooks/useGoesActiveLayerSync.ts']);
function stackOf(r) {
    if (r.startsWith('utils/mrms/') || /(^|\/)(mrms|Mrms)/.test(r)) return 'mrms';
    if (r.startsWith('utils/models/') || r.startsWith('config/models/') || r === 'config/models.ts'
        || r === 'workers/models.worker.ts' || r === 'workers/modelPoints.worker.ts'
        || r.startsWith('app/models/') || r.startsWith('components/ModelViewer/')
        || r.startsWith('components/Map/layers/models/') || r.startsWith('utils/sounding/')
        || r.startsWith('components/Sounding/') || r.startsWith('app/sounding/')) return 'models';
    if (r.startsWith('utils/goes/') || r === 'config/goes.ts' || r === 'workers/goes.worker.ts'
        || (r.startsWith('components/Map/') && /goes/i.test(r) && !PREDATES_GOES.has(r))) return 'goes';
    if (r.startsWith('utils/nexrad/') || r === 'config/nexrad.ts' || r === 'workers/nexrad.worker.ts'
        || (r.startsWith('components/Map/') && /(^|\/)(nexrad|Nexrad|useNexradVolumes|useNexradMapLibreLayer\.)/.test(r)
            && !/nexradMaplibreRender|nexradSites|nexradProducts|NexradStationCard/.test(r))) return 'nexrad';
    return null;
}

test('no src file imports the @edgewarn/web-utils root', () => {
    for (const file of all) {
        for (const spec of specsOf(file)) {
            assert.notEqual(spec, '@edgewarn/web-utils', `${rel(file)} imports the package root`);
        }
    }
});

test('each raster stack imports only its own @edgewarn/web-utils decoder subpath', () => {
    const counts = { mrms: 0, models: 0, goes: 0, nexrad: 0 };
    const fileCounts = { mrms: 0, models: 0, goes: 0, nexrad: 0 };
    for (const file of all) {
        const stack = stackOf(rel(file));
        if (!stack) continue;
        fileCounts[stack]++;
        for (const spec of specsOf(file)) {
            const sub = subpathOf(spec);
            if (sub === null) continue;
            counts[stack]++;
            for (const forbidden of FORBIDDEN[stack]) {
                assert.ok(!sub.startsWith(forbidden.slice(1)), `${rel(file)} (${stack}) imports ${spec}`);
            }
        }
    }
    // Guard against the stack classifier silently matching nothing.
    assert.ok(fileCounts.mrms >= 20 && fileCounts.models >= 40 && fileCounts.goes >= 20 && fileCounts.nexrad >= 12,
        JSON.stringify(fileCounts));
    assert.ok(counts.mrms + counts.models + counts.goes + counts.nexrad > 0, JSON.stringify(counts));
});

test('imported @edgewarn/web-utils subpaths are declared exports', () => {
    const manifest = JSON.parse(readFileSync(path.join(SRC, '..', 'node_modules', '@edgewarn', 'web-utils', 'package.json'), 'utf8'));
    const declared = new Set(Object.keys(manifest.exports).map((key) => (key === '.' ? '' : key.slice(2))));
    for (const file of all) {
        for (const spec of specsOf(file)) {
            const sub = subpathOf(spec);
            if (sub !== null) assert.ok(declared.has(sub), `${rel(file)} imports undeclared subpath ${spec}`);
        }
    }
});
