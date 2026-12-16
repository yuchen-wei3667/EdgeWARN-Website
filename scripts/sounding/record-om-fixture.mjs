/**
 * Records every response one real sounding read makes, so the sounding source can be tested offline against real Open-Meteo bytes
 * (the OM reader's WASM decodes them in the test, as in `tests/models/models-point-series.test.mjs`).
 *
 *   node --import ./tests/setup.mjs scripts/sounding/record-om-fixture.mjs \
 *     --model=hrrr --run=2026-10-29T19:00 --valid=2026-10-29T21:00,2026-10-29T22:00 \
 *     --point=35.22,-97.44 --point=39.74,-104.99 --out=tests/fixtures/sounding/om-reader/hrrr-20261029-19z.json
 *
 * Ranges are stored coalesced per file, and a gap under the byte source's merge distance between two recorded ranges is
 * fetched and filled, so a replay that groups its reads differently from the recording still finds every byte it asks for.
 * Needs network. Open-Meteo data, CC BY 4.0. Writes the fixture, and prints each point's profile and the bytes/requests it cost.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { SoundingRunner } from '../../src/utils/sounding/soundingRunner.ts';

const MERGE_GAP_BYTES = 2048; // om/byteSource.ts
const { values: args } = parseArgs({ options: {
    model: { type: 'string' }, run: { type: 'string' }, valid: { type: 'string' }, point: { type: 'string', multiple: true }, out: { type: 'string' },
} });
if (!args.model || !args.run || !args.valid || !args.point?.length || !args.out) throw new Error('--model, --run, --valid, --point and --out are required');
const runMs = Date.parse(`${args.run}Z`);
const validTimes = args.valid.split(',').map((t) => Date.parse(`${t}Z`));
const points = args.point.map((p) => p.split(',').map(Number));

/** url -> [{ start, end, size, bytes }], plus whole (non-range) responses by url. */
const ranges = new Map();
const whole = new Map();
const recordingFetch = async (url, init = {}) => {
    const res = await fetch(url, init);
    const range = new Headers(init.headers).get('range');
    if (!res.ok && res.status !== 206) return res;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (range && res.status === 206) {
        const [start, end, size] = res.headers.get('content-range').match(/\d+/g).map(Number);
        if (!ranges.has(url)) ranges.set(url, []);
        ranges.get(url).push({ start, end, size, bytes });
    } else whole.set(url, { status: res.status, bytes });
    return new Response(bytes, { status: res.status, headers: res.headers });
};

// A step file that is opened first is also the one whose children are scanned to learn their order, so each valid time
// is read on a fresh runner (cold, as a user's first sounding of that time is), every point in turn.
const messages = [];
let id = 0;
const summary = [];
for (const validMs of validTimes) {
    const runner = new SoundingRunner({ post: (m) => messages.push(m), fetch: recordingFetch });
    for (const [lat, lon] of points) {
        messages.length = 0;
        await runner.handle({ type: 'column', id: ++id, model: args.model, lat, lon, run: runMs, validTimes: [validMs], vertical: false });
        const done = messages.find((m) => m.type === 'column' || m.type === 'error');
        if (done.type === 'error') throw new Error(`${lat},${lon}: ${done.kind} ${done.message}`);
        const { series } = done;
        summary.push({
            lat, lon, cell: series.cell, notes: series.notes, bytes: series.provenance.bytes, urls: series.provenance.urls.length,
            columns: series.columns.map((c) => ({ validMs: c.validMs, levels: c.p.length, surface: c.surface, top: { p: c.p.at(-1), z: c.z.at(-1) } })),
        });
    }
}

// Fill small gaps, then merge touching ranges.
const coalesced = {};
for (const [url, list] of ranges) {
    list.sort((a, b) => a.start - b.start);
    const merged = [];
    for (const r of list) {
        const last = merged.at(-1);
        if (last && r.start <= last.end + 1 + MERGE_GAP_BYTES) {
            if (r.start > last.end + 1) {
                const gap = await fetch(url, { headers: { Range: `bytes=${last.end + 1}-${r.start - 1}` } });
                const gapBytes = new Uint8Array(await gap.arrayBuffer());
                if (gap.status !== 206 || gapBytes.length !== r.start - last.end - 1) throw new Error(`gap fetch failed for ${url}`);
                last.bytes = Buffer.concat([last.bytes, gapBytes]);
                last.end = r.start - 1;
            }
            if (r.end > last.end) { last.bytes = Buffer.concat([last.bytes, r.bytes.subarray(last.end + 1 - r.start)]); last.end = r.end; }
        } else merged.push({ ...r, bytes: Buffer.from(r.bytes) });
    }
    for (const r of merged) {
        coalesced[`${url}|bytes=${r.start}-${r.end}`] = { status: 206, contentRange: `bytes ${r.start}-${r.end}/${r.size}`, body: Buffer.from(r.bytes).toString('base64') };
    }
}
for (const [url, r] of whole) coalesced[`${url}|`] = { status: r.status, contentRange: null, body: Buffer.from(r.bytes).toString('base64') };

const out = resolve(args.out);
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify({
    note: `Responses recorded ${new Date().toISOString().slice(0, 10)} from openmeteo.s3.amazonaws.com for ${args.model} sounding reads (run ${args.run}Z, valid ${args.valid}). Open-Meteo data, CC BY 4.0.`,
    model: args.model, initMs: runMs, validTimes, points: points.map(([lat, lon]) => ({ lat, lon })), responses: coalesced,
}));
process.stdout.write(`${JSON.stringify(summary, null, 2)}\nwrote ${out} (${Object.keys(coalesced).length} responses)\n`);
