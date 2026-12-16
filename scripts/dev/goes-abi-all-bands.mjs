#!/usr/bin/env node
/**
 * Decode all 16 ABI bands of one scan with the custom decoder (src/utils/goes), streaming from the
 * public NOAA bucket, and write a display PNG plus timing/CPU/memory stats per band. Run by hand.
 *
 *   node --import ./tests/setup.mjs scripts/dev/goes-abi-all-bands.mjs [--out DIR] [--sat goes19] [--sector RadC] [--display 2]
 *   node --import ./tests/setup.mjs scripts/dev/goes-abi-all-bands.mjs --compare 3 [--out DIR]
 *
 * `--compare N` times both transports N times per band (fresh process each, alternating order) and
 * writes DIR/compare.json with every run: `ranged` = AbiFile.read() (head GET, index, ranged
 * batches); `stream` = streamAbi() (all streams start at once, decode as bytes land).
 *
 * Each band runs in a fresh child process so its peak RSS and CPU time are its own. Decoding is
 * full resolution; afterwards the same byte ranges are re-downloaded without decoding to time the
 * network alone. `--display N` box-averages the 2 km grid by N for the PNG only (not timed).
 * Writes DIR/C01.png … C16.png and DIR/stats.json.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { AbiFile } from '@edgewarn/web-utils/goes';
import { ReadAheadSource } from '@edgewarn/web-utils/goes/feed';
import { streamAbi } from '@edgewarn/web-utils/goes/feed';

const args = new Map(process.argv.slice(2).flatMap((a, i, all) => (a.startsWith('--') ? [[a.slice(2), all[i + 1]]] : [])));
const SAT = args.get('sat') ?? 'goes19';
const SECTOR = args.get('sector') ?? 'RadC';
const OUT = path.resolve(args.get('out') ?? 'goes-bands');
const DISPLAY = Number(args.get('display') ?? 2);
const BUCKET = `https://noaa-${SAT}.s3.amazonaws.com`;

const BANDS = [
    [1, 0.47, 'Blue', 1], [2, 0.64, 'Red', 0.5], [3, 0.86, 'Veggie', 1], [4, 1.37, 'Cirrus', 2],
    [5, 1.61, 'Snow/Ice', 1], [6, 2.24, 'Cloud particle size', 2], [7, 3.9, 'Shortwave window', 2],
    [8, 6.19, 'Upper-level water vapor', 2], [9, 6.93, 'Mid-level water vapor', 2], [10, 7.34, 'Lower-level water vapor', 2],
    [11, 8.44, 'Cloud-top phase', 2], [12, 9.61, 'Ozone', 2], [13, 10.33, 'Clean longwave IR', 2],
    [14, 11.21, 'Longwave IR', 2], [15, 12.29, 'Dirty longwave IR', 2], [16, 13.28, 'CO2 longwave IR', 2],
].map(([band, um, name, km]) => ({ band, um, name, km }));

/** Brightness-temperature display range (K) per IR band; colder = whiter. */
const BT_RANGE = { 7: [200, 330], 8: [195, 260], 9: [195, 270], 10: [200, 280] };
const BT_DEFAULT = [185, 310];

// ---- PNG (8-bit greyscale) ---------------------------------------------------------------------

function png(gray, w, h) {
    const chunk = (type, data) => {
        const out = Buffer.alloc(12 + data.length);
        out.writeUInt32BE(data.length, 0);
        out.write(type, 4, 'latin1');
        data.copy(out, 8);
        out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
        return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
    const raw = Buffer.alloc((w + 1) * h);
    for (let y = 0; y < h; y++) raw.set(gray.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0)),
    ]);
}

// ---- Network timing ------------------------------------------------------------------------------

/** A fetch that logs each request's range, start, first byte and last byte. */
function timedFetch(log) {
    return async (url, init) => {
        const rec = { range: init?.headers?.Range, start: performance.now(), firstByte: 0, end: 0, bytes: 0 };
        log.push(rec);
        const res = await fetch(url, init);
        rec.firstByte = performance.now();
        const reader = res.body.getReader();
        const body = new ReadableStream({
            async pull(c) {
                const { value, done } = await reader.read();
                if (done) { rec.end = performance.now(); c.close(); return; }
                rec.bytes += value.length;
                c.enqueue(value);
            },
            cancel(reason) { rec.end ||= performance.now(); return reader.cancel(reason); },
        }, { highWaterMark: 0 });
        return new Response(body, { status: res.status, headers: res.headers });
    };
}

