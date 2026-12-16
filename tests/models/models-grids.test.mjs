import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGrib2Grid } from '@edgewarn/web-utils/grib2';
import { describeGrid, gridMismatch, getDataset, MODEL_IDS, modelFileUrl, levelLayout, projectionFor } from '@edgewarn/web-utils/models';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { buildLatLonGrib } from '../fixtures/models/lcc-grib-builder.mjs';
import { visibleModelTiles } from '../../src/components/Map/layers/models/modelGeometry.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models');
const fixture = (name) => new Uint8Array(readFileSync(path.join(FIX, name)));

test('every HRRR-family dataset declares the grid its messages carry', () => {
    const decoded = readGrib2Grid(fixture('t12z-f00-tmp2m.grib2'));
    for (const id of ['hrrr', 'hrrr-subh', 'rrfs', 'rrfs-subh', 'refs']) {
        assert.equal(gridMismatch(getDataset(id).grid, decoded), null, id);
    }
});

test('a grid that differs is reported by key, with a tolerance for hand-typed digits', () => {
    const grid = getDataset('hrrr').grid;
    assert.equal(gridMismatch(grid, { ...grid, lat1: grid.lat1 + 1e-7, dx: grid.dx + 0.001 }), null);
    assert.deepEqual(gridMismatch(grid, { ...grid, nx: 2345, ny: 1597, scanMode: 0x50 }), ['nx', 'ny', 'scanMode']);
    assert.deepEqual(gridMismatch(grid, { ...grid, lov: 265, radiusM: 6371200 }), ['lov', 'radiusM']);
    assert.match(describeGrid(grid), /^1799x1059 at 3000 m, first point 21\.138123, 237\.280472, central meridian 262\.5/);
});

test('every dataset has three strictly coarser levels laid out on its own grid', () => {
    for (const id of MODEL_IDS) {
        const { grid, factors } = getDataset(id);
        const layouts = [0, 1, 2].map((l) => levelLayout(l, grid.nx, grid.ny, factors));
        assert.equal(layouts[0].factor, 1, id);
        assert.ok(layouts[0].nx > layouts[1].nx && layouts[1].nx > layouts[2].nx, id);
        assert.throws(() => levelLayout(3, grid.nx, grid.ny, factors), /No model level 3/);
    }
    const hrrr = getDataset('hrrr');
    assert.deepEqual([0, 1, 2].map((l) => { const x = levelLayout(l, 1799, 1059, hrrr.factors); return [x.tilesX, x.tilesY]; }), [[8, 5], [4, 3], [3, 2]]);
});

test('the tiles planned for a viewport depend on the dataset, not on a global', () => {
    const hrrr = getDataset('hrrr');
    const view = { west: -100, south: 33, east: -94, north: 38 };
    const coarse = { ...hrrr, factors: [1, 2, 6] };
    const a = visibleModelTiles(projectionFor(hrrr.grid), view, 2, hrrr.factors);
    const b = visibleModelTiles(projectionFor(hrrr.grid), view, 2, coarse.factors);
    assert.notDeepEqual(a, b, 'a different factor lays different tiles');
    assert.equal(levelLayout(2, 1799, 1059, coarse.factors).tilesX, 2);
});

/** A bucket whose one HRRR-named file really holds a message from another model's grid. */
function bucketServing(bytes, id = 'hrrr') {
    const init = Date.UTC(2026, 9, 12, 12);
    const url = modelFileUrl(getDataset(id), init, 'sfc', 0);
    const fetch = async (u, req = {}) => {
        if (u === `${url}.idx`) return new Response(`1:0:d=2026101212:TMP:2 m above ground:anl:\n`);
        if (u !== url) return new Response('missing', { status: 404 });
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.Range);
        return new Response(bytes.slice(Number(m[1]), m[2] ? Number(m[2]) + 1 : bytes.length), { status: 206 });
    };
    return { init, fetch };
}

test('a message on another grid is an error naming both grids, never a silent re-plan', async () => {
    const nbm = fixture('nbm/t12z-f012-vis.grib2');
    const bucket = bucketServing(nbm);
    const out = [];
    const runner = new ModelJobRunner({ post: (m) => out.push(m), cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null }), fetch: bucket.fetch });
    await runner.handle({ type: 'decode', jobId: 1, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: bucket.init, minutes: 0, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.deepEqual(out.map((m) => m.type), ['error']);
    assert.match(out[0].message, /HRRR grid in config is 1799x1059 at 3000 m/);
    assert.match(out[0].message, /but the file is 2345x1597 at 2539\.703 m/);
    assert.match(out[0].message, /differs in nx, ny, scanMode, lat1, lon1, lov, latin1, latin2, dx, dy, radiusM/);
    assert.equal(out[0].retryable, false);
    assert.equal(out[0].missing, false);
});

test('a message on the declared grid decodes', async () => {
    const bucket = bucketServing(fixture('t12z-f00-tmp2m.grib2'));
    const out = [];
    const runner = new ModelJobRunner({ post: (m) => out.push(m), cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 15 * 60_000, storage: null }), fetch: bucket.fetch });
    await runner.handle({ type: 'decode', jobId: 1, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: bucket.init, minutes: 0, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    assert.deepEqual(out.map((m) => m.type), ['tile', 'done']);
});

test('a rotated lat/lon message (template 3.1) reads its southern pole, and a nonzero angle of rotation is refused', () => {
    const declared = getDataset('rrfs-na').grid;
    const message = buildLatLonGrib(new Array(12).fill(280), 4, 3, { scanMode: 0x40, shape: 6, grid: { ...declared, nx: 4, ny: 3 } });
    const grid = readGrib2Grid(new Uint8Array(message));
    assert.deepEqual(grid.rotation, { southPoleLat: -35, southPoleLon: 247 });
    assert.equal(gridMismatch({ ...declared, nx: 4, ny: 3 }, grid), null);
    assert.deepEqual(gridMismatch({ ...declared, nx: 4, ny: 3 }, { ...grid, rotation: { southPoleLat: -35, southPoleLon: 250 } }), ['southPoleLon']);
    const turned = Buffer.from(message);
    const section3 = turned.indexOf(Buffer.from([0, 0, 0, 84, 3]));
    assert.ok(section3 > 0, 'the rotated section 3 is 84 bytes');
    turned.writeFloatBE(10, section3 + 80);
    assert.throws(() => readGrib2Grid(new Uint8Array(turned)), /non-zero angle of rotation/);
});
