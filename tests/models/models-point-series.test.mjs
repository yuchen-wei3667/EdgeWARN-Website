import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MODEL_CONFIGS } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';
import { validateConfigs } from '@edgewarn/web-utils/models';
import { OmPointRunner, pointCells, spatialFileName } from '../../src/utils/models/om/pointRunner.ts';
import { PointSeriesClient, PointSeriesFailed, pointSeriesOf, seriesResults } from '../../src/components/ModelViewer/pointSeries.ts';
import { PointAnalysisService } from '../../src/components/ModelViewer/pointAnalysis.ts';
import { replayOmResponse } from '../helpers/omReplay.mjs';

/**
 * The meteogram's point series from Open-Meteo's `data_run/` copy. The fixture is every response one real read made
 * (HRRR 2026-10-29 09Z at Denver), so the GPL reader's WASM decodes real bytes offline. The GRIB2 values at the same
 * cell, run and step were read through the job runner on 2026-10-29 and are the reference.
 */
const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/models/om/hrrr-20261029-09z-denver.json', import.meta.url), 'utf8'));
/** The same, for a `data_spatial/` read of the 13Z run while Open-Meteo was still writing it (8 steps listed). */
const SPATIAL = JSON.parse(readFileSync(new URL('../fixtures/models/om/hrrr-20261029-13z-spatial-denver.json', import.meta.url), 'utf8'));
const RESPONSES = { ...FIXTURE.responses, ...SPATIAL.responses };
const INIT = Date.UTC(2026, 9, 29, 9);
const GRIB_AT_12H = { HRRR_TMP_2M: [20.168], HRRR_WIND_250MB: [20.703, 10.249] };
/** GRIB2 2 m temperature at the same cell, 13Z run, +0 h to +6 h. */
const GRIB_13Z = [1.70, 1.87, 4.63, 8.50, 11.64, 14.68, 16.67];

function replay(log = []) {
    return async (url, init = {}) => {
        const range = init.headers?.Range ?? '';
        log.push(range ? `${url.split('/').pop()} ${range}` : url.split('/').pop());
        return replayOmResponse(RESPONSES, url, range);
    };
}

const grid = (point) => projectionFor(getDataset('hrrr').pointSeries.grid).forward(point.lat, point.lng);
const frame = (fieldId, initMs = INIT, extra = {}) => ({ model: 'hrrr', product: 'mean', fieldId, initMs, minutes: 0, ...extra });

async function readFixture(variables = FIXTURE.variables, fetchImpl = replay()) {
    const out = [];
    const runner = new OmPointRunner({ post: (m) => out.push(m), fetch: fetchImpl });
    const [i, j] = grid(FIXTURE.point);
    await runner.handle({ type: 'series', id: 7, model: 'ncep_hrrr_conus', runUrl: FIXTURE.runUrl, spatialUrl: FIXTURE.runUrl.replace('data_run', 'data_spatial'), variables, i, j, nearest: false });
    return { message: out[0], runner };
}

async function readSpatial(runner, out, extra = {}) {
    const [i, j] = grid(SPATIAL.point);
    await runner.handle({ type: 'series', id: out.length + 1, model: 'ncep_hrrr_conus', runUrl: null, spatialUrl: SPATIAL.spatialUrl, variables: SPATIAL.variables, i, j, nearest: false, ...extra });
    return out.at(-1);
}

test('HRRR compiles a point-series copy whose run URLs follow the data_run and data_spatial layouts', () => {
    const series = getDataset('hrrr').pointSeries;
    assert.ok(series);
    assert.equal(series.runUrl(INIT), 'https://openmeteo.s3.amazonaws.com/data_run/ncep_hrrr_conus/2026/10/29/0900Z');
    assert.equal(series.runUrl(Date.UTC(2026, 0, 3, 21)), 'https://openmeteo.s3.amazonaws.com/data_run/ncep_hrrr_conus/2026/01/03/2100Z');
    assert.equal(series.spatialUrl(SPATIAL.initMs), SPATIAL.spatialUrl);
    assert.equal(spatialFileName(Date.UTC(2026, 9, 29, 15)), '2026-10-29T1500.om');
    assert.deepEqual(series.grid, getDataset('hrrr').grid, 'the copy is on the HRRR grid itself');
    assert.equal(FIXTURE.runUrl, series.runUrl(INIT));
    // Measured, not guessed: precipitation and dewpoint stay on GRIB2 (openMeteo.ts).
    assert.equal(series.fields.HRRR_APCP_1H, undefined);
    assert.equal(series.fields.HRRR_DPT_2M, undefined);
});

