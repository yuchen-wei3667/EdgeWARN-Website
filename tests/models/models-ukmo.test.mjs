import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelCancelled, ModelHttpError, ModelMissing, getDataset, VIEWER_MODEL_IDS, getModelField, inputsFor, loadSourceAdapter, ModelFetcher, countPublishedSteps, makeRangeProbe, modelFileUrl, netcdfVariableUrl } from '@edgewarn/web-utils/models';
import { fromHalf } from '@edgewarn/web-utils/grib2';
import { Hdf5File } from '../../src/utils/models/netcdf/hdf5.ts';
import { buildHdf5 } from '../helpers/hdf5Builder.mjs';

const BUCKET = 'https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com';
const FILE = new URL('../fixtures/models/ukmo-global/fog-fraction.nc', import.meta.url);
const real = readFileSync(FILE);
const initMs = Date.UTC(2026, 10, 2, 0);
const cache = () => new ModelMessageCache({ memoryBytes: 8e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null });

/**
 * A browser's view of the Met Office bucket: HEAD gives Content-Length, a range answers 206, and Content-Range is not
 * exposed to the page (CORS exposes only ETag), so the response carries none. `files` maps a URL to its bytes.
 */
const bucket = (files, log = []) => async (url, init = {}) => {
    const bytes = files[url];
    log.push([init.method ?? 'GET', url, init.headers?.Range]);
    if (!bytes) return new Response(null, { status: 404 });
    if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(bytes.length) } });
    const range = /^bytes=(\d+)-(\d+)$/.exec(init.headers?.Range ?? '');
    assert.ok(range, `an absolute range, not ${init.headers?.Range}`);
    return new Response(bytes.subarray(Number(range[1]), Math.min(Number(range[2]) + 1, bytes.length)), { status: 206 });
};

const stepUrl = (step, name = 'fog_fraction_at_screen_level') =>
    `${BUCKET}/global-deterministic-10km/20261102T0000Z/20261102T${String(step).padStart(2, '0')}00Z-PT${String(step).padStart(4, '0')}H00M-${name}.nc`;

test('ukmo-global: reads the Met Office bucket directly as NetCDF, with no Open-Meteo in the path', () => {
    const d = getDataset('ukmo-global');
    assert.ok(VIEWER_MODEL_IDS.includes('ukmo-global'));
    assert.equal(d.source.kind, 'netcdf');
    assert.equal(d.pointSeries, null);
    assert.equal(d.capabilities.discovery, 'probe');
    assert.equal(d.about.derivedFrom, undefined);
    assert.doesNotMatch(d.about.attribution, /Open-Meteo/);
    assert.equal(modelFileUrl(d, initMs, d.fileOf('sfc', 'mean'), 3), stepUrl(3, 'temperature_at_screen_level'));
    assert.equal(modelFileUrl(d, initMs, d.fileOf('prs', 'mean'), 150),
        `${BUCKET}/global-deterministic-10km/20261102T0000Z/20261108T0600Z-PT0150H00M-temperature_on_pressure_levels.nc`);
    assert.equal(netcdfVariableUrl(modelFileUrl(d, initMs, d.fileOf('sfc', 'mean'), 3), 'wind_gust_at_10m'), stepUrl(3, 'wind_gust_at_10m'));
});

test('ukmo-global: hourly to 54 h, then 3-hourly and 6-hourly; the 06 and 18 UTC runs stop at 69 h', () => {
    const d = getDataset('ukmo-global');
    assert.equal(d.runSteps(0), 168);
    assert.equal(d.runSteps(18), 69);
    assert.deepEqual(d.stepsFor(0).filter((m) => m >= 54 * 60).map((m) => m / 60).slice(0, 4), [54, 57, 60, 63]);
    assert.ok(d.stepsFor(12).includes(150 * 60) && !d.stepsFor(12).includes(147 * 60));
    assert.deepEqual(d.stepsFor(6).slice(-3).map((m) => m / 60), [63, 66, 69]);
    assert.equal(d.fieldSteps('HRRR_TMP_2M', 0), null);
});

