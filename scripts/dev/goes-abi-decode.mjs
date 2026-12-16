#!/usr/bin/env node
/**
 * Example driver for the custom GOES ABI decoder (src/utils/goes). Run by hand.
 *
 *   node --import ./tests/setup.mjs scripts/dev/goes-abi-decode.mjs <file.nc | https://...nc> [--var Rad|CMI|DQF]
 *        [--stride 4] [--rows 0:3000] [--cols 0:5000] [--inflate js|native] [--batch-mb 8] [--fetch 3] [--out codes.u16] [--repeat 3]
 *
 * A local path is read with positioned reads (never loaded whole); a URL is read with HTTP Range
 * requests. Prints timing, bytes fetched, peak RSS growth and a few physical values. `--out` writes the raw
 * codes (little-endian) for comparison against another reader.
 */
import { open, writeFile } from 'node:fs/promises';
import { AbiFile } from '@edgewarn/web-utils/goes';
import { ReadAheadSource } from '@edgewarn/web-utils/goes/feed';

const argv = process.argv.slice(2);
const target = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const args = new Map(argv.flatMap((a, i, all) => (a.startsWith('--') ? [[a.slice(2), all[i + 1]]] : [])));
if (!target) {
    console.error('usage: goes-abi-decode.mjs <file.nc | url> [--var NAME] [--stride N] [--rows a:b] [--cols a:b] [--out FILE] [--repeat N]');
    process.exit(2);
}
const span = (v) => (v ? v.split(':').map(Number) : undefined);

/** Positioned reads on a local file; metadata comes from a cached head block like ReadAheadSource. */
class FileSource {
    bytesFetched = 0;
    requests = 0;
    constructor(fh, headBytes = 256 * 1024) { this.fh = fh; this.headBytes = headBytes; this.head = null; }
    /** Data ranges stream through one reused 1 MiB buffer, like a network body would. */
    async *stream(offset, length) {
        this.requests++;
        const piece = new Uint8Array(1 << 20);
        for (let done = 0; done < length;) {
            const { bytesRead } = await this.fh.read(piece, 0, Math.min(piece.length, length - done), offset + done);
            if (!bytesRead) throw new Error('Unexpected end of file');
            this.bytesFetched += bytesRead;
            done += bytesRead;
            yield piece.subarray(0, bytesRead);
        }
    }
    async readRaw(offset, length) {
        const buf = new Uint8Array(length);
        const { bytesRead } = await this.fh.read(buf, 0, length, offset);
        this.requests++;
        this.bytesFetched += bytesRead;
        return buf.subarray(0, bytesRead);
    }
    async read(offset, length) {
        this.head ??= this.readRaw(0, this.headBytes);
        const head = await this.head;
        if (offset + length <= head.length) return head.subarray(offset, offset + length);
        return this.readRaw(offset, length);
    }
}

const fh = /^https?:/.test(target) ? null : await open(target, 'r');
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
const maxRss = () => process.resourceUsage().maxRSS * 1024;
const rssBefore = maxRss();

const repeat = Number(args.get('repeat') ?? 1);
let grid, output;
for (let i = 0; i < repeat; i++) {
    const src = fh ? new FileSource(fh) : new ReadAheadSource(target);
    const t0 = performance.now();
    const file = await AbiFile.open(src);
    const t1 = performance.now();
    grid = await file.read({
        variable: args.get('var'), inflate: args.get('inflate'),
        maxBatchBytes: args.has('batch-mb') ? Number(args.get('batch-mb')) * 1048576 : undefined,
        fetchConcurrency: args.has('fetch') ? Number(args.get('fetch')) : undefined, stride: Number(args.get('stride') ?? 1), rows: span(args.get('rows')), cols: span(args.get('cols')), output,
    });
    output = grid.data; // reuse the buffer on the next pass
    const t2 = performance.now();
    console.log(`pass ${i + 1}: metadata ${(t1 - t0).toFixed(1)} ms, decode ${(t2 - t1).toFixed(1)} ms, ` +
        `${grid.stats.chunksDecoded} chunks (${grid.stats.chunksSkipped} skipped), ${src.requests} reads, ${mb(src.bytesFetched)} fetched`);
}

const g = grid;
console.log(`${g.variable} ${g.width}×${g.height} (stride ${g.stride}, rows ${g.rows.join(':')}, cols ${g.cols.join(':')}) at ${g.time}`);
console.log(`value = code × ${g.scale} + ${g.offset} ${g.units}; fill code ${g.fill}`);
console.log(`x ${g.x.start.toFixed(6)} + i·${g.x.step.toExponential(3)} rad, y ${g.y.start.toFixed(6)} + j·${g.y.step.toExponential(3)} rad`);
console.log(`projection`, g.projection);
const mid = Math.floor(g.height / 2) * g.width + Math.floor(g.width / 2);
const code = g.data[mid];
console.log(`centre pixel code ${code} → ${code === g.fill ? 'fill' : (code * g.scale + g.offset).toFixed(3)} ${g.units}`);
console.log(`output buffer ${mb(g.data.byteLength)}; peak RSS +${mb(maxRss() - rssBefore)} over the post-import baseline`);

if (args.get('out')) await writeFile(args.get('out'), new Uint8Array(g.data.buffer, g.data.byteOffset, g.data.byteLength));
await fh?.close();
