import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getDataset } from '@edgewarn/web-utils/models';
import { fieldsForModel, findIdxEntry, inputsFor } from '@edgewarn/web-utils/models';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { fromHalf, parseIdx } from '@edgewarn/web-utils/grib2';
import { parseViewerParams } from '../../src/utils/models/viewerParams.ts';
import { buildLatLonGrib } from '../fixtures/models/lcc-grib-builder.mjs';

/** Exercise the real inventory matcher, range fetcher, decoder and runner on a small source grid. */
async function runPublished({ product = 'mean', absent = null, corrupt = false, cancel = false, model = 'ecmwf-aifs-ens', cycle = 0 } = {}) {
    const dataset = getDataset(model);
    const originalGrid = dataset.grid;
    const originalFactors = dataset.factors;
    dataset.grid = { ...originalGrid, nx: 4, ny: 3 };
    dataset.factors = [1, 2, 4];
    const message = buildLatLonGrib(new Array(12).fill(product === 'sprd' ? 5 : 300), 4, 3, { grid: dataset.grid });
    const index = (type, number) => JSON.stringify({ param: '2t', levtype: 'sfc', step: 6, type, number, _offset: 0, _length: message.length });
    const asked = [];
    const out = [];
    const runner = new ModelJobRunner({
        cache: new ModelMessageCache({ memoryBytes: 1e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null }),
        post: (m) => out.push(m),
        fetch: async (url) => {
            asked.push(url);
            const published = /-enfo-(em|es)\.(grib2|index)/.test(url);
            if (published && absent !== null) {
                if (absent === 'field') return new Response('');
                return new Response('', { status: absent });
            }
            if (cancel) await runner.handle({ type: 'cancel', jobId: 1 });
            if (url.endsWith('.index')) {
                if (published) return new Response(index(product === 'sprd' ? 'es' : 'em'));
                return new Response(url.includes('-cf.') ? index('cf', 0) : Array.from({ length: 50 }, (_, i) => index('pf', i + 1)).join('\n'));
            }
            return new Response(corrupt && published ? new Uint8Array(20) : message, { status: 206 });
        },
    });
    try {
        await runner.handle({ type: 'decode', jobId: 1, model: dataset.id, product, fieldId: 'HRRR_TMP_2M',
            initMs: Date.UTC(2026, 9, 25, cycle), minutes: 360, level: 0, tiles: [{ tx: 0, ty: 0 }] });
        return { out, asked };
    } finally {
        dataset.grid = originalGrid;
        dataset.factors = originalFactors;
    }
}

for (const product of ['mean', 'sprd']) {
    test(`${product}: a published statistic needs one range and no members`, async () => {
        const { out, asked } = await runPublished({ product });
        assert.deepEqual(out.map((m) => m.type), ['tile', 'done']);
        assert.equal(asked.length, 2, 'one inventory and one range');
        assert.ok(asked.every((url) => /-enfo-(em|es)\.(grib2|index)/.test(url)));
        const value = fromHalf(new Uint16Array(out[0].data)[0]);
        assert.ok(Math.abs(value - (product === 'sprd' ? 5 : 26.85)) < 0.02, `stored value ${value}`);
        assert.equal(out[1].frame.provenance.reads.length, 1);
    });
}

for (const absent of [404, 403, 'field']) {
    test(`missing published statistic (${absent}) falls back to members`, async () => {
        const { out, asked } = await runPublished({ absent });
        assert.equal(out.at(-1).type, 'done');
        assert.equal(out.at(-1).frame.ensemble.membersUsed, 51);
        assert.ok(asked.some((url) => url.includes('-enfo-pf.')));
        assert.ok(asked.some((url) => url.includes('-enfo-cf.')));
        assert.ok(out.some((m) => m.type === 'progress'));
    });
}

for (const options of [{ absent: 500 }, { corrupt: true }]) {
    test(`source failure ${JSON.stringify(options)} is reported without member downloads`, async () => {
        const { out, asked } = await runPublished(options);
        assert.equal(out.at(-1).type, 'error');
        assert.ok(asked.every((url) => !/-enfo-(pf|cf)\./.test(url)));
    });
}

test('cancelling a published product does not start member fallback', async () => {
    const { out, asked } = await runPublished({ cancel: true });
    assert.deepEqual(out, []);
    assert.equal(asked.length, 1);
});

test('IFS cycles without published statistics go straight to members', async () => {
    const { out, asked } = await runPublished({ model: 'ecmwf-ifs-ens', cycle: 6 });
    assert.equal(out.at(-1).type, 'done');
    assert.equal(out.at(-1).frame.ensemble.membersUsed, 50);
    assert.ok(asked.every((url) => !/-enfo-(em|es)\./.test(url)));
});

for (const product of ['min', 'max']) {
    test(`configured published ${product} bypasses member reduction`, async () => {
        const dataset = getDataset('gefs');
        const saved = { grid: dataset.grid, factors: dataset.factors, products: dataset.products };
        dataset.grid = { ...dataset.grid, nx: 4, ny: 3 };
        dataset.factors = [1, 2, 4];
        dataset.products = [...dataset.products, { id: product, object: 'avg', extra: `ens ${product}` }];
        const message = buildLatLonGrib(new Array(12).fill(300), 4, 3, { grid: dataset.grid });
        // Product qualifiers are compiled with the dataset; emulate a source adding this product.
        const oldQualifier = dataset.qualifiers[product];
        dataset.qualifiers[product] = `ens ${product}`;
        const asked = [];
        const out = [];
        const runner = new ModelJobRunner({
            cache: new ModelMessageCache({ memoryBytes: 1e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null }),
            post: (m) => out.push(m),
            fetch: async (url) => {
                asked.push(url);
                return url.endsWith('.idx')
                    ? new Response(`1:0:d=2026102500:TMP:2 m above ground:6 hour fcst:ens ${product}:`)
                    : new Response(message, { status: 206 });
            },
        });
        try {
            await runner.handle({ type: 'decode', jobId: 1, model: 'gefs', product, fieldId: 'HRRR_TMP_2M',
                initMs: Date.UTC(2026, 9, 25), minutes: 360, level: 0, tiles: [{ tx: 0, ty: 0 }] });
            assert.deepEqual(out.map((m) => m.type), ['tile', 'done']);
            assert.equal(asked.length, 2);
            assert.ok(asked.every((url) => url.includes('/geavg.')));
        } finally {
            Object.assign(dataset, saved);
            if (oldQualifier === undefined) delete dataset.qualifiers[product];
            else dataset.qualifiers[product] = oldQualifier;
        }
    });
}

test('NBM percentiles select published rows, including fields with deterministic descriptors', () => {
    const dataset = getDataset('nbm');
    const entries = parseIdx(readFileSync(new URL('../fixtures/models/nbm/blend.t12z.core.f012.co.grib2.idx', import.meta.url), 'utf8'));
    for (const product of ['p10', 'p50', 'p90']) {
        const fields = fieldsForModel('nbm', product);
        assert.ok(fields.length > 0);
        for (const def of fields) {
            for (const sel of inputsFor(def, 'nbm')) {
                const entry = findIdxEntry(entries, sel, 720, dataset, product);
                assert.ok(entry, `${product} ${def.id}`);
                assert.ok(entry.extra.includes(`${product.slice(1)}% level`));
            }
        }
        const parsed = parseViewerParams(new URLSearchParams(`model=nbm&product=${product}`));
        assert.ok(fields.some((f) => f.id === parsed.state.field), 'default field belongs to the percentile');
    }
});