test('ukmo-global: a step is published once both its files are, probing by range and never listing the run', async () => {
    const d = getDataset('ukmo-global'), log = [];
    const out = new Set();
    // Hours 0 to 5 are out in both files; hour 6 only in the surface file.
    for (let h = 0; h <= 6; h++) out.add(modelFileUrl(d, initMs, d.fileOf('sfc', 'mean'), h));
    for (let h = 0; h <= 5; h++) out.add(modelFileUrl(d, initMs, d.fileOf('prs', 'mean'), h));
    const probe = makeRangeProbe({ fetch: async (url, init) => {
        log.push(url);
        assert.equal(init.headers.Range, 'bytes=0-0');
        return new Response(null, { status: out.has(url) ? 206 : 404 });
    } });
    assert.equal(await countPublishedSteps(d, initMs, probe), 6);
    assert.ok(log.every((url) => url.endsWith('.nc')), 'no ListObjectsV2 call');
    assert.ok(log.length < 24, `${log.length} probes`);
    assert.equal(await countPublishedSteps(d, initMs, makeRangeProbe({ fetch: async () => new Response(null, { status: 404 }) })), 0);
});

test('a real Met Office file decodes offline from absolute ranges, checks against h5py, and is cached', async () => {
    const d = getDataset('ukmo-global'), def = getModelField('OM_CLOUD_2M');
    const log = [], fetcher = new ModelFetcher({ cache: cache(), fetch: bucket({ [stepUrl(3)]: real }, log) });
    const adapter = await loadSourceAdapter(d.source);
    const request = (extra = {}) => ({ dataset: d, def, selectors: inputsFor(def, d.id), model: d.id, initMs, product: 'mean', minutes: 180, step: 3, level: 0, reducer: 'mean', ...extra });
    const result = await adapter.readInputs(request(), { fetcher, check() {} });
    const { nx, ny, data } = result.levels[0];
    assert.deepEqual([nx, ny], [2560, 1920]);
    // The file stores a fraction; the alias turns it to percent. Values are from h5py on the same file.
    for (const [j, i, fraction] of [[0, 0, 0], [40, 38, 0.5], [40, 40, 0.75], [1919, 2559, 0.25]]) {
        assert.equal(fromHalf(data[j * nx + i]), fraction * 100);
    }
    // The whole field is the whole file; the 64 KB tail read first overlaps its last chunks.
    assert.ok(result.fetched <= real.length + 64 * 1024, `${result.fetched} bytes of a ${real.length} byte file`);
    assert.equal(log.filter(([method]) => method === 'HEAD').length, 1);
    assert.ok(log.every(([, url]) => url === stepUrl(3)));
    const requests = log.length;
    assert.equal((await adapter.readInputs(request(), { fetcher, check() {} })).fetched, 0);
    assert.equal(log.length, requests);
    await assert.rejects(adapter.readInputs(request({ step: 4 }), { fetcher, check() {} }), (error) => error instanceof ModelHttpError && error.status === 404);
    await assert.rejects(adapter.readInputs(request({ selectors: [{ file: 'sfc', variable: 'NOT_PUBLISHED', level: 'surface', timing: 'instant' }] }), { fetcher, check() {} }), ModelMissing);
    await assert.rejects(adapter.readInputs(request({ dataset: { ...d, grid: { ...d.grid, nx: 2 } } }), { fetcher, check() {} }), /grid variables/);
    await assert.rejects(adapter.readInputs(request(), { fetcher: new ModelFetcher({ cache: cache(), fetch: bucket({ [stepUrl(3)]: real }) }), check() { throw new ModelCancelled(); } }), ModelCancelled);
});