/** Wall time during which at least one request was in flight (overlaps counted once). */
function busyMs(log) {
    const spans = log.map((r) => [r.start, r.end || r.firstByte]).sort((a, b) => a[0] - b[0]);
    let total = 0, curStart = -1, curEnd = -1;
    for (const [a, b] of spans) {
        if (a > curEnd) { if (curEnd > curStart) total += curEnd - curStart; curStart = a; curEnd = b; } else curEnd = Math.max(curEnd, b);
    }
    return total + Math.max(0, curEnd - curStart);
}

/**
 * Download the same ranges the decoder asked for, in the same order (head first, then up to three
 * at a time like the decoder's fetch workers), draining bodies without decoding.
 */
async function downloadOnly(url, log) {
    const t0 = performance.now();
    const drain = async (range) => {
        const res = await fetch(url, { headers: { Range: range } });
        const reader = res.body.getReader();
        for (;;) if ((await reader.read()).done) break;
    };
    const [head, ...rest] = log.map((r) => r.range);
    await drain(head);
    let next = 0;
    await Promise.all(Array.from({ length: 3 }, async () => { while (next < rest.length) await drain(rest[next++]); }));
    return performance.now() - t0;
}

// ---- Worker: decode one band in this process ---------------------------------------------------

/** Time one transport and return only the measurements (no PNG); used by `--compare`. */
async function benchWorker(mode, url, size) {
    const rss0 = process.resourceUsage().maxRSS;
    const cpu0 = process.cpuUsage();
    const netLog = [];
    const t0 = performance.now();
    const g = mode === 'stream'
        ? await streamAbi(url, { size, fetcher: timedFetch(netLog) })
        : await (await AbiFile.open(new ReadAheadSource(url, { fetcher: timedFetch(netLog) }))).read();
    const wallMs = performance.now() - t0;
    const cpu = process.cpuUsage(cpu0);
    let sum = 0;
    for (let i = 0; i < g.data.length; i += 997) sum += g.data[i]; // checksum: both modes must agree
    return {
        mode, wallMs, cpuMs: (cpu.user + cpu.system) / 1000, peakRssMb: (process.resourceUsage().maxRSS - rss0) / 1024,
        ttfbMs: netLog[0].firstByte - netLog[0].start, busyMs: busyMs(netLog),
        firstDataMs: Math.min(...netLog.slice(1).map((r) => r.firstByte), Infinity) - t0,
        requests: netLog.length, fetchedMb: netLog.reduce((a, r) => a + r.bytes, 0) / 1048576, checksum: sum,
    };
}