test('the validator rejects a point-series mapping that could not work', () => {
    const hrrr = MODEL_CONFIGS.find((c) => c.id === 'hrrr');
    const broken = {
        ...hrrr,
        pointSeries: {
            ...hrrr.pointSeries,
            bucket: 'https://example.com',
            cycles: [0, 25],
            fields: {
                NOT_A_FIELD: { variables: ['x'] },
                HRRR_WIND_10M: { variables: ['wind_u_component_10m'] },
                HRRR_TMP_2M: { variables: ['temperature_2m'], recipe: 'vector' },
                HRRR_MSLP: { variables: ['pressure_msl'] },
                HRRR_RH_2M: { variables: ['../meta'] },
            },
        },
    };
    const problems = validateConfigs([broken]).join('\n');
    for (const expected of ['not in APPROVED_DATA_ORIGINS', 'cycle 25', 'unknown field NOT_A_FIELD', 'HRRR_WIND_10M: recipe single does not fit a vector field', 'HRRR_TMP_2M needs 2 variables', 'an overlay', '"../meta"']) {
        assert.ok(problems.includes(expected), `expected "${expected}" in:\n${problems}`);
    }
    assert.deepEqual(validateConfigs(MODEL_CONFIGS).filter((p) => p.includes('pointSeries')), []);
});

test('a frame reads from the copy only for a mapped field of a cycle the copy keeps, on the plain product', () => {
    assert.equal(pointSeriesOf(frame('HRRR_TMP_2M')).inRunLayout, true);
    // data_run keeps every third HRRR cycle; data_spatial has the rest.
    assert.equal(pointSeriesOf(frame('HRRR_TMP_2M', Date.UTC(2026, 9, 29, 10))).inRunLayout, false);
    assert.equal(pointSeriesOf(frame('HRRR_APCP_1H')), null);
    assert.equal(pointSeriesOf(frame('HRRR_TMP_2M', INIT, { compare: { kind: 'x' } })), null);
    assert.equal(pointSeriesOf({ ...frame('HRRR_TMP_2M'), model: 'rrfs' }), null, 'RRFS has no copy configured');
});

test('point cells clamp to the grid and weigh bilinearly or pick the nearest', () => {
    const inside = pointCells(10.25, 20.5, 100, 50, false);
    assert.deepEqual({ x0: inside.x0, y0: inside.y0 }, { x0: 10, y0: 20 });
    assert.deepEqual(inside.weights, [0.375, 0.125, 0.375, 0.125]);
    const edge = pointCells(99.4, -0.4, 100, 50, false);
    assert.deepEqual({ x0: edge.x0, y0: edge.y0 }, { x0: 98, y0: 0 });
    assert.ok(Math.abs(edge.weights.reduce((a, b) => a + b) - 1) < 1e-12);
    assert.deepEqual(pointCells(3.6, 4.4, 100, 50, true), { x0: 4, y0: 4, width: 1, height: 1, weights: [1] });
});

test('real Open-Meteo bytes decode to the GRIB2 values at the same cell, in a few small requests', async () => {
    const log = [];
    const { message } = await readFixture(FIXTURE.variables, replay(log));
    assert.equal(message.type, 'series', message.message);
    assert.ok(message.bytesFetched < 25_000, `${message.bytesFetched} bytes`);
    assert.equal(log[0], 'meta.json');
    // Each file is opened with one suffix read that covers its size and metadata.
    for (const v of FIXTURE.variables) assert.ok(log.includes(`${v}.om bytes=-4096`), log.join('\n'));
    const t2m = message.series.find((s) => s.variable === 'temperature_2m');
    assert.equal(t2m.times.length, 19);
    assert.equal(t2m.times[0], INIT);

    const point = FIXTURE.point;
    const at12 = (fieldId) => seriesResults(point, frame(fieldId), [720], message).get(720);
    assert.ok(Math.abs(at12('HRRR_TMP_2M').raw[0] - GRIB_AT_12H.HRRR_TMP_2M[0]) < 0.1);
    // Grid-relative in the copy; at Denver the Lambert grid is turned ~5 degrees, so unrotated u/v would miss.
    const wind = at12('HRRR_WIND_250MB').raw;
    const [gu, gv] = GRIB_AT_12H.HRRR_WIND_250MB;
    assert.ok(Math.hypot(wind[0] - gu, wind[1] - gv) < 0.5, `rotated ${wind} vs GRIB2 ${GRIB_AT_12H.HRRR_WIND_250MB}`);
    const rawU = message.series.find((s) => s.variable === 'wind_u_component_250hPa').values[12];
    assert.ok(Math.abs(rawU - gu) > 0.5, 'the fixture really needs the rotation');
    const result = at12('HRRR_TMP_2M');
    assert.equal(result.metadata.provenance.source, 'om');
    assert.equal(result.frame.minutes, 720);
    assert.equal(result.status, 'ready');
});

