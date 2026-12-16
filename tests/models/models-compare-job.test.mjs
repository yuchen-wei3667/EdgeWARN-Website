import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { getDataset } from '@edgewarn/web-utils/models';
import { fromHalf } from '@edgewarn/web-utils/grib2';
import { buildLatLonGrib } from '../fixtures/models/lcc-grib-builder.mjs';

test('comparison traverses real source, decode, physical units and tile contracts', async () => {
    const dataset = getDataset('ecmwf-aifs-ens');
    const saved = { grid: dataset.grid, factors: dataset.factors };
    dataset.grid = { ...dataset.grid, nx: 4, ny: 3 };
    dataset.factors = [1, 2, 4];
    const message = buildLatLonGrib(new Array(12).fill(300), 4, 3, { grid: dataset.grid });
    const out = [];
    const runner = new ModelJobRunner({ cache: new ModelMessageCache({ memoryBytes: 1e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null }), post: m => out.push(m),
        fetch: async url => url.endsWith('.index') ? new Response(JSON.stringify({ param: '2t', levtype: 'sfc', step: 6, type: 'em', _offset: 0, _length: message.length })) : new Response(message, { status: 206 }) });
    const sample = { initMs: Date.UTC(2026,9,25), minutes: 360, weight: 1 };
    const operand = { model: dataset.id, product: 'mean', fieldId: 'HRRR_TMP_2M', samples: [sample] };
    const req = { type: 'decode', jobId: 1, model: dataset.id, product: 'mean', fieldId: 'cmp~test', initMs: sample.initMs + 360 * 60000, minutes: 0, level: 0, tiles: [{tx:0,ty:0}],
        compare: { v: 1, expr: 'a - b', reference: dataset.id, alignment: 'native', operands: [{...operand,id:'a'},{...operand,id:'b'}] } };
    try {
        await runner.handle(req);
        assert.deepEqual(out.map(x => x.type), ['tile','done']);
        assert.ok([...new Uint16Array(out[0].data)].every(x => fromHalf(x) === 0));
        assert.equal(out[1].frame.compare.valueKind, 'delta');
        assert.equal(out[1].frame.compare.operands.length, 2);
        assert.equal(out[1].frame.provenance.reads.length, 2);
        out.length = 0;
        await runner.handle({ type: 'cancel', jobId: 2 });
        await runner.handle({...req,jobId:2});
        assert.equal(out.length, 0);
    } finally { Object.assign(dataset, saved); }
});