async function worker(band, url, outDir) {
    const rss0 = process.resourceUsage().maxRSS;
    const cpu0 = process.cpuUsage();
    const t0 = performance.now();
    const netLog = [];
    const src = new ReadAheadSource(url, { fetcher: timedFetch(netLog) });
    const file = await AbiFile.open(src);
    const tOpen = performance.now();
    const g = await file.read();
    const t1 = performance.now();
    const cpu = process.cpuUsage(cpu0);
    const peakRssMb = (process.resourceUsage().maxRSS - rss0) / 1024;
    const net = {
        ttfbMs: netLog[0].firstByte - netLog[0].start,
        busyMs: busyMs(netLog),
        // Measured after the decode so it can't disturb the timings above.
        downloadOnlyMs: await downloadOnly(url, netLog),
    };

    // Display only (not timed): code -> 8-bit grey via a LUT in physical units. Sized for 16-bit
    // codes because band depth varies (C07 is 14-bit, most others 12-bit).
    const info = BANDS[band - 1];
    const [k0, fk1, fk2, bc1, bc2] = await Promise.all(['kappa0', 'planck_fk1', 'planck_fk2', 'planck_bc1', 'planck_bc2'].map((n) => file.scalar(n)));
    const lut = new Uint8Array(65536);
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 65536; c++) {
        const L = c * g.scale + g.offset;
        let v;
        if (band <= 6) {
            const refl = Math.min(1, Math.max(0, k0 * L));
            v = Math.sqrt(refl); // gamma 0.5 brightens dark land
        } else {
            const bt = (fk2 / Math.log(fk1 / Math.max(L, 1e-6) + 1) - bc1) / bc2;
            const [a, b] = BT_RANGE[band] ?? BT_DEFAULT;
            v = 1 - (bt - a) / (b - a);
        }
        lut[c] = Math.round(255 * Math.min(1, Math.max(0, v)));
    }
    // Physical range over valid pixels (reflectance or BT), from a code histogram.
    const hist = new Uint32Array(65536);
    for (let i = 0; i < g.data.length; i++) hist[g.data[i]]++;
    const physical = (c) => {
        const L = c * g.scale + g.offset;
        return band <= 6 ? k0 * L : (fk2 / Math.log(fk1 / Math.max(L, 1e-6) + 1) - bc1) / bc2;
    };
    let valid = 0, sum = 0;
    for (let c = 0; c < 65536; c++) {
        if (!hist[c] || c === g.fill) continue;
        const v = physical(c);
        lo = Math.min(lo, v); hi = Math.max(hi, v); valid += hist[c]; sum += v * hist[c];
    }

    // Box-average to the display grid (2 km grid / DISPLAY), skipping fill.
    const f = Math.round((info.km < 2 ? 2 / info.km : 1) * DISPLAY);
    const w = Math.floor(g.width / f), h = Math.floor(g.height / f);
    const gray = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let acc = 0, n = 0;
            for (let dy = 0; dy < f; dy++) {
                const row = (y * f + dy) * g.width + x * f;
                for (let dx = 0; dx < f; dx++) { const c = g.data[row + dx]; if (c !== g.fill) { acc += c; n++; } }
            }
            gray[y * w + x] = n ? lut[Math.round(acc / n)] : 0;
        }
    }
    writeFileSync(path.join(outDir, `C${String(band).padStart(2, '0')}.png`), png(gray, w, h));

    return {
        ...info, url, time: g.time, width: g.width, height: g.height, units: g.units,
        wallMs: t1 - t0, openMs: tOpen - t0, decodeMs: t1 - tOpen,
        cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000, ...net,
        peakRssMb, outputMb: g.data.byteLength / 1048576,
        fetchedMb: src.bytesFetched / 1048576, requests: src.requests,
        chunks: g.stats.chunksDecoded, inflatedMb: g.stats.bytesInflated / 1048576,
        physical: { kind: band <= 6 ? 'reflectance' : 'brightness temperature (K)', min: lo, max: hi, mean: sum / valid },
        validFraction: valid / g.data.length, display: { width: w, height: h },
    };
}

// ---- Orchestrator ------------------------------------------------------------------------------

async function listKeys(prefix) {
    const res = await fetch(`${BUCKET}/?list-type=2&prefix=${prefix}`);
    return [...(await res.text()).matchAll(/<Key>([^<]+)<\/Key>.*?<Size>(\d+)<\/Size>/gs)].map((m) => ({ key: m[1], size: Number(m[2]) }));
}

/** Newest scan start (`sYYYYDDDHHMMSSs`) that has all 16 bands, from this hour or the last. */
async function latestScan() {
    for (let back = 0; back < 3; back++) {
        const d = new Date(Date.now() - back * 3600_000);
        const doy = String(Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400_000)).padStart(3, '0');
        const keys = await listKeys(`ABI-L1b-${SECTOR}/${d.getUTCFullYear()}/${doy}/${String(d.getUTCHours()).padStart(2, '0')}/`);
        const byScan = new Map();
        for (const k of keys) {
            const m = /-M\dC(\d\d)_G\d+_(s\d+)_/.exec(k.key);
            if (!m) continue;
            if (!byScan.has(m[2])) byScan.set(m[2], new Map());
            byScan.get(m[2]).set(Number(m[1]), k);
        }
        const full = [...byScan].filter(([, bands]) => bands.size === 16).sort(([a], [b]) => (a < b ? 1 : -1));
        if (full.length) return { scan: full[0][0], keys: full[0][1] };
    }
    throw new Error('No complete 16-band scan in the last 3 hours');
}

