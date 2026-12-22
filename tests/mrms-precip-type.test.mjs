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

/** Serves `files`, but a URL in `gates` opens only once its gate is let through. Records every URL asked for. */
function gated(files, gates) {
    const asked = [], open = serve(files);
    return { asked, open: async (url, options) => { asked.push(url); await gates[url]?.promise; return open(url, options); } };
}
const gate = () => { let pass; const promise = new Promise((r) => { pass = r; }); return { promise, pass }; };
const settle = () => new Promise((r) => setTimeout(r, 30));
const FUSED = {
    type: 'decode', jobId: 1, url: 'refl', product: 'PrecipTypeReflectivity', timestamp: 't',
    tiles: [{ level: 0, tx: 0, ty: 0 }], pool: 'max', sentinels: [-999, -99, -3], precipFlagUrls: ['flag'],
};

test('both files download at once, and the tiles are the same whichever is last', async () => {
    const tiles = [];
    for (const slow of ['flag', 'refl']) {
        const gates = { [slow]: gate() };
        const { asked, open } = gated({ refl: REFL, flag: FLAG }, gates);
        const posted = [];
        const running = new MrmsJobRunner({ post: (m) => posted.push(m), open, now: () => 0 }).handle(FUSED);
        await settle();
        assert.deepEqual([...asked].sort(), ['flag', 'refl'], 'neither waits for the other');
        assert.equal(posted.length, 0, 'nothing is drawn without both');
        gates[slow].pass();
        await running;
        assert.deepEqual(posted.map((m) => m.type), ['tile', 'done']);
        tiles.push(new Uint16Array(posted[0].data));
    }
    assert.deepEqual(tiles[0], tiles[1]);
});

test('when one file fails, the job reports that once and stops reading the other', async () => {
    const gates = { flag: gate() };
    let flagSignal;
    const { open } = gated({ flag: FLAG }, gates);
    const posted = [];
    const runner = new MrmsJobRunner({ post: (m) => posted.push(m), open: (url, o) => { if (url === 'flag') flagSignal = o.signal; return open(url, o); }, now: () => 0 });
    await runner.handle(FUSED);
    assert.equal(flagSignal.aborted, true);
    gates.flag.pass();
    await settle();
    assert.deepEqual(posted.map((m) => m.type), ['error']);
    assert.equal(runner.activeJobs, 0);
});

test('a tile with nothing to draw is sent as one no-coverage texel, fused or not', async () => {
    // Packed over a reference of -999: -20 dBZ under the first pixel, no coverage elsewhere.
    const calm = buildPngGrib({ values: grid({ 0: 9790 }), ni: NI, nj: NJ, D: 1, R: -9990 });
    const sent = async (refl, over = {}) => {
        const posted = [];
        await new MrmsJobRunner({ post: (m) => posted.push(m), open: serve({ refl, flag: FLAG }), now: () => 0 }).handle({ ...FUSED, ...over });
        return posted.find((m) => m.type === 'tile');
    };
    const blank = await sent(calm);
    assert.deepEqual([blank.width, blank.height, blank.codeBits, [...new Uint8Array(blank.data)]], [1, 1, 8, [0]]);
    assert.equal((await sent(REFL)).width, W, 'one echo is enough to keep the tile whole');
    const outside = await sent(REFL, { precipFlagUrls: undefined, tiles: [{ level: 0, tx: 5, ty: 5 }] });
    assert.equal(outside.width, 1, 'outside the grid');
});
