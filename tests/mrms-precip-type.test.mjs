import test from 'node:test';
import assert from 'node:assert/strict';
import { MrmsJobRunner } from '../src/utils/mrms/jobRunner.ts';
import { MrmsHttpError } from '@edgewarn/web-utils/mrms';
import { PRECIP_TYPE_SPAN, describePrecipTypeValue, mrmsSourceDir, precipFlagStamps } from '../src/utils/mrms/precipType.ts';
import { buildPngGrib, chunkedStream } from './fixtures/mrms/grib2-builder.mjs';

const NI = 8, NJ = 4;
const W = 514; // tile texture width with its halo
const grid = (set) => { const v = new Array(NI * NJ).fill(0); for (const [k, x] of Object.entries(set)) v[k] = x; return v; };
// Reflectivity in tenths of dBZ: 30, 2 and 90 (above the top); 0 elsewhere.
const REFL = buildPngGrib({ values: grid({ 0: 300, 1: 20, 2: 900 }), ni: NI, nj: NJ, D: 1 });
// PrecipFlag codes: snow under the first pixel, rain under the third.
const FLAG = buildPngGrib({ values: grid({ 0: 3, 2: 1 }), ni: NI, nj: NJ, depth: 8 });

const serve = (files) => async (url, { signal }) => {
    if (!files[url]) throw new MrmsHttpError(404, url);
    const { stream } = chunkedStream(files[url], 4096);
    signal.addEventListener('abort', () => stream.cancel().catch(() => {}));
    return { body: stream, fromCache: false };
};

function run(files, precipFlagUrls) {
    const posted = [];
    const runner = new MrmsJobRunner({ post: (m) => posted.push(m), open: serve(files), now: () => 0 });
    const request = {
        type: 'decode', jobId: 1, url: 'refl', product: 'PrecipTypeReflectivity', timestamp: 't',
        tiles: [{ level: 0, tx: 0, ty: 0 }], pool: 'max', sentinels: [-999, -99, -3], precipFlagUrls,
    };
    return Promise.resolve(runner.handle(request)).then(() => posted);
}

const codeAt = (tile, i, j) => new Uint16Array(tile.data)[(j + 1) * W + (i + 1)];

test('fuses reflectivity with the flag, falling back to the older flag file when the newest is missing', async () => {
    const posted = await run({ refl: REFL, 'flag-old': FLAG }, ['flag-new', 'flag-old']);
    const tile = posted.find((m) => m.type === 'tile');
    assert.ok(tile, `no tile: ${JSON.stringify(posted.filter((m) => m.type === 'error'))}`);
    assert.equal(tile.codeBits, 16);
    assert.equal(tile.base, 0);
    assert.deepEqual([tile.grid.R, tile.grid.E, tile.grid.D], [0, 0, 1]);
    const value = (code) => (code - 2) / 10;
    assert.equal(value(codeAt(tile, 0, 0)), PRECIP_TYPE_SPAN + 30, '30 dBZ snow');
    assert.equal(value(codeAt(tile, 1, 0)), 2, '2 dBZ rain');
    assert.equal(value(codeAt(tile, 2, 0)), PRECIP_TYPE_SPAN - 0.1, 'echo above the top stays rain');
    assert.equal(codeAt(tile, 3, 0), 0, '0 dBZ is not drawn');
    assert.ok(posted.some((m) => m.type === 'done'));
});

test('a job errors when no flag file exists', async () => {
    const posted = await run({ refl: REFL }, ['flag-new', 'flag-old']);
    assert.ok(!posted.some((m) => m.type === 'tile'));
    assert.equal(posted.find((m) => m.type === 'error')?.retryable, false);
});

test('flag files are the two-minute slot holding the scan, then the one before', () => {
    assert.deepEqual(precipFlagStamps('20261130-120039'), ['20261130-120000', '20261130-115800']);
    assert.deepEqual(precipFlagStamps('20261130-120237'), ['20261130-120200', '20261130-120000']);
    assert.deepEqual(precipFlagStamps('20261130-000039'), ['20261130-000000', '20261129-235800']);
});

test('fused values read back as type and dBZ; the derived product lists its reflectivity', () => {
    assert.deepEqual(describePrecipTypeValue(PRECIP_TYPE_SPAN + 5), { type: 'Snow', dbz: 5 });
    assert.deepEqual(describePrecipTypeValue(PRECIP_TYPE_SPAN - 0.1), { type: 'Rain', dbz: 84.9 });
    assert.equal(describePrecipTypeValue(-1), null);
    assert.equal(mrmsSourceDir('PrecipTypeReflectivity'), 'MergedReflectivityQCComposite_00.50');
    assert.equal(mrmsSourceDir('MESH_00.50'), 'MESH_00.50');
});
