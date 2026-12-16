import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegistryView, legacyGeometry } from '../fixtures/models/registry-view.mjs';

const GOLDEN = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models', 'registry-golden.json'), 'utf8'));
const live = buildRegistryView(legacyGeometry);

/**
 * `registry-golden.json` was taken from the code as it stood before the config registry. Every
 * section is its own test so a failure names what drifted.
 */
for (const section of ['datasets', 'order', 'isobars', 'panes', 'paneList', 'legacy', 'levels', 'geometry', 'timeline']) {
    test(`the live ${section} equal the pre-registry golden`, () => {
        assert.deepEqual(live[section], GOLDEN[section]);
    });
}

test('every field definition equals the pre-registry golden', () => {
    assert.deepEqual(Object.keys(live.fields), Object.keys(GOLDEN.fields), 'same fields in the same order');
    for (const id of Object.keys(GOLDEN.fields)) assert.deepEqual(live.fields[id], GOLDEN.fields[id], id);
});
