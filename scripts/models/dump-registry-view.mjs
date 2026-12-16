// Rewrites tests/fixtures/models/registry-golden.json from the live models API. Only for an intentional
// change of behaviour: the golden is what proves the registry did not change the existing datasets.
// Run: node --import ./tests/setup.mjs scripts/models/dump-registry-view.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildRegistryView, legacyGeometry } from '../../tests/fixtures/models/registry-view.mjs';

const target = fileURLToPath(new URL('../../tests/fixtures/models/registry-golden.json', import.meta.url));
writeFileSync(target, JSON.stringify(buildRegistryView(legacyGeometry), null, 1) + '\n');
console.log('wrote', target);
