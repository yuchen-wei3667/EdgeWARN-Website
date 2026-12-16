#!/usr/bin/env node
/**
 * Bakes the landing page's 3D radar volume: the 33 MRMS MergedReflectivityQC levels of one scan, cropped to the
 * depth scene's 3D box, so the landing's "Go deeper" step draws the storm with the dashboard's own volume renderer.
 *
 *   node scripts/landing/bake-volume.mjs [pack=storm-2023-03-25] [anchor=20230325-010000]
 *
 * Reads public/landing/<pack>.json for the box (`vbox`: west, east, south, north) and writes
 * public/landing/volume-<date>.json (levels, stamps, grid rect) and .txt (base64 of zlib bytes; the host serves no .bin).
 * Cells are one byte each, level after level, rows north to south: 0 = no data, else (dBZ + 32.5) * 2, the same code
 * the depth scene's composite frames use, with dBZ rounded to whole numbers first (half-dBZ steps cannot be seen on the
 * colour ramp and cost about a fifth of the file).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { decodeGrib2, packedOf, physicalOf } from '@edgewarn/web-utils/grib2';
import { CONUS_VOLUME_GRID, getMrmsProduct, gridCol, gridRow, mrmsUrl, parseListing, timestampFromKey, volumeLevels } from '@edgewarn/web-utils/mrms';

const [pack = 'storm-2023-03-25', anchor = '20230325-010000'] = process.argv.slice(2);
const dir = new URL('../../public/landing/', import.meta.url);
const meta = JSON.parse(await readFile(new URL(`${pack}.json`, dir), 'utf8'));
const [west, east, south, north] = meta.vbox;
// one cell of halo on every side, so the crop to the box never runs short
const rect = { c0: Math.floor(gridCol(west)) - 1, c1: Math.ceil(gridCol(east)) + 1, r0: Math.floor(gridRow(north)) - 1, r1: Math.ceil(gridRow(south)) + 1 };
const nx = rect.c1 - rect.c0 + 1, ny = rect.r1 - rect.r0 + 1;
const seconds = s => (+s.slice(9, 11)) * 3600 + (+s.slice(11, 13)) * 60 + (+s.slice(13, 15));

/** The level's file stamp nearest the anchor, from the bucket listing of the anchor's hour and the hour before. */
async function nearestStamp(productId) {
    const day = anchor.slice(0, 8), hour = +anchor.slice(9, 11);
    const stamps = [];
    for (const h of [hour - 1, hour]) {
        if (h < 0) continue;
        const prefix = `CONUS/${productId}/${day}/MRMS_${productId}_${day}-${String(h).padStart(2, '0')}`;
        const res = await fetch(`https://noaa-mrms-pds.s3.amazonaws.com/?list-type=2&prefix=${encodeURIComponent(prefix)}`);
        if (!res.ok) throw new Error(`listing ${productId}: HTTP ${res.status}`);
        for (const key of parseListing(await res.text()).keys) { const t = timestampFromKey(key, productId); if (t) stamps.push(t) }
    }
    if (!stamps.length) throw new Error(`no ${productId} files near ${anchor}`);
    return stamps.sort((a, b) => Math.abs(seconds(a) - seconds(anchor)) - Math.abs(seconds(b) - seconds(anchor)))[0];
}

/** One level's cells under the rect, as byte codes. */
async function level(productId, stamp, out, offset) {
    const sentinels = getMrmsProduct(productId)?.sentinels ?? [];
    const res = await fetch(mrmsUrl(productId, stamp));
    if (!res.ok || !res.body) throw new Error(`${productId} ${stamp}: HTTP ${res.status}`);
    let grid = null, missing = [];
    const sink = {
        begin(g) {
            if (g.scanMode !== 0 || g.ni !== CONUS_VOLUME_GRID.ni || g.nj !== CONUS_VOLUME_GRID.nj) throw new Error(`${productId}: not the CONUS volume grid`);
            grid = g; missing = sentinels.map(v => packedOf(v, g)).filter(v => v !== null);
        },
        row(y, src) {
            if (y < rect.r0) return undefined;
            const r = y - rect.r0;
            if (r >= ny) return 'stop';
            for (let c = 0; c < nx; c++) {
                const packed = src[rect.c0 + c], z = missing.includes(packed) ? NaN : physicalOf(packed, grid);
                out[offset + r * nx + c] = Number.isNaN(z) || z < -32 ? 0 : Math.min(255, Math.max(1, (Math.round(z) + 32.5) * 2));
            }
            return r === ny - 1 ? 'stop' : undefined;
        },
    };
    await decodeGrib2(res.body.pipeThrough(new DecompressionStream('gzip')), { mode: 'mrms', sink });
}

const levels = volumeLevels('reflectivity');
const cells = new Uint8Array(nx * ny * levels.length);
const stamps = [];
for (let k = 0; k < levels.length; k++) {
    const stamp = await nearestStamp(levels[k].productId);
    await level(levels[k].productId, stamp, cells, k * nx * ny);
    stamps.push(stamp);
    console.log(`${levels[k].productId} ${stamp}`);
}
const date = anchor.slice(0, 4) + '-' + anchor.slice(4, 6) + '-' + anchor.slice(6, 8);
const out = { source: 'NOAA MRMS MergedReflectivityQC, noaa-mrms-pds', anchor, rect, nx, ny, levelsKm: levels.map(l => l.levelKm), stamps };
await writeFile(new URL(`volume-${date}.json`, dir), JSON.stringify(out) + '\n');
const b64 = deflateSync(cells, { level: 9 }).toString('base64');
await writeFile(new URL(`volume-${date}.txt`, dir), b64);
console.log(`volume-${date}: ${nx}x${ny}x${levels.length}, ${b64.length} base64 bytes`);
