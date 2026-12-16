import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GOES_BANDS, getGoesBand, getGoesSector } from '@edgewarn/web-utils/goes';
import { extractColormaps } from '@edgewarn/web-utils/colormap';
import { resolveProductColormap } from '../src/components/Map/utils/colormapResolution.ts';
import { GOES_VERTEX_SHADER, goesColorFunction, goesFragmentShader, goesTileUniforms } from '../src/components/Map/maplibre/goesShader.ts';
import { GoesGpuTileStore } from '../src/components/Map/layers/goes/GoesGpuTileStore.ts';
import { sourceForLevel } from '../src/components/Map/layers/goes/goesSource.ts';

const BUNDLED = extractColormaps(JSON.parse(readFileSync(new URL('../public/colormaps.json', import.meta.url), 'utf8')));

test('every band resolves to a bundled colormap in the units the file stores', () => {
    for (const band of GOES_BANDS) {
        const colormap = resolveProductColormap(band.id, BUNDLED);
        assert.ok(colormap, band.id);
        assert.equal(colormap.type, band.colormap, `${band.id} uses ${band.colormap}`);
        // CMIP stores reflectance factor (0..1.2) and kelvin, as the colormaps do, so no transform is needed.
        assert.equal(colormap.units, band.kind === 'reflectance' ? '1' : 'K', band.id);
        assert.deepEqual(band.transform, { mul: 1, add: 0 });
    }
});

test('native resolutions match the grids NOAA writes (0.5 km C02, 1 km C01/C03/C05, 2 km the rest)', () => {
    assert.deepEqual(GOES_BANDS.map((b) => b.nativeKm), [1, 0.5, 1, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
});

test('the shaders are built from the colormap and the per-tile uniforms fold packing and transform', () => {
    const ir = resolveProductColormap('GOES_ABI_C13_BrightnessTemp', BUNDLED);
    const fs = goesFragmentShader(ir);
    assert.match(fs, /^#version 300 es/);
    assert.match(fs, /usampler2D u_tex/);
    assert.match(fs, /uniform uint u_fill/);
    assert.equal((fs.match(/fetchCode\(/g) ?? []).length, 2, 'one tap (plus the helper definition): no interpolation');
    assert.match(fs, /floor\(v_tc \+ 0\.5\)/);
    assert.ok(fs.includes(goesColorFunction(ir)));
    for (const t of ir.thresholds) assert.ok(fs.includes(String(t.value)), `threshold ${t.value}`);
    assert.match(GOES_VERTEX_SHADER, /v_tc = a_tc \* u_map\.x \+ u_map\.yz/);
    assert.match(goesColorFunction(null), /goesColor/);
    const band = { ...getGoesBand('GOES_ABI_C13_BrightnessTemp'), transform: { mul: 2, add: -273.15 } };
    assert.deepEqual(goesTileUniforms(band, { scale: 0.06, offset: 89.62, fill: 65535 }), { scale: 0.12, offset: 89.62 * 2 - 273.15, fill: 65535 });
});

test('levels read the band file, or MCMIP once texels reach 2 km on CONUS', () => {
    const frame = { timestamp: 't', band: { key: 'ABI-L2-CMIPC/x/C02.nc', size: 45e6 }, mcmip: { key: 'ABI-L2-MCMIPC/x/all.nc', size: 49e6 } };
    const c02 = getGoesBand('GOES_ABI_C02_Reflectance');
    const near = sourceForLevel(c02, getGoesSector('C'), frame, 1);
    const far = sourceForLevel(c02, getGoesSector('C'), frame, 4);
    assert.deepEqual([near.variable, near.shift, near.url.endsWith('C02.nc')], ['CMI', 0, true]);
    assert.deepEqual([far.variable, far.shift, far.url.endsWith('all.nc'), far.headBytes], ['CMI_C02', 2, true, 3 * 1024 * 1024]);
    const meso = sourceForLevel(c02, getGoesSector('M2'), { ...frame, mcmip: null }, 4);
    assert.deepEqual([meso.variable, meso.shift], ['CMI', 0]);
});

test('texture bookkeeping survives context loss', () => {
    const store = new GoesGpuTileStore();
    const tile = (tx) => ({ frame: 'f', key: { level: 0, tx, ty: 0 }, data: new ArrayBuffer(2) });
    store.enqueue(tile(0));
    store.enqueue(tile(0));
    store.enqueue(tile(1));
    const uploads = store.drainUploads();
    assert.equal(uploads.length, 2, 'duplicate uploads are ignored');
    store.uploaded(uploads[0], 'a');
    store.uploaded(uploads[1], 'b');
    store.evict(tile(0));
    assert.deepEqual(store.takeDeletes(), ['a']);
    const lost = store.resetAfterContextLoss();
    assert.equal(lost.length, 1);
    assert.equal(store.size, 0);
    assert.deepEqual(store.takeDeletes(), [], 'dead textures are never deleted');
});

test('the frame nearest the cursor wins, however far away', async () => {
    const { pickGoesFrame } = await import('../src/components/Map/layers/goes/goesSource.ts');
    const frames = ['20261011-120118', '20261011-120618', '20261011-121118'];
    assert.equal(pickGoesFrame('20261011-120500', frames), '20261011-120618');
    assert.equal(pickGoesFrame('20261011-150000', frames), '20261011-121118', 'hours later: still the nearest');
    assert.equal(pickGoesFrame('20261011-080000', frames), '20261011-120118', 'hours earlier: the oldest');
    assert.equal(pickGoesFrame('garbage', frames), '20261011-121118');
});