test('a run data_run lacks is read from data_spatial, one file per step, and matches GRIB2 at the same cell', async () => {
    const out = [];
    const log = [];
    // The recorded run had finished by the time the fixture was last recorded; its meta is replayed as a run still being written.
    const unfinished = async (url, init) => {
        const res = await replay(log)(url, init);
        return url.endsWith('/meta.json') ? new Response((await res.text()).replace('"completed":true', '"completed":false'), { status: res.status }) : res;
    };
    const runner = new OmPointRunner({ post: (m) => out.push(m), fetch: unfinished });
    const done = await readSpatial(runner, out);
    assert.equal(done.type, 'series', done.message);
    assert.deepEqual([done.layout, done.complete], ['spatial', false], 'the run was still being written');
    const t2m = done.series[0];
    assert.equal(t2m.times[0], SPATIAL.initMs);
    for (let k = 0; k < GRIB_13Z.length; k++) assert.ok(Math.abs(t2m.values[k] - GRIB_13Z[k]) < 0.05, `+${k} h: ${t2m.values[k]} vs GRIB2 ${GRIB_13Z[k]}`);
    // Child metadata is batched without downloading the large unrelated gap in the old 1 MiB tail.
    assert.ok(done.bytesFetched < 250_000, `${done.bytesFetched} bytes`);
    assert.ok(done.requests <= 3 * t2m.times.length + 6, `${done.requests} requests`);
    assert.ok(GRIB_13Z.every((_, k) => log.includes(`${spatialFileName(SPATIAL.initMs + k * 3_600_000)} bytes=-8192`)), 'one file per step');

    // A second read of the run, with the order known and the bytes cached, costs nothing.
    const again = await readSpatial(runner, out);
    assert.deepEqual(again.series[0].values, t2m.values);
    assert.ok(again.requests <= 1, `${again.requests} requests`);

    // A stale order (Open-Meteo reordered its children) is noticed by the name check and relearned.
    for (const [key, order] of runner.children.childOrder) runner.children.childOrder.set(key, new Map([...order].map(([name, k]) => [name, k === 0 ? 1 : 0])).set('temperature_2m', 0));
    // The capture includes all child metadata for the first forecast step; other steps record only requested fields.
    const relearned = await readSpatial(runner, out, { validTimes: [t2m.times[1]] });
    assert.equal(relearned.type, 'series', relearned.message);
    assert.deepEqual(relearned.series[0].values, [t2m.values[1]]);
});

test('a run or variable the copy lacks, or a host ignoring ranges, is reported as an error the meteogram falls back from', async () => {
    const missingVar = (await readFixture(['dew_point_2m'])).message;
    assert.deepEqual([missingVar.type, missingVar.missing], ['error', true]);
    const out = [];
    const runner = new OmPointRunner({ post: (m) => out.push(m), fetch: replay() });
    await runner.handle({ type: 'series', id: 1, model: 'ncep_hrrr_conus', runUrl: null, spatialUrl: SPATIAL.spatialUrl.replace('1300Z', '1000Z'), variables: ['temperature_2m'], i: 1, j: 1, nearest: false });
    assert.deepEqual([out[0].type, out[0].missing], ['error', true]);
    let bodyCancelled = false;
    const whole = async (url, init = {}) => {
        if (!init.headers?.Range) return replay()(url, init);
        const body = new ReadableStream({ cancel() { bodyCancelled = true; } });
        return new Response(body, { status: 200 });
    };
    const fullFile = (await readFixture(['temperature_2m'], whole)).message;
    assert.equal(fullFile.type, 'error');
    assert.equal(fullFile.missing, false);
    assert.ok(bodyCancelled, 'a whole-file answer is never read');
});

