import assert from 'node:assert/strict';
import test from 'node:test';
import { orderLegendLayers } from '../src/components/Map/utils/legendOrder.ts';

const MRMS = 'MergedReflectivityQCComposite_00.50';
const FIELD = 'HRRR_TMP_2M';

test('a model field over MRMS leads the legend, whichever was turned on first', () => {
    // A link registers the field before the radar; the radar still draws underneath.
    assert.deepEqual(orderLegendLayers([FIELD, MRMS], [FIELD, MRMS], FIELD), [FIELD, MRMS]);
    assert.deepEqual(orderLegendLayers([MRMS, FIELD], [MRMS, FIELD], FIELD), [FIELD, MRMS]);
});

test('within one slot the layer turned on last comes first', () => {
    assert.deepEqual(orderLegendLayers(['nohrsc_depth', 'gibs_sst'], ['nohrsc_depth', 'gibs_sst'], null), ['gibs_sst', 'nohrsc_depth']);
});

test('a layer with a scale that the order hook has not seen yet is still listed', () => {
    assert.deepEqual(orderLegendLayers([], [MRMS, FIELD], FIELD), [FIELD, MRMS]);
});
