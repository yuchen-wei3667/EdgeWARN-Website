import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { withActiveGoes } from '../src/components/Map/hooks/useGoesActiveLayerSync.ts';
import { GOES_PRODUCTS } from '@edgewarn/web-utils/goes';

const [A, B] = GOES_PRODUCTS;
const layer = (visible, opacity = 1) => ({ visible, opacity });

test('only the active GOES product is visible, at the GOES opacity', () => {
    const next = withActiveGoes({ [A]: layer(true), [B]: layer(false) }, B, 0.75);
    assert.deepEqual(next[A], layer(false));
    assert.deepEqual(next[B], layer(true, 0.75));
});

test('an unchanged list is returned as is, so the effect does not loop', () => {
    const list = { [A]: layer(true, 0.75), [B]: layer(false) };
    assert.equal(withActiveGoes(list, A, 0.75), list);
});

test('a ?goes= link set before the layer list loads draws once the entry arrives', () => {
    assert.deepEqual(withActiveGoes({}, A, 0.75), {});
    assert.deepEqual(withActiveGoes({ [A]: layer(false) }, A, 0.75)[A], layer(true, 0.75));
    const hook = readFileSync(new URL('../src/components/Map/hooks/useGoesActiveLayerSync.ts', import.meta.url), 'utf8');
    assert.match(hook, /\[layers\.activeGoesProductId, layers\.goesOpacity, entryReady, setActiveLayers\]/);
});
