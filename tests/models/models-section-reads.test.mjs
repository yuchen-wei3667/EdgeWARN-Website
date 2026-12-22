import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mergingBackend } from '../../src/utils/models/om/mergingBackend.ts';
import { OmPointRunner } from '../../src/utils/models/om/pointRunner.ts';
import { replayOmResponse } from '../helpers/omReplay.mjs';

/**
 * How a cross section is read: nearby ranges merge into few requests, and what a line has read once is not read again.
 * The fixture is every response of one real section (HRRR, three levels, a short line south-east of Denver).
 */
const { request, responses } = JSON.parse(readFileSync(new URL('../fixtures/models/om/hrrr-section-denver.json', import.meta.url), 'utf8'));

function section(extra = {}, serve = replayOmResponse) {
    const log = [], out = [];
    const runner = new OmPointRunner({
        post: (m) => { if (m.type !== 'section-progress') out.push(m); },
        fetch: async (url, init) => { const range = init?.headers?.Range ?? ''; log.push(`${url.split('/').pop()} ${range}`); return serve(responses, url, range); },
    });
    const read = async (more = {}) => { await runner.handle({ type: 'section', id: out.length + 1, ...request, ...extra, ...more }); return out.at(-1); };
    return { runner, read, log, out };
}

test('mergingBackend joins reads across small gaps, keeps far ones apart, caps a request and slices each answer', async () => {
    const reads = [];
    const bytes = Uint8Array.from({ length: 1000 }, (_, k) => k % 251);
    const backend = mergingBackend({
        count: async () => bytes.length, close: async () => {},
        getBytes: async (offset, size) => { reads.push([offset, size]); return bytes.subarray(offset, offset + size); },
    }, 50, 200);
    const asked = [[100, 10], [0, 20], [60, 5], [300, 10], [330, 150], [470, 40], [100, 10]];
    const got = await Promise.all(asked.map(([offset, size]) => backend.getBytes(offset, size)));
    got.forEach((part, k) => assert.deepEqual([...part], [...bytes.subarray(asked[k][0], asked[k][0] + asked[k][1])]));
    // 0-110 bridges gaps of 40 and 35; 300-480 is as much as fits in 200; 470-510 would pass it.
    assert.deepEqual(reads, [[0, 110], [300, 180], [470, 40]]);

    const failing = mergingBackend({ count: async () => 0, close: async () => {}, getBytes: async () => { throw new Error('gone'); } }, 50, 200);
    const results = await Promise.allSettled([failing.getBytes(0, 1), failing.getBytes(5, 1)]);
    assert.deepEqual(results.map((r) => r.reason?.message), ['gone', 'gone']);
});

test('a real section decodes from merged reads to what a point read gives at the same place', async () => {
    const { read, runner, out, log } = section();
    const done = await read();
    assert.equal(done.type, 'section', done.message);
    assert.equal(done.values.temperature_700hPa.length, request.i.length);
    assert.ok(done.terrain[0] > 1500 && done.terrain[0] < 1800, `Denver is about 1600 m up, got ${done.terrain[0]}`);
    // The run and both files open together, before any of them has answered.
    assert.deepEqual(log.slice(0, 3).map((line) => line.split(' ')[0]).sort(), ['HSURF.om', 'meta.json', log.find((l) => /^\d{4}-/.test(l)).split(' ')[0]].sort());

    await runner.handle({
        type: 'series', id: 9, model: request.model, runUrl: null, spatialUrl: request.spatialUrl, variables: ['temperature_700hPa', 'temperature_500hPa'],
        validTimes: [request.validMs], i: request.i[4], j: request.j[4], nearest: false,
    });
    const point = out.at(-1);
    assert.equal(point.type, 'series', point.message);
    for (const { variable, values } of point.series) assert.ok(Math.abs(done.values[variable][4] - values[0]) < 1e-5, `${variable}: ${done.values[variable][4]} vs ${values[0]}`);
});

test('a line read once is not read again: the same field costs nothing and a new level only itself', async () => {
    const { read, log } = section();
    const first = await read({ levels: [700, 500] });
    const before = log.length;
    const again = await read({ levels: [700, 500] });
    assert.equal(log.length, before, log.slice(before).join('\n'));
    assert.deepEqual([again.requests, again.bytesFetched], [0, 0]);
    assert.deepEqual(again.values, first.values);
    assert.deepEqual(again.terrain, first.terrain);
    const more = await read({ levels: [700, 675, 500] });
    assert.ok(more.values.temperature_675hPa.every(Number.isFinite));
    assert.ok(more.requests >= 1 && more.requests <= 2, `${more.requests} requests for one more level`);
});

test('a copy without a terrain file still gives its section, and a run not copied yet is named as that', async () => {
    const without = (all, url, range) => (url.endsWith('HSURF.om') ? new Response('', { status: 404 }) : replayOmResponse(all, url, range));
    const done = await section({}, without).read();
    assert.equal(done.type, 'section', done.message);
    assert.equal(done.terrain, null);
    assert.ok(done.values.temperature_700hPa.every(Number.isFinite));

    const late = await section({ spatialUrl: `${request.spatialUrl}-later` }).read();
    assert.deepEqual([late.type, late.missing, late.message], ['error', true, 'Open-Meteo has not copied this run yet. Pick an earlier run.']);
});

test('a terrain read that fails leaves the section without its ground, and the next one reads it again', async () => {
    let down = true;
    const { read } = section({}, (all, url, range) => (down && url.endsWith('HSURF.om') ? new Response('', { status: 500 }) : replayOmResponse(all, url, range)));
    const done = await read();
    assert.equal(done.type, 'section', done.message);
    assert.equal(done.terrain, null);
    assert.ok(done.values.temperature_700hPa.every(Number.isFinite));
    down = false;
    assert.ok((await read()).terrain[0] > 1500);
});

test('a field the copy lacks is named in plain words', async () => {
    const done = await section({ quantities: [[['wind_gust_component']]] }).read();
    assert.deepEqual([done.type, done.missing, done.message], ['error', true, "Open-Meteo's copy of this model has no wind gust component on pressure levels."]);
});

test('a step the run does not list says so, whatever the early file reads come to', async () => {
    const { read } = section({ validMs: request.validMs + 400 * 3_600_000 });
    const done = await read();
    assert.equal(done.type, 'error');
    assert.equal(done.missing, true);
    assert.match(done.message, /no .* step in this run yet/);
});