async function main() {
    if (args.has('worker')) {
        const result = args.has('bench')
            ? await benchWorker(args.get('bench'), args.get('url'), Number(args.get('size')))
            : await worker(Number(args.get('worker')), args.get('url'), OUT);
        process.stdout.write(JSON.stringify(result));
        return;
    }
    if (args.has('compare')) return compare(Number(args.get('compare')));
    mkdirSync(OUT, { recursive: true });
    const { scan, keys } = await latestScan();
    console.error(`${SAT} ${SECTOR} scan ${scan}: decoding 16 bands, one process each`);
    const self = fileURLToPath(import.meta.url);
    const bands = [];
    for (let b = 1; b <= 16; b++) {
        const url = `${BUCKET}/${keys.get(b).key}`;
        const child = spawnSync(process.execPath, [...process.execArgv, self, '--worker', String(b), '--url', url, '--out', OUT, '--display', String(DISPLAY)],
            { encoding: 'utf8', maxBuffer: 1 << 24 });
        if (child.status !== 0) throw new Error(`band ${b} failed:\n${child.stderr}`);
        const r = JSON.parse(child.stdout);
        bands.push(r);
        console.error(`C${String(b).padStart(2, '0')} ${r.width}×${r.height}  wall ${r.wallMs.toFixed(0)} ms  ` +
            `download-only ${r.downloadOnlyMs.toFixed(0)} ms (ttfb ${r.ttfbMs.toFixed(0)}, busy ${r.busyMs.toFixed(0)})  ` +
            `cpu ${(r.cpuUserMs + r.cpuSystemMs).toFixed(0)} ms  peak +${r.peakRssMb.toFixed(1)} MB  ${r.fetchedMb.toFixed(1)} MB in ${r.requests} req`);
    }
    const cpus = os.cpus();
    const stats = {
        satellite: SAT, sector: SECTOR, scan, time: bands[0].time, generated: new Date().toISOString(),
        host: { node: process.version, platform: `${os.type()} ${os.release()}`, cpu: cpus[0]?.model, cores: cpus.length, memGb: os.totalmem() / 2 ** 30 },
        bands,
    };
    writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(stats, null, 2));
    console.error(`wrote ${OUT}/C01..C16.png and stats.json`);
}

/** Both transports, `reps` runs per band each, alternating which goes first. */
async function compare(reps) {
    mkdirSync(OUT, { recursive: true });
    const { scan, keys } = await latestScan();
    console.error(`${SAT} ${SECTOR} scan ${scan}: ${reps} runs per band per mode`);
    const self = fileURLToPath(import.meta.url);
    const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
    const bands = [];
    for (let b = 1; b <= 16; b++) {
        const { key, size } = keys.get(b);
        const runs = [];
        for (let r = 0; r < reps; r++) {
            for (const mode of r % 2 ? ['stream', 'ranged'] : ['ranged', 'stream']) {
                const child = spawnSync(process.execPath, [...process.execArgv, self, '--worker', String(b), '--bench', mode, '--url', `${BUCKET}/${key}`, '--size', String(size)],
                    { encoding: 'utf8', maxBuffer: 1 << 24 });
                if (child.status !== 0) throw new Error(`band ${b} ${mode} failed:\n${child.stderr}`);
                runs.push(JSON.parse(child.stdout));
            }
        }
        const sums = new Set(runs.map((r) => r.checksum));
        if (sums.size !== 1) throw new Error(`band ${b}: transports decoded different data`);
        const med = (mode, k) => median(runs.filter((r) => r.mode === mode).map((r) => r[k]));
        const row = { band: b, sizeMb: size / 1048576, runs };
        for (const mode of ['ranged', 'stream']) row[mode] = Object.fromEntries(['wallMs', 'cpuMs', 'peakRssMb', 'busyMs', 'ttfbMs', 'requests', 'fetchedMb'].map((k) => [k, med(mode, k)]));
        bands.push(row);
        console.error(`C${String(b).padStart(2, '0')} ${row.sizeMb.toFixed(1).padStart(5)} MB  ranged ${row.ranged.wallMs.toFixed(0).padStart(5)} ms  ` +
            `stream ${row.stream.wallMs.toFixed(0).padStart(5)} ms  (${(100 * (1 - row.stream.wallMs / row.ranged.wallMs)).toFixed(0)}% faster)  ` +
            `peak ${row.ranged.peakRssMb.toFixed(0)} / ${row.stream.peakRssMb.toFixed(0)} MB  req ${row.ranged.requests} / ${row.stream.requests}`);
    }
    const tot = (mode) => bands.reduce((a, r) => a + r[mode].wallMs, 0);
    console.error(`total (sum of medians): ranged ${tot('ranged').toFixed(0)} ms, stream ${tot('stream').toFixed(0)} ms`);
    writeFileSync(path.join(OUT, 'compare.json'), JSON.stringify({ satellite: SAT, sector: SECTOR, scan, reps, generated: new Date().toISOString(), bands }, null, 2));
}

await main();