test('spatial reads only the chart window and a later expansion reuses previously fetched bytes', async () => {
    const out = [], log = [];
    const runner = new OmPointRunner({ post: m => out.push(m), fetch: replay(log) });
    const times = [SPATIAL.initMs, SPATIAL.initMs + 3_600_000];
    const subset = await readSpatial(runner, out, { validTimes: times });
    assert.equal(subset.type, 'series', subset.message);
    assert.deepEqual(subset.series[0].times, times);
    const files = () => new Set(log.filter(line => line.includes('.om ')).map(line => line.split(' ')[0]));
    assert.equal(files().size, 2, 'Unrequested time files are never opened');
    log.length = 0;
    const expanded = await readSpatial(runner, out, { validTimes: [...times, times[1] + 3_600_000] });
    assert.equal(expanded.type, 'series', expanded.message);
    assert.deepEqual([...files()], [spatialFileName(times[1] + 3_600_000)]);
    assert.deepEqual(expanded.series[0].values.slice(0, 2), subset.series[0].values);
});

test('series results apply the field transforms, leave out steps the copy lacks or holds as missing', () => {
    const done = {
        type: 'series', id: 1, layout: 'run', version: '2026-10-29T10:29:20Z', complete: true, reads: [], bytesFetched: 0, requests: 0, ms: 0,
        series: [
            { variable: 'convective_inhibition', times: [INIT, INIT + 3_600_000], values: [147.95, Number.NaN] },
            { variable: 'visibility', times: [INIT], values: [16662.7] },
            { variable: 'geopotential_height_500hPa', times: [INIT], values: [5843] },
        ],
    };
    const point = { lat: 35.2, lng: -97.4 };
    const cin = seriesResults(point, frame('HRRR_SBCIN'), [0, 60, 120], done);
    assert.deepEqual([...cin.keys()], [0]);
    assert.ok(Math.abs(cin.get(0).raw[0] + 147.95) < 1e-9);
    assert.ok(Math.abs(seriesResults(point, frame('HRRR_VIS'), [0], done).get(0).raw[0] - 16.6627) < 1e-9);
    assert.ok(Math.abs(seriesResults(point, frame('HRRR_HGT_500MB'), [0], done).get(0).raw[0] - 584.3) < 1e-9);
    assert.equal(seriesResults(point, frame('HRRR_TMP_2M'), [0], done).size, 0, 'a variable not returned gives nothing');
});

function fakeWorker() {
    const worker = { posted: [], onmessage: null, onerror: null, postMessage(m) { this.posted.push(m); } };
    return worker;
}

test('the client resolves, fails and cancels requests through the worker, and gives up on a worker that cannot start', async () => {
    const worker = fakeWorker();
    let created = 0;
    const client = new PointSeriesClient(() => { created++; return worker; });
    const ok = client.read({ model: 'm', runUrl: 'u', spatialUrl: 's', variables: ['a'], i: 1, j: 2, nearest: false }, new AbortController().signal);
    assert.equal(worker.posted[0].type, 'series');
    worker.onmessage({ data: { type: 'series', id: worker.posted[0].id, series: [] } });
    assert.deepEqual((await ok).series, []);
    const failed = client.read({ model: 'm', runUrl: 'u', spatialUrl: 's', variables: ['a'], i: 1, j: 2, nearest: false }, new AbortController().signal);
    worker.onmessage({ data: { type: 'error', id: worker.posted[1].id, message: 'gone', missing: true } });
    await assert.rejects(failed, (e) => e instanceof PointSeriesFailed && e.missing);
    const controller = new AbortController();
    const cancelled = client.read({ model: 'm', runUrl: 'u', spatialUrl: 's', variables: ['a'], i: 1, j: 2, nearest: false }, controller.signal);
    controller.abort();
    await assert.rejects(cancelled);
    assert.deepEqual(worker.posted.at(-1), { type: 'cancel', id: worker.posted.at(-2).id });
    const stuck = client.read({ model: 'm', runUrl: 'u', spatialUrl: 's', variables: ['a'], i: 1, j: 2, nearest: false }, new AbortController().signal);
    worker.onerror(new Error('chunk failed'));
    await assert.rejects(stuck, PointSeriesFailed);
    await assert.rejects(client.read({ model: 'm', runUrl: 'u', spatialUrl: 's', variables: ['a'], i: 1, j: 2, nearest: false }, new AbortController().signal), PointSeriesFailed);
    assert.equal(created, 1);
});

