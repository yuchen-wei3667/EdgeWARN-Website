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
const imports = (p) => [...readFileSync(p, 'utf8').matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? m[3]);

/**
 * Generic code the MRMS, GOES, NEXRAD and model stacks share. These files may
 * import only the generic expiry helper, so sharing them never lets one stack reach another (the
 * per-stack isolation tests only check the stacks' own files).
 */
const EXPIRY_HELPER = path.join(ROOT, 'utils/helpers/expiringMap.ts');
const NEUTRAL = [
    EXPIRY_HELPER,
    ...walk(path.join(ROOT, 'components/Map/layers/tiles')),
    path.join(ROOT, 'components/Map/maplibre/glProgram.ts'),
    path.join(ROOT, 'utils/helpers/listingFetch.ts'),
    // Small helpers the stacks share (tile ids, geo maths, formatting, retry policy, device class).
    ...['tiles', 'geo', 'format', 'math', 'http', 'device'].map((name) => path.join(ROOT, `utils/helpers/${name}.ts`)),
].filter((p) => /\.(ts|tsx)$/.test(p));

test('shared raster modules depend only on the neutral expiry helper', () => {
    assert.ok(NEUTRAL.length >= 6, `found ${NEUTRAL.length} shared modules`);
    for (const file of NEUTRAL) {
        assert.deepEqual(imports(file).filter(specifier => path.resolve(path.dirname(file), specifier) !== EXPIRY_HELPER), [], `${path.relative(ROOT, file)} must stay free of imports`);
    }
});
