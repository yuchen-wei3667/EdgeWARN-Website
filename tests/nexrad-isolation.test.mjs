import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
});
const all = walk(ROOT).filter((p) => /\.(ts|tsx)$/.test(p));
const rel = (p) => path.relative(ROOT, p);
const imports = (p) => [...readFileSync(p, 'utf8').matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? m[3]);

/** Files owned by the NEXRAD native stack: they may not import any MRMS or GOES module. */
const NEXRAD_OWNED = all.filter((p) => {
    const r = rel(p);
    if (r.startsWith('utils/nexrad/') || r === 'config/nexrad.ts' || r === 'workers/nexrad.worker.ts') return true;
    // The /automation/alerts card's NEXRAD side.
    if (/^server\/automation\/alerts\/nexrad/.test(r)) return true;
    return r.startsWith('components/Map/') && /(^|\/)(nexrad|Nexrad|useNexradVolumes|useNexradMapLibreLayer\.)/.test(r)
        && !/nexradMaplibreRender|nexradSites|nexradProducts|NexradStationCard/.test(r);
});

const OTHER_OWNED = all.filter((p) => /(^|\/)(mrms|Mrms|goes|Goes)/.test(rel(p)) || /^utils\/(mrms|goes)\//.test(rel(p)));

test('the NEXRAD stack shares no module with MRMS or GOES', () => {
    assert.ok(NEXRAD_OWNED.length >= 18, `found ${NEXRAD_OWNED.length} NEXRAD files`);
    for (const expected of [
        'components/Map/maplibre/NexradMapLibreLayer.ts', 'components/Map/maplibre/nexradShader.ts',
        'components/Map/layers/nexrad/NexradFramePipeline.ts', 'components/Map/layers/nexrad/NexradGpuFrameStore.ts',
        'components/Map/hooks/useNexradVolumes.ts', 'workers/nexrad.worker.ts',
        'utils/nexrad/jobRunner.ts',
        'server/automation/alerts/nexradWindow.ts', 'server/automation/alerts/nexradStation.ts', 'server/automation/alerts/nexradSweep.ts',
    ]) assert.ok(NEXRAD_OWNED.some((p) => rel(p) === expected), `${expected} is checked`);
    for (const file of NEXRAD_OWNED) {
        for (const spec of imports(file)) {
            assert.ok(!/mrms|Mrms|goes|Goes|ewmrsScalarShader/.test(spec), `${rel(file)} imports ${spec}`);
            assert.ok(!spec.startsWith('@edgewarn/web-utils/grib2') && !spec.startsWith('@edgewarn/web-utils/goes'), `${rel(file)} imports ${spec}`);
        }
    }
});

test('no MRMS or GOES module imports the NEXRAD stack', () => {
    assert.ok(OTHER_OWNED.length >= 40);
    assert.ok(OTHER_OWNED.some((p) => rel(p) === 'server/automation/alerts/mrmsWindow.ts'), 'the alert card MRMS window is checked');
    for (const file of OTHER_OWNED) {
        for (const spec of imports(file)) {
            assert.ok(!/utils\/nexrad|config\/nexrad|nexrad\.worker|Nexrad[A-Z]/.test(spec), `${rel(file)} imports ${spec}`);
            assert.ok(!spec.startsWith('@edgewarn/web-utils/nexrad'), `${rel(file)} imports ${spec}`);
        }
    }
});

test('the decoder runs in plain Node: no DOM, no app imports', () => {
    // The decoder lives in @edgewarn/web-utils/nexrad, so that
    // subpath is allowed alongside relative imports; app/DOM imports are not.
    for (const file of NEXRAD_OWNED.filter((p) => rel(p).startsWith('utils/nexrad/decoder/'))) {
        for (const spec of imports(file)) assert.ok(spec.startsWith('./') || spec === '@edgewarn/web-utils/nexrad', `${rel(file)} imports ${spec}`);
    }
});
