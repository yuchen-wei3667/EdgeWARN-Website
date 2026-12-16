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

/** Files owned by the GOES stack: they may not import any MRMS module. */
// Under components/Map: anything named goes* (except the two EWMRS-era files that predate this stack).
const PREDATES = new Set(['components/Map/layers/goesCatalog.ts', 'components/Map/hooks/useGoesActiveLayerSync.ts']);
const GOES_OWNED = all.filter((p) => {
    const r = rel(p);
    if (r.startsWith('utils/goes/') || r === 'config/goes.ts' || r === 'workers/goes.worker.ts') return true;
    return r.startsWith('components/Map/') && /goes/i.test(r) && !PREDATES.has(r);
});

const MRMS_OWNED = all.filter((p) => /(^|\/)(mrms|Mrms)/.test(rel(p)) || rel(p).startsWith('utils/mrms/'));

test('the GOES stack shares no module with MRMS', () => {
    assert.ok(GOES_OWNED.length >= 20, `found ${GOES_OWNED.length} GOES files`);
    for (const expected of ['components/Map/maplibre/GoesMapLibreLayer.ts', 'components/Map/maplibre/goesShader.ts', 'components/Map/ui/GoesSectorControl.tsx', 'components/Map/hooks/useGoesSectorStatus.ts']) {
        assert.ok(GOES_OWNED.some((p) => rel(p) === expected), `${expected} is checked`);
    }
    for (const file of GOES_OWNED) {
        for (const spec of imports(file)) {
            assert.ok(!/mrms|Mrms|ewmrsScalarShader/.test(spec), `${rel(file)} imports ${spec}`);
            assert.ok(!spec.startsWith('@edgewarn/web-utils/grib2') && !spec.startsWith('@edgewarn/web-utils/nexrad'), `${rel(file)} imports ${spec}`);
        }
    }
});

test('no MRMS module imports GOES modules', () => {
    assert.ok(MRMS_OWNED.length >= 20);
    for (const file of MRMS_OWNED) {
        for (const spec of imports(file)) {
            assert.ok(!/(^|\/)goes|Goes/.test(spec), `${rel(file)} imports ${spec}`);
            assert.ok(!spec.startsWith('@edgewarn/web-utils/goes') && !spec.startsWith('@edgewarn/web-utils/nexrad'), `${rel(file)} imports ${spec}`);
        }
    }
});
