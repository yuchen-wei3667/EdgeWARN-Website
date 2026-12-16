/**
 * Measure a real, single-time sounding through the production Open-Meteo reader.
 * node --import ./tests/setup.mjs scripts/dev/models/probe-om-sounding.mjs
 * Optional: --run=2026-10-29T13:00 --valid=2026-10-29T15:00 --lat=35.22 --lon=-97.44 --out=/tmp/om-sounding
 * Network access required. Counts response bodies, excluding HTTP/TLS headers and the bundled WASM reader.
 * The metadata response passed to OmPointRunner is narrowed to one valid time: its normal UI job reads a run.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { OmPointRunner } from '../../../src/utils/models/om/pointRunner.ts';
import { speedAndDirection, getDataset, projectionFor } from '@edgewarn/web-utils/models';

const { values: args } = parseArgs({ options: Object.fromEntries(
    ['run', 'valid', 'lat', 'lon', 'out'].map(key => [key, { type: 'string' }]),
) });
const run = args.run ?? '2026-10-29T13:00';
const valid = args.valid ?? '2026-10-29T15:00';
const point = { lat: Number(args.lat ?? 35.22), lon: Number(args.lon ?? -97.44) };
const out = resolve(args.out ?? '/tmp/om-sounding');
const initMs = Date.parse(`${run}Z`);
const validMs = Date.parse(`${valid}Z`);
assert.ok(Number.isFinite(initMs) && Number.isFinite(validMs), 'Run/valid must be UTC ISO datetimes without Z');
assert.ok(Number.isFinite(point.lat) && Number.isFinite(point.lon));
const dataset = getDataset('hrrr');
const projection = projectionFor(dataset.pointSeries.grid);
const [fi, fj] = projection.forward(point.lat, point.lon);
const i = Math.round(fi), j = Math.round(fj);
assert.ok(i >= 0 && i + 40 < projection.nx && j >= 0 && j < projection.ny, 'Point must lie within HRRR');
const spatialUrl = dataset.pointSeries.spatialUrl(initMs);
const metadataUrl = `${spatialUrl}/meta.json`;
const levels = Array.from({ length: 39 }, (_, k) => 1000 - k * 25);
const fields = ['temperature', 'relative_humidity', 'wind_u_component', 'wind_v_component', 'geopotential_height'];
const upper = levels.flatMap(p => fields.map(f => `${f}_${p}hPa`));
const surface = ['temperature_2m', 'relative_humidity_2m', 'wind_u_component_10m', 'wind_v_component_10m', 'pressure_msl'];
const variables = [...upper, ...surface];
const requests = [];
let scenario = 'cold', variable = 'run metadata';
const measuredFetch = async (url, init = {}) => {
    const range = new Headers(init.headers).get('range');
    const started = performance.now();
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    if (!response.ok || (range && response.status !== 206)) {
        await response.body?.cancel();
        throw new Error(`${response.status} ${url} ${range ?? ''}`);
    }
    const body = new Uint8Array(await response.arrayBuffer());
    const contentRange = response.headers.get('content-range');
    assert.equal(response.headers.get('content-encoding'), null, 'Measurement expects unencoded S3 body');
    requests.push({ scenario, variable, url: String(url), range, status: response.status,
        contentRange, bytes: body.byteLength, ms: performance.now() - started });
    return new Response(body, { status: response.status, headers: response.headers });
};
const meta = await (await measuredFetch(metadataUrl)).json();
const timeMs = t => Date.parse(t.endsWith('Z') ? t.replace(/Z$/, ':00Z') : t);
const selectedTime = meta.valid_times.find(t => timeMs(t) === validMs);
assert.ok(selectedTime, `${valid} not yet listed in ${metadataUrl}`);
const missing = variables.filter(v => !meta.variables.includes(v));
assert.deepEqual(missing, [], 'Every requested sounding field must be present');
const scopedMeta = JSON.stringify({ ...meta, valid_times: [selectedTime] });
let result;
const runner = new OmPointRunner({
    post: message => { result = message; },
    fetch: (url, init) => String(url) === metadataUrl
        ? Promise.resolve(new Response(scopedMeta)) : measuredFetch(url, init),
});
let id = 0;
const read = async (names, x = i) => {
    await runner.handle({ type: 'series', id: ++id, model: 'ncep_hrrr_conus', runUrl: null,
        spatialUrl, variables: names, i: x, j, nearest: true });
    assert.equal(result.type, 'series', result.message);
    for (const series of result.series) {
        assert.equal(series.times.length, 1);
        assert.equal(series.times[0], validMs);
        assert.ok(Number.isFinite(series.values[0]), `${series.variable} must decode to a finite number`);
    }
    return Object.fromEntries(result.series.map(s => [s.variable, s.values[0]]));
};
const raw = {};
// Individual requests preserve attribution to each input field; the same runner/cache stays alive throughout.
for (let k = 0; k < variables.length; k++) {
    variable = variables[k];
    Object.assign(raw, await read([variable]));
    if ((k + 1) % 25 === 0) process.stderr.write(`Decoded ${k + 1}/${variables.length} fields\n`);
}
scenario = 'same cell, warm cache';
variable = 'all fields';
assert.deepEqual(await read(variables), raw);
scenario = 'cell 40 columns east, warm cache';
await read(variables, i + 40);

const [cellLat, cellLon] = projection.inverse(i, j);
const angle = projection.rotation(cellLat, cellLon);
const dewpoint = (t, rh) => {
    if (rh <= 0) return null;
    const gamma = Math.log(rh / 100) + 17.67 * t / (243.5 + t);
    return 243.5 * gamma / (17.67 - gamma);
};
const profile = levels.map(p => {
    const t = raw[`temperature_${p}hPa`], rh = raw[`relative_humidity_${p}hPa`];
    const gu = raw[`wind_u_component_${p}hPa`], gv = raw[`wind_v_component_${p}hPa`];
    const u = gu * Math.cos(angle) + gv * Math.sin(angle);
    const v = -gu * Math.sin(angle) + gv * Math.cos(angle);
    const wind = speedAndDirection(u, v);
    return { pressure_hPa: p, height_m_MSL: raw[`geopotential_height_${p}hPa`],
        temperature_C: t, relative_humidity_percent: rh, dewpoint_C_derived: dewpoint(t, rh),
        u_east_ms: u, v_north_ms: v, wind_speed_ms: wind.speed, wind_from_degrees: wind.direction };
});
const summarize = list => ({ requests: list.length, bytes: list.reduce((n, r) => n + r.bytes, 0) });
const byScenario = Object.fromEntries([...new Set(requests.map(r => r.scenario)), 'same cell, warm cache']
    .map(name => [name, summarize(requests.filter(r => r.scenario === name))]));
const cold = requests.filter(r => r.scenario === 'cold');
const categories = {
    runMetadata: summarize(cold.filter(r => !r.range)),
    fileTailAndDiscovery: summarize(cold.filter(r => r.range?.startsWith('bytes=-'))),
    absoluteRanges: summarize(cold.filter(r => r.range && !r.range.startsWith('bytes=-'))),
};
const byField = Object.fromEntries(variables.map(v => [v, summarize(cold.filter(r => r.variable === v))]));
const byVariableType = Object.fromEntries(fields.map(f => [f,
    summarize(cold.filter(r => r.range && !r.range.startsWith('bytes=-')
        && levels.some(p => r.variable === `${f}_${p}hPa`))),
]));
const report = {
    measuredAt: new Date().toISOString(), run, valid, point, cell: { i, j, lat: cellLat, lon: cellLon }, spatialUrl,
    levels: levels.length, upperAirInputs: upper.length, surfaceInputs: surface.length,
    fileBytes: Number(cold.find(r => r.contentRange)?.contentRange.split('/')[1]),
    byScenario, coldCategories: categories, byVariableType, byField,
    notes: [
        'Response-body bytes only; excludes headers, TLS, retries, and the locally installed WASM/JS decoder.',
        'One valid time selected in a metadata response shim; production OmPointRunner otherwise reads every listed step.',
        'Absolute ranges include lookup/index bytes, compressed chunks and metadata outside the fetched tail.',
        'First input also pays file discovery; see suffix ranges in the request log before attributing cost to its variable.',
        'Nearest cell; decoded chunks may contain many neighbouring cells. Caches are shared between scenarios.',
        'Dew point derived from temperature/RH; winds rotated from HRRR grid-relative to earth-relative.',
        'Pressure levels are unfiltered, including any below terrain; MSL pressure is not surface pressure.',
    ],
};
await mkdir(out, { recursive: true });
await writeFile(`${out}/usage.json`, JSON.stringify(report, null, 2) + '\n');
await writeFile(`${out}/requests.json`, JSON.stringify(requests, null, 2) + '\n');
await writeFile(`${out}/sounding.json`, JSON.stringify({ run, valid, cell: report.cell, profile,
    surfaceInputs: Object.fromEntries(surface.map(v => [v, raw[v]])), raw }, null, 2) + '\n');
const columns = Object.keys(profile[0]);
await writeFile(`${out}/sounding.csv`, [columns.join(','), ...profile.map(row => columns.map(k => row[k] ?? '').join(','))].join('\n') + '\n');
process.stdout.write(JSON.stringify({ ...report, byField: undefined, notes: undefined, out }, null, 2) + '\n');
