/** Live, paired n=20 benchmark. Run with --out=...; --compare=... checks identical decoded values and ETags. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { OmPointRunner } from '../../../src/utils/models/om/pointRunner.ts';
import { getDataset } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';

const { values: args } = parseArgs({ options: {
    out: { type: 'string' }, compare: { type: 'string' },
} });
assert.ok(args.out, 'Supply --out=path.json');
const output = resolve(args.out);
const before = args.compare ? JSON.parse(await readFile(resolve(args.compare), 'utf8')) : null;
const locations = [
    ['Seattle', 47.6062, -122.3321], ['Portland', 45.5152, -122.6784],
    ['San Francisco', 37.7749, -122.4194], ['Los Angeles', 34.0522, -118.2437],
    ['San Diego', 32.7157, -117.1611], ['Phoenix', 33.4484, -112.074],
    ['Las Vegas', 36.1699, -115.1398], ['Salt Lake City', 40.7608, -111.891],
    ['Denver', 39.7392, -104.9903], ['Albuquerque', 35.0844, -106.6504],
    ['Dallas', 32.7767, -96.797], ['Oklahoma City', 35.4676, -97.5164],
    ['Kansas City', 39.0997, -94.5786], ['Minneapolis', 44.9778, -93.265],
    ['Chicago', 41.8781, -87.6298], ['Nashville', 36.1627, -86.7816],
    ['Atlanta', 33.749, -84.388], ['Miami', 25.7617, -80.1918],
    ['New York', 40.7128, -74.006], ['Boston', 42.3601, -71.0589],
];
const variables = ['temperature_2m', 'wind_u_component_10m', 'wind_v_component_10m'];
const projection = projectionFor(getDataset('hrrr').pointSeries.grid);
const base = 'https://openmeteo.s3.amazonaws.com';
const layouts = [
    { name: 'run', dir: `${base}/data_run/ncep_hrrr_conus/2026/10/29/0900Z` },
    { name: 'spatial', dir: `${base}/data_spatial/ncep_hrrr_conus/2026/10/29/1300Z` },
];
const rows = [], etags = {}, manifests = {}, requests = [];
const result = { startedAt: new Date().toISOString(), locations, variables, layouts, manifests, etags, rows, requests,
    measurement: 'Actual fetch calls and uncompressed response body bytes, including manifests; excludes HTTP/TLS headers and browser OPTIONS. Fresh runner per location and cold scenario.' };
await mkdir(dirname(output), { recursive: true });
const save = () => writeFile(output, JSON.stringify(result, null, 2) + '\n');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
for (const layout of layouts) {
    for (const [name, lat, lon] of locations) {
        let scenario = 'cold';
        const fetchImpl = async (url, init = {}) => {
            const started = performance.now();
            const response = await fetch(url, { ...init, signal: init.signal
                ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
            const body = new Uint8Array(await response.arrayBuffer());
            const range = new Headers(init.headers).get('range');
            requests.push({ layout: layout.name, location: name, scenario, url, range,
                status: response.status, bytes: body.byteLength, ms: performance.now() - started });
            assert.ok(response.ok, `${response.status} ${url}`);
            if (range) assert.equal(response.status, 206, 'Range GET must return a partial response');
            const etag = response.headers.get('etag');
            assert.ok(etag, `ETag required: ${url}`);
            if (etags[url]) assert.equal(etag, etags[url], `Object changed within pass: ${url}`);
            if (before?.etags[url]) assert.equal(etag, before.etags[url], `Object changed between passes: ${url}`);
            etags[url] = etag;
            if (url.endsWith('/meta.json')) {
                const text = new TextDecoder().decode(body);
                if (manifests[url]) assert.equal(text, manifests[url], 'Manifest changed within pass');
                if (before) assert.equal(text, before.manifests[url], 'Manifest changed between passes');
                manifests[url] = text;
            }
            return new Response(body, { status: response.status, headers: response.headers });
        };
        const messages = [];
        const create = () => new OmPointRunner({ post: m => messages.push(m), fetch: fetchImpl });
        const [i, j] = projection.forward(lat, lon);
        const request = { type: 'series', id: 1, model: 'ncep_hrrr_conus', variables, i, j, nearest: false,
            runUrl: layout.name === 'run' ? layout.dir : null,
            spatialUrl: layout.dir.replace('data_run', 'data_spatial') };
        const measure = async (label, runner, concurrent = false) => {
            scenario = label;
            const start = requests.length, messageStart = messages.length, t0 = performance.now();
            if (concurrent) await Promise.all([runner.handle({ ...request, id: 2 }), runner.handle({ ...request, id: 3 })]);
            else await runner.handle(request);
            assert.equal(messages.length - messageStart, concurrent ? 2 : 1);
            for (const message of messages.slice(messageStart)) {
                assert.equal(message.type, 'series', message.message);
                assert.ok(message.series.every(s => s.values.every(Number.isFinite)), 'All requested values must be finite');
            }
            const decodedHash = digest(messages.at(-1).series);
            assert.ok(messages.slice(messageStart).every(m => digest(m.series) === decodedHash));
            const reads = requests.slice(start);
            const row = { layout: layout.name, location: name, scenario: label,
                requests: reads.length, uniqueRequests: new Set(reads.map(r => `${r.url}|${r.range}`)).size,
                bytes: reads.reduce((n, r) => n + r.bytes, 0),
                ms: performance.now() - t0, steps: messages.at(-1).series[0].times.length, decodedHash };
            if (before) {
                const previous = before.rows.find(r => r.layout === row.layout && r.location === name && r.scenario === label);
                assert.ok(previous, 'Paired baseline required');
                assert.equal(decodedHash, previous.decodedHash, `Decoded values changed: ${layout.name}/${name}/${label}`);
            }
            rows.push(row);
            await save();
        };
        const runner = create();
        await measure('cold', runner);
        await measure('warm', runner);
        await measure('concurrent', create(), true);
        process.stdout.write(JSON.stringify({ layout: layout.name, location: name, rows: rows.slice(-3).map(({ scenario, requests, bytes }) => ({ scenario, requests, bytes })) }) + '\n');
    }
}
result.completedAt = new Date().toISOString();
await save();
