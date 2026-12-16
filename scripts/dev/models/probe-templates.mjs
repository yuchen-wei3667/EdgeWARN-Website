/**
 * Read-only probe: which GRIB2 grid template, scan mode, product definition template and data representation
 * template each message of an object uses. It reads the `.idx`, then the first bytes of a sample of the
 * messages (all of them with `--all`), so nothing larger than a few kilobytes per message comes down. Usage:
 *   node --import ./tests/setup.mjs scripts/dev/models/probe-templates.mjs <object-url> [--all] [--sample=24]
 * e.g. https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.20261025/12/atmos/gfs.t12z.pgrb2.0p25.f006
 * Prints one line per distinct combination with a count and the first component that has it, and the
 * distinct `drt` list that a model's `tests/fixtures/models/<id>/grid.json` records.
 */
import { parseIdx } from '@edgewarn/web-utils/grib2';
import { u16, u32 } from '../../../src/utils/grib2/sections.ts';

const [url, ...flags] = process.argv.slice(2);
if (!url) {
    console.error('usage: probe-templates.mjs <object-url> [--all] [--sample=24]');
    process.exit(2);
}
const all = flags.includes('--all');
const sampleFlag = flags.find((f) => f.startsWith('--sample='));
const SAMPLE = sampleFlag ? Number(sampleFlag.slice('--sample='.length)) : 24;
// Section 4 of a message with many probability bins is long; 8 KiB reaches section 5 in every message seen.
const HEAD_BYTES = 8192;
const ATTEMPTS = 4;
const CONCURRENCY = 8;

/** GET with a few retries on 429/5xx, so a busy bucket does not read as a missing object. */
async function get(target, init) {
    for (let attempt = 1; ; attempt++) {
        const res = await fetch(target, init);
        if (res.ok) return res;
        if ((res.status === 429 || res.status >= 500) && attempt < ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
            continue;
        }
        throw new Error(`HTTP ${res.status} for ${target}`);
    }
}

/** Templates of the first field of a message, from its leading bytes. */
function templatesOf(head) {
    if (String.fromCharCode(...head.subarray(0, 4)) !== 'GRIB' || head[7] !== 2) throw new Error('not a GRIB2 message');
    const out = { grid: null, scan: null, pdt: null, drt: null };
    for (let p = 16; p + 5 <= head.length;) {
        const len = u32(head, p);
        const s = head.subarray(p, p + len);
        if (s[4] === 3) {
            out.grid = u16(s, 12);
            // Scanning mode: octet 65 of 3.30 (Lambert), octet 72 of 3.0 (regular lat/lon).
            out.scan = out.grid === 30 ? s[64] : out.grid === 0 ? s[71] : null;
        } else if (s[4] === 4 && s.length >= 9) out.pdt = u16(s, 7);
        else if (s[4] === 5 && s.length >= 11) { out.drt = u16(s, 9); return out; }
        if (len < 5) break;
        p += len;
    }
    return out;
}

const idxRes = await get(`${url}.idx`);
const entries = parseIdx(await idxRes.text());
const step = Math.max(1, Math.floor(entries.length / SAMPLE));
const chosen = all ? entries : entries.filter((_, k) => k % step === 0);
const found = new Map();
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < chosen.length) {
        const entry = chosen[next++];
        const end = entry.end === null ? entry.start + HEAD_BYTES - 1 : Math.min(entry.end, entry.start + HEAD_BYTES - 1);
        const res = await get(url, { headers: { Range: `bytes=${entry.start}-${end}` } });
        const t = templatesOf(new Uint8Array(await res.arrayBuffer()));
        const key = `grid 3.${t.grid} scan ${t.scan === null ? '?' : `0x${t.scan.toString(16).padStart(2, '0')}`}  PDT 4.${t.pdt}  DRT 5.${t.drt}`;
        const hit = found.get(key);
        if (hit) hit.count++; else found.set(key, { count: 1, example: `${entry.variable}:${entry.level}:${entry.forecast}` });
    }
}));

console.log(`${url}: ${entries.length} messages in the inventory, ${chosen.length} read`);
for (const [key, { count, example }] of [...found].sort()) console.log(`${String(count).padStart(5)}  ${key}   e.g. ${example}`);
const drts = [...new Set([...found.keys()].flatMap((k) => { const m = /DRT 5\.(\d+)/.exec(k); return m ? [Number(m[1])] : []; }))].sort((a, b) => a - b);
if ([...found.keys()].some((k) => k.includes('DRT 5.null'))) console.error('warning: a message had no section 5 within the bytes read; its packing is unknown');
console.log(`drt: ${JSON.stringify(drts)}`);
