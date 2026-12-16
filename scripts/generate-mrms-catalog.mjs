// Regenerates src/utils/mrms/catalog/mrmsCatalog.json from the live NOAA bucket.
//   node scripts/generate-mrms-catalog.mjs
// Needs network. Lists CONUS/, then reads one file header per product (the decoder stops at the
// first row, so only the head of each file is downloaded). Labels, groups, units and colormaps live
// in mrmsCatalog.overrides.ts, which this script never touches.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import { listDay, listProducts, mrmsUrl, utcDay } from '@edgewarn/web-utils/mrms';

const OUT = fileURLToPath(new URL('../src/utils/mrms/catalog/mrmsCatalog.json', import.meta.url));
const CONCURRENCY = 6;

async function latestTimestamp(product, now) {
    for (const date of [now, new Date(now.getTime() - 86_400_000)]) {
        const stamps = await listDay(product, utcDay(date));
        if (stamps.length) return stamps[stamps.length - 1];
    }
    return null;
}

async function describe(product, now) {
    const row = { id: product, available: false, ni: null, nj: null, di: null, sizeKB: null, nbits: null, D: null };
    const ts = await latestTimestamp(product, now);
    if (!ts) return row;
    const response = await fetch(mrmsUrl(product, ts));
    if (!response.ok) throw new Error(`${product}: HTTP ${response.status}`);
    const sizeKB = Math.round(Number(response.headers.get('content-length') ?? 0) / 1024);
    let grid = null;
    await decodeGrib2(response.body, { mode: 'mrms', sink: { begin(g) { grid = g; return 'stop'; }, row() { return 'stop'; } } });
    return { ...row, available: true, ni: grid.ni, nj: grid.nj, di: grid.di, sizeKB, nbits: grid.nbits, D: grid.D };
}

const now = new Date();
const products = await listProducts();
const rows = new Array(products.length);
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < products.length) {
        const i = next++;
        for (let attempt = 1; ; attempt++) {
            try { rows[i] = await describe(products[i], now); break; } catch (error) {
                if (attempt === 3) throw error;
            }
        }
    }
}));
writeFileSync(OUT, `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(',\n')}\n]\n`);
console.log(`wrote ${rows.length} products (${rows.filter((r) => r.available).length} available) to ${OUT}`);