test('the model worker turns a real NetCDF field into map tiles and frame provenance', async () => {
    const messages = [];
    const runner = new ModelJobRunner({ cache: cache(), fetch: bucket({ [stepUrl(3)]: real }), post: (message) => messages.push(message) });
    await runner.handle({ type: 'decode', jobId: 1, model: 'ukmo-global', product: 'mean', fieldId: 'OM_CLOUD_2M', initMs, minutes: 180, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.ok(!messages.some((m) => m.type === 'error'), JSON.stringify(messages.find((m) => m.type === 'error')));
    assert.ok(messages.find((m) => m.type === 'tile')?.data.byteLength > 0);
    const { frame } = messages.find((m) => m.type === 'done');
    assert.equal(frame.provenance.source, 'netcdf');
    assert.ok(frame.provenance.reads.length > 0);
});

// A builder file has the layout the Met Office writes: v2 object headers, chunks behind a v1 B-tree, deflate.
const value = ([l, r, c]) => l * 100 + r * 10 + c + 0.5;
const slab = (level, rows, cols) => Float32Array.from({ length: rows * cols }, (_, k) => value([level, Math.floor(k / cols), k % cols]));
const cube = { name: 'air_temperature', dims: [3, 5, 7], chunk: [1, 4, 4], filters: ['deflate'], at: value, data: null };

test('the HDF5 reader returns one level of a chunked cube, including chunks that overhang its edge', async () => {
    for (const filters of [['deflate'], ['shuffle', 'deflate'], []]) {
        // Twelve chunks over a leaf of four: the B-tree has two levels, so the descent must stop at the level asked for.
        const file = buildHdf5([{ ...cube, filters }, { name: 'pressure', dims: [3], data: Float32Array.of(100000, 85000, 50000) }]);
        const h5 = await Hdf5File.open({ count: async () => file.length, getBytes: async (o, n) => file.subarray(o, o + n) });
        const links = await h5.links(h5.rootAddress);
        assert.deepEqual([...links.keys()], ['air_temperature', 'pressure']);
        const ds = await h5.dataset(links.get('air_temperature'));
        assert.deepEqual(ds.dims, [3, 5, 7]);
        for (let level = 0; level < 3; level++) assert.deepEqual([...await h5.floats(ds, level)], [...slab(level, 5, 7)], `level ${level} with ${filters}`);
        assert.deepEqual([...await h5.floats(await h5.dataset(links.get('pressure')))], [100000, 85000, 50000]);
    }
});

test('the HDF5 reader reads a whole chunked 2-D field and fetches neighbouring chunks together', async () => {
    const at = ([r, c]) => Math.sin(r * 0.7) * 100 + Math.cos(c * 1.3) * 50 + r * c;
    const file = buildHdf5([{ name: 'v', dims: [90, 100], chunk: [40, 40], filters: ['deflate'], at }], { leaf: 4 });
    const reads = [];
    const h5 = await Hdf5File.open({ count: async () => file.length, getBytes: async (o, n) => { reads.push([o, n]); return file.subarray(o, o + n); } });
    const ds = await h5.dataset((await h5.links(h5.rootAddress)).get('v'));
    const values = await h5.floats(ds);
    assert.deepEqual([...values], Array.from({ length: 9000 }, (_, k) => Math.fround(at([Math.floor(k / 100), k % 100]))));
    // Headers and B-tree nodes are under 4 KB; the nine chunks lie back to back and arrive in one request.
    assert.equal(reads.filter(([, n]) => n > 4096).length, 1, JSON.stringify(reads));
});

test('the HDF5 reader names what it does not support', async () => {
    await assert.rejects(Hdf5File.open({ count: async () => 64, getBytes: async () => new Uint8Array(64) }), /not an HDF5 file/);
    const file = buildHdf5([{ ...cube, filters: [] }]);
    file[8] = 0; // superblock version 0
    await assert.rejects(Hdf5File.open({ count: async () => file.length, getBytes: async (o, n) => file.subarray(o, o + n) }), /superblock version 0 is not supported/);
});
