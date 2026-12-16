import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelCancelled, ModelMissing, gridMismatch, getDataset, VIEWER_MODEL_IDS, getModelField, inputsFor, loadSourceAdapter, ModelFetcher, countPublishedSteps, makeRangeProbe, modelFileUrl, ModelHostError, projectionFor } from '@edgewarn/web-utils/models';
import { fromHalf, levelFromValues } from '@edgewarn/web-utils/grib2';
import { replayOmResponse } from '../helpers/omReplay.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/models/gem-rdps/temperature-replay.json', import.meta.url), 'utf8'));
const initMs = fixture.initMs;
const cache = () => new ModelMessageCache({ memoryBytes: 8e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null });
const replay = (log = []) => async (url, init = {}) => {
    log.push([url, init.headers?.Range]);
    return replayOmResponse(fixture.responses, url, init.headers?.Range ?? '');
};
const request = (extra = {}) => {
    const dataset = getDataset('gem-rdps'), def = getModelField(fixture.fieldId);
    return { dataset, def, selectors: inputsFor(def, dataset.id), model: dataset.id, initMs,
        product: 'mean', minutes: fixture.minutes, step: 6, level: 0, reducer: 'mean', ...extra };
};

for (const [id, category, hours] of [['gem-rdps', 'regional', 84], ['gem-gdps', 'global', 240]]) {
    test(`${id}: belongs to its viewer group and reads directly from the approved OM bucket`, () => {
        const d = getDataset(id);
        assert.ok(VIEWER_MODEL_IDS.includes(id));
        assert.equal(d.about.category, category);
        assert.equal(d.runSteps(12), hours);
        assert.equal(d.source.kind, 'om');
        assert.equal(d.factors[0], 1, 'the finest level preserves every native grid cell');
        assert.match(modelFileUrl(d, initMs, d.files[0], 6), /^https:\/\/openmeteo\.s3\.amazonaws\.com\/data_spatial\//);
        assert.match(d.about.attribution, /Open-Meteo/);
    });
    test(`${id}: discovery uses the native run manifest and respects a publication gap`, async () => {
        const d = getDataset(id), files = JSON.parse(readFileSync(new URL(`../fixtures/models/${id}/manifests.json`, import.meta.url), 'utf8'));
        const manifest = files[d.files[0]], log = [];
        let response = manifest;
        const probe = makeRangeProbe({ fetch: async (url, options) => {
            log.push(url);
            assert.equal(options.cache, 'no-store');
            assert.equal(options.headers, undefined);
            return new Response(JSON.stringify(response));
        } });
        assert.equal(await countPublishedSteps(d, initMs, probe), hours + 1);
        assert.equal(log.length, 1);
        assert.ok(log[0].endsWith('/2026/11/01/1200Z/meta.json'));
        response = { ...manifest, valid_times: manifest.valid_times.filter((_, k) => k !== 2) };
        assert.equal(await countPublishedSteps(d, initMs, probe), 2);
        response = { ...manifest, reference_time: '2026-10-31T12:00:00Z' };
        await assert.rejects(countPublishedSteps(d, initMs, probe), /Invalid forecast run manifest/);
        assert.equal(await countPublishedSteps(d, initMs, makeRangeProbe({ fetch: async () => new Response(null, { status: 404 }) })), 0);
        await assert.rejects(countPublishedSteps(d, initMs, makeRangeProbe({ fetch: async () => { throw new Error('Offline'); } })), ModelHostError);
    });
}

test('newest-run discovery asks for an unpublished OM manifest by listing, so the browser logs no 404', async () => {
    const d = getDataset('gem-gdps');
    const asked = [];
    const probe = makeRangeProbe({ fetch: async (url) => {
        asked.push(url);
        assert.ok(url.includes('list-type=2'), `fetched ${url} instead of listing it`);
        return new Response('<?xml version="1.0"?><ListBucketResult><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>', { status: 200 });
    } });
    assert.equal(await countPublishedSteps(d, initMs, probe, undefined, 0, { newest: true }), 0);
    assert.ok(asked.length > 0);
});

test('GDPS keeps hourly surface frames and three-hour pressure frames on their own streams', () => {
    const d = getDataset('gem-gdps');
    assert.ok(d.stepsFor(12).includes(84 * 60));
    assert.ok(!d.stepsFor(12).includes(85 * 60));
    assert.ok(d.stepsFor(12).includes(87 * 60));
    assert.equal(d.fieldSteps('HRRR_TMP_2M', 12), null);
    assert.ok(!d.fieldSteps('HRRR_TMP_500MB', 12).includes(60));
    assert.ok(d.fieldSteps('HRRR_TMP_500MB', 12).includes(180));
    assert.match(modelFileUrl(d, initMs, d.fileOf('prs', 'mean'), 24), /cmc_gem_gdps_15km_upper_level\/2026\/11\/01\/1200Z\/2026-11-02T1200.om$/);
    assert.match(modelFileUrl(d, initMs, d.fileOf('sfc', 'mean'), 24), /cmc_gem_gdps_15km\/2026\/11\/01\/1200Z\/2026-11-02T1200.om$/);
});

test('real RDPS OM grid decodes offline, matches native GRIB cells, and reuses byte ranges', async () => {
    const log = [], fetcher = new ModelFetcher({ cache: cache(), fetch: replay(log) });
    const adapter = await loadSourceAdapter(getDataset('gem-rdps').source, { om: async () => (await import('../../src/utils/models/om/gridReader.ts')).omGridAdapter });
    const result = await adapter.readInputs(request(), { fetcher, check() {} });
    assert.deepEqual([result.levels[0].nx, result.levels[0].ny], [1140, 1045]);
    for (const { i, j, om, grib } of fixture.samples) {
        const value = fromHalf(result.levels[0].data[j * 1140 + i]);
        assert.equal(value, om);
        assert.ok(Math.abs(value - grib) < 0.05);
    }
    assert.ok(result.fetched < 800_000, `${result.fetched} bytes instead of the full 65 MB object`);
    assert.ok(log.every(([url, range]) => url.startsWith('https://openmeteo.s3.amazonaws.com/') && range));
    const count = log.length;
    const again = await adapter.readInputs(request(), { fetcher, check() {} });
    assert.equal(again.fetched, 0);
    assert.equal(log.length, count);
    await assert.rejects(adapter.readInputs(request({ dataset: { ...getDataset('gem-rdps'), grid: { ...getDataset('gem-rdps').grid, nx: 2 } } }), { fetcher, check() {} }), /array dimensions/);
    await assert.rejects(adapter.readInputs(request({ selectors: [{ file: 'sfc', variable: 'NOT_PUBLISHED', level: 'surface', timing: 'instant' }] }), { fetcher, check() {} }), ModelMissing);
    await assert.rejects(adapter.readInputs(request(), { fetcher, check() { throw new ModelCancelled(); } }), ModelCancelled);
});

test('the existing model worker turns real OM input into map tiles and frame provenance', async () => {
    const messages = [];
    const runner = new ModelJobRunner({ cache: cache(), fetch: replay(), post: message => messages.push(message) });
    await runner.handle({ type: 'decode', jobId: 1, model: 'gem-rdps', product: 'mean', fieldId: fixture.fieldId,
        initMs, minutes: fixture.minutes, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.ok(!messages.some(m => m.type === 'error'), JSON.stringify(messages.find(m => m.type === 'error')));
    const tile = messages.find(m => m.type === 'tile'), done = messages.find(m => m.type === 'done');
    assert.ok(tile?.data.byteLength > 0);
    assert.equal(tile.channels, 1);
    assert.equal(done.frame.provenance.source, 'om');
    assert.match(done.frame.provenance.derivedFrom, /Open-Meteo/);
    assert.ok(done.frame.provenance.reads.length > 0);
});

test('OM and GRIB share missing-aware reducers, transforms and partial edge handling', () => {
    const values = Float32Array.of(1, 2, NaN, 4, 5, 6, 7, 8, 9);
    const mean = levelFromValues(values, 3, 3, 1, 2, 'mean', { scale: 2, offset: -1 });
    assert.deepEqual([...mean.data].map(fromHalf), [5, 11, 14, 17]);
    assert.deepEqual([...levelFromValues(values, 3, 3, 1, 2, 'max').data].map(fromHalf), [5, 6, 8, 9]);
    assert.ok(Number.isNaN(fromHalf(levelFromValues(Float32Array.of(NaN, 99), 2, 1, 0, 1, 'mean', {}, 50).data[1])));
    assert.equal(fromHalf(levelFromValues(Float32Array.of(1, 2, 1, 2), 2, 2, 1, 2, 'mode').data[0]), 2);
});

test('RDPS rotated axes preserve coordinates and give a distinct projection/cache identity', () => {
    const grid = getDataset('gem-rdps').grid, p = projectionFor(grid);
    const i = (360 - grid.lon1) / grid.dlon, j = -grid.lat1 / grid.dlat;
    const [lat, lon] = p.inverse(i, j);
    assert.ok(Math.abs(lat - (90 + grid.rotation.southPoleLat)) < 1e-9);
    assert.ok(Math.abs(lon - (grid.rotation.southPoleLon - 360)) < 1e-9);
    assert.ok(Math.abs(p.rotation(lat, lon)) < 1e-9);
    assert.equal(p.uniforms().kind, 4);
    assert.notEqual(p.key, projectionFor({ ...grid, rotation: undefined }).key);
    assert.deepEqual(gridMismatch(grid, { ...grid, rotation: undefined }), ['rotation']);
    for (const cell of [[0, 0], [1139, 1044], [400, 350], [650, 450]]) {
        const back = p.forward(...p.inverse(...cell));
        assert.ok(Math.hypot(back[0] - cell[0], back[1] - cell[1]) < 1e-6);
    }
});
