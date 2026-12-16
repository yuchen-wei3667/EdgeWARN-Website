import test from 'node:test';
import assert from 'node:assert/strict';
import { CELL_SECTIONS, buildCellSeries, readCellMetric } from '../src/components/Map/utils/cellMetrics.ts';

const metric = (sectionId, id) => CELL_SECTIONS.find((section) => section.id === sectionId).metrics.find((m) => m.id === id);
const cell = (timestamp, properties) => ({ id: 1, bbox: [], timestamp, properties });

test('reads the Core property name and treats the missing marker as no value', () => {
    assert.equal(readCellMetric(cell('20261014-001000', { MUCAPE: 2400 }), metric('thermodynamics', 'mucape')), 2400);
    assert.equal(readCellMetric(cell('20261014-001000', { MUCAPE: -999 }), metric('thermodynamics', 'mucape')), null);
    assert.equal(readCellMetric(cell('20261014-001000', {}), metric('thermodynamics', 'mucape')), null);
});

test('falls back to older property spellings', () => {
    assert.equal(readCellMetric(cell('20261014-001000', { prob_tor: 12 }), metric('probsevere', 'tornado')), 12);
    assert.equal(readCellMetric(cell('20261014-001000', { max_z: 55 }), metric('intensity', 'compref')), 55);
});

test('the series covers the last hour up to the frame, oldest first, with gaps kept', () => {
    const end = Date.UTC(2026, 9, 14, 0, 40, 0);
    const history = [
        cell('20261014-003800', { VIL: 40 }),
        cell('20261014-002000', { VIL: -999 }),
        cell('20261013-232000', { VIL: 10 }),
        cell('20261014-004200', { VIL: 99 }),
        cell('20261014-003000', { VIL: 30 }),
    ];
    const series = buildCellSeries(history, metric('intensity', 'vil'), end);
    assert.deepEqual(series.map((point) => point.value), [null, 30, 40]);
    assert.ok(series.every((point, i) => i === 0 || series[i - 1].ms < point.ms));
});
