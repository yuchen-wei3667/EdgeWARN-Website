#!/usr/bin/env node
/**
 * Re-bakes a storm pack's radar frames from MRMS instead of the IEM n0q composite. IEM grids each radar's polar bins
 * onto 0.005 deg cells, so far from the radar one 1 deg bin fills a block of cells and the map shows flat rectangles with
 * stair-step edges. MRMS merges the radars onto its own 0.01 deg grid, which has no such blocks.
 *
 *   node scripts/landing/bake-radar.mjs [pack=storm-2023-03-25] [product=MergedReflectivityAtLowestAltitude_00.50]
 *
 * Reads public/landing/<pack>.json (`box`, `start`, `step`, `frames`, `radar`) and .txt, takes for each frame the MRMS
 * file nearest its time, crops the box at the MRMS grid's own 0.01 deg cells (no resampling), and writes the pack back
 * with `radar` set to the new frame size. Cells keep the n0q byte code (0 = no echo, else (dBZ + 32.5) * 2), so the
 * scenes draw them unchanged, but dBZ is rounded to whole numbers first: the half-dBZ steps cannot be seen on the colour
 * ramp and cost about a fifth of the pack. Everything after the radar frames in the .txt (rotation frames, GLM flashes)
 * is kept.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { deflateSync, inflateSync } from 'node:zlib';
import { decodeGrib2, packedOf, physicalOf } from '@edgewarn/web-utils/grib2';
import { CONUS_VOLUME_GRID, getMrmsProduct, gridCol, gridRow, mrmsUrl, parseListing, timestampFromKey } from '@edgewarn/web-utils/mrms';

const [pack = 'storm-2023-03-25', productId = 'MergedReflectivityAtLowestAltitude_00.50'] = process.argv.slice(2);
const dir = new URL('../../public/landing/', import.meta.url);
const meta = JSON.parse(await readFile(new URL(`${pack}.json`, dir), 'utf8'));
const old = inflateSync(Buffer.from(await readFile(new URL(`${pack}.txt`, dir), 'utf8'), 'base64'));
const [west, south, east, north] = meta.box;
const { di, dj } = CONUS_VOLUME_GRID;
// the box edges fall on MRMS cell edges, so the first cell centre is half a cell inside the box
const c0 = Math.round(gridCol(west + di / 2)), r0 = Math.round(gridRow(north - dj / 2));
const nx = Math.round((east - west) / di), ny = Math.round((north - south) / dj);

const stampSeconds = s => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13), +s.slice(13, 15)) / 1000;
const ymd = seconds => new Date(seconds * 1000).toISOString().slice(0, 10).replaceAll('-', '');

/** Every file stamp of the product on the days the frames cover. */
async function listStamps(days) {
    const stamps = [];
    for (const day of days) {
        let token = '';
        do {
            const prefix = `CONUS/${productId}/${day}/`;
            const res = await fetch(`https://noaa-mrms-pds.s3.amazonaws.com/?list-type=2&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`);
            if (!res.ok) throw new Error(`listing ${productId} ${day}: HTTP ${res.status}`);
            const listing = parseListing(await res.text());
            for (const key of listing.keys) { const t = timestampFromKey(key, productId); if (t) stamps.push(t) }
            token = listing.nextToken ?? '';
        } while (token);
    }
    if (!stamps.length) throw new Error(`no ${productId} files on ${days.join(', ')}`);
    return stamps;
}

/** One frame's cells under the box, as byte codes, into out at offset. */
async function frame(stamp, out, offset) {
    const sentinels = getMrmsProduct(productId)?.sentinels ?? [];
    const res = await fetch(mrmsUrl(productId, stamp));
    if (!res.ok || !res.body) throw new Error(`${productId} ${stamp}: HTTP ${res.status}`);
    let grid = null, missing = [];
    const sink = {
        begin(g) {
            if (g.scanMode !== 0 || g.ni !== CONUS_VOLUME_GRID.ni || g.nj !== CONUS_VOLUME_GRID.nj) throw new Error(`${productId}: not the CONUS 0.01 deg grid`);
            grid = g; missing = sentinels.map(v => packedOf(v, g)).filter(v => v !== null);
        },
        row(y, src) {
            if (y < r0) return undefined;
            const r = y - r0;
            if (r >= ny) return 'stop';
            for (let c = 0; c < nx; c++) {
                const packed = src[c0 + c], z = missing.includes(packed) ? NaN : physicalOf(packed, grid);
                out[offset + r * nx + c] = Number.isNaN(z) || z < -32 ? 0 : Math.min(255, Math.max(1, (Math.round(z) + 32.5) * 2));
            }
            return r === ny - 1 ? 'stop' : undefined;
        },
    };
    await decodeGrib2(res.body.pipeThrough(new DecompressionStream('gzip')), { mode: 'mrms', sink });
}

const start = Date.parse(meta.start) / 1000;
const times = Array.from({ length: meta.frames }, (_, f) => start + f * meta.step);
const stamps = await listStamps([...new Set([ymd(times[0] - 600), ymd(times.at(-1) + 600)])]);
const radar = new Uint8Array(nx * ny * meta.frames);
const used = [];
for (let f = 0; f < meta.frames; f++) {
    const stamp = stamps.reduce((best, s) => (Math.abs(stampSeconds(s) - times[f]) < Math.abs(stampSeconds(best) - times[f]) ? s : best));
    if (Math.abs(stampSeconds(stamp) - times[f]) > meta.step / 2) throw new Error(`no ${productId} file within ${meta.step / 2} s of frame ${f}`);
    await frame(stamp, radar, f * nx * ny);
    used.push(stamp);
    console.log(`frame ${f}: ${stamp}`);
}

const [oldW, oldH] = meta.radar;
const rest = old.subarray(meta.frames * oldW * oldH);
const bytes = Buffer.concat([radar, rest]);
meta.radar = [nx, ny];
meta.radarSource = `NOAA MRMS ${productId}, noaa-mrms-pds`;
meta.radarStamps = used;
await writeFile(new URL(`${pack}.json`, dir), JSON.stringify(meta));
const b64 = deflateSync(bytes, { level: 9 }).toString('base64');
const before = (await readFile(new URL(`${pack}.txt`, dir))).length;
await writeFile(new URL(`${pack}.txt`, dir), b64);
console.log(`${pack}: radar ${nx}x${ny}x${meta.frames}, ${b64.length} base64 bytes (was ${before})`);