test('a section read hands its progress reports to the caller and settles only on the answer', async () => {
    const worker = fakeWorker();
    const client = new PointSeriesClient(() => worker);
    const heard = [];
    const reading = client.section({ model: 'm', spatialUrl: 's', validMs: 0, levels: [500], quantities: [[['t']]], i: [1], j: [2], terrainUrl: null },
        new AbortController().signal, (progress) => heard.push(`${progress.stage} ${progress.done}/${progress.total} ${progress.bytes}`));
    const id = worker.posted[0].id;
    worker.onmessage({ data: { type: 'section-progress', id, stage: 'run', done: 0, total: 1, bytes: 0 } });
    worker.onmessage({ data: { type: 'section-progress', id, stage: 'levels', done: 3, total: 21, bytes: 4096 } });
    worker.onmessage({ data: { type: 'section', id, families: [['t']], values: {}, terrain: null, bytesFetched: 4096, requests: 2, ms: 1 } });
    assert.equal((await reading).requests, 2);
    assert.deepEqual(heard, ['run 0/1 0', 'levels 3/21 4096']);
});

test('the analysis service reads a run once per point and field, and returns nothing to fall back from on failure', async () => {
    const calls = [];
    let fail = false;
    let open = false;
    const client = {
        async read(request) {
            calls.push(request);
            if (fail) throw new PointSeriesFailed('nope', true);
            return { type: 'series', id: 1, layout: 'run', version: 'x', complete: !open, reads: [], bytesFetched: 0, requests: 0, ms: 0,
                series: [{ variable: 'temperature_2m', times: [INIT, INIT + 3_600_000], values: [10, 11] }] };
        },
    };
    const service = new PointAnalysisService({}, client);
    const point = FIXTURE.point;
    const signal = new AbortController().signal;
    const first = await service.sampleSeries(point, frame('HRRR_TMP_2M'), [0, 60, 120], signal);
    assert.deepEqual([...first.keys()], [0, 60]);
    assert.deepEqual(first.get(60).raw, [11]);
    await service.sampleSeries(point, frame('HRRR_TMP_2M'), [0, 60], signal);
    assert.equal(calls.length, 1, 'the second chart reuses the read');
    const [i, j] = grid(point);
    assert.deepEqual({ i: calls[0].i, j: calls[0].j, variables: calls[0].variables }, { i, j, variables: ['temperature_2m'] });
    assert.equal(calls[0].runUrl, FIXTURE.runUrl);
    assert.equal(calls[0].spatialUrl, FIXTURE.runUrl.replace('data_run', 'data_spatial'));
    // A cycle data_run lacks asks only data_spatial; a run still being written is asked again next time.
    open = true;
    const tenZ = frame('HRRR_TMP_2M', Date.UTC(2026, 9, 29, 10));
    await service.sampleSeries(point, tenZ, [0], signal);
    await service.sampleSeries(point, tenZ, [0], signal);
    assert.equal(calls.length, 3);
    assert.equal(calls[1].runUrl, null);
    open = false;
    calls.length = 1;
    fail = true;
    assert.equal((await service.sampleSeries(point, frame('HRRR_RH_2M'), [0], signal)).size, 0);
    assert.equal((await service.sampleSeries(point, frame('HRRR_APCP_1H'), [0], signal)).size, 0, 'unmapped fields never ask');
    assert.equal((await service.sampleSeries({ lat: 10, lng: 10 }, frame('HRRR_TMP_2M'), [0], signal)).size, 0, 'outside the grid');
    assert.equal(calls.length, 2);
    assert.equal((await new PointAnalysisService({}, null).sampleSeries(point, frame('HRRR_TMP_2M'), [0], signal)).size, 0);
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(service.sampleSeries(point, frame('HRRR_TMP_2M'), [0], aborted.signal));
});
