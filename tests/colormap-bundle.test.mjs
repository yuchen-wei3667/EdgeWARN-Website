import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createColormapTextureData, mapValueToRgba, extractColormaps } from '@edgewarn/web-utils/colormap';
import { resolveProductColormap } from '../src/components/Map/utils/colormapResolution.ts';
import { MRMS_PRODUCTS } from '@edgewarn/web-utils/mrms';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = JSON.parse(readFileSync(path.join(ROOT, 'public', 'colormaps.json'), 'utf8'));
const colormaps = extractColormaps(bundle);
const byType = new Map(colormaps.map((colormap) => [colormap.type, colormap]));

test('bundled colormaps parse into a usable catalog', () => {
    assert.ok(colormaps.length > 0);
    for (const type of ['reflectivity', 'EchoTops', 'PrecipitationRate', 'QPE', 'VILDensity', 'MESH', 'LightningDensity', 'AzShear', 'GOES_RGB_Raw', 'GOES_IR', 'VIL/VII']) {
        assert.ok(byType.has(type), `missing bundled colormap type: ${type}`);
    }
    for (const colormap of colormaps) {
        assert.ok(colormap.thresholds.length > 0, `${colormap.type} has no thresholds`);
    }
});

test('bundled colormaps color the current MRMS product IDs', () => {
    const cases = [
        ['MRMS_MergedReflectivityQC', 'reflectivity'],
        ['MRMS_ReflectivityAtLowestAltitude', 'reflectivity'],
        ['MRMS_EchoTop18', 'EchoTops'],
        ['MRMS_EchoTop30', 'EchoTops'],
        ['MRMS_PrecipRate', 'PrecipitationRate'],
        ['MRMS_QPE', 'QPE'],
        ['MRMS_VILDensity', 'VILDensity'],
        ['MRMS_VIL', 'VIL/VII'],
        ['MRMS_VII', 'VIL/VII'],
        ['MRMS_MESH', 'MESH'],
        ['MRMS_NLDN_CG_001min_AvgDensity', 'LightningDensity'],
        ['MRMS_MergedAzShear_0-2kmAGL', 'AzShearDiverging'],
        ['MRMS_MergedAzShear_3-6kmAGL', 'AzShearDiverging'],
        ['RotationTrack60min_00.50', 'AzShear'],
    ];
    for (const [product, type] of cases) {
        const resolved = resolveProductColormap(product, colormaps);
        assert.ok(resolved, `no colormap resolved for ${product}`);
        assert.equal(resolved.type, type, `wrong colormap for ${product}`);
    }
});

test('every MRMS catalog product resolves to exactly the colormap its catalog row names', () => {
    // Substring matching once gave 44 products the wrong scale: Zdr took reflectivity, 24-72 h QPE took the 1 h QPE.
    const wrong = MRMS_PRODUCTS
        .map((product) => [product.id, product.colormap, resolveProductColormap(product.id, colormaps)])
        .filter(([, key, got]) => got?.type !== key && got?.name !== key)
        .map(([id, key, got]) => `${id}: wants ${key}, got ${got?.type ?? 'none'}`);
    assert.deepEqual(wrong, []);
});

test('azimuthal shear shows anticyclonic (negative) values, clear only near zero', async () => {
    const { getMrmsProduct } = await import('@edgewarn/web-utils/mrms');
    for (const id of ['MergedAzShear_0-2kmAGL_00.50', 'MergedAzShear_3-6kmAGL_00.50']) {
        const product = getMrmsProduct(id);
        assert.equal(product.hideBelow, undefined, `${id} hides negatives`);
        const colormap = resolveProductColormap(id, colormaps);
        assert.equal(colormap.range[0], -colormap.range[1], 'the scale is symmetric about zero');
        const alpha = (value) => mapValueToRgba(value, colormap, colormap.range)[3];
        assert.equal(alpha(0.5), 0);
        assert.equal(alpha(-0.5), 0);
        assert.ok(alpha(-8) > 0, 'strong anticyclonic shear is drawn');
        assert.ok(alpha(8) > 0);
        assert.notDeepEqual(mapValueToRgba(-8, colormap, colormap.range), mapValueToRgba(8, colormap, colormap.range));
    }
});

test('a transparent stop keeps its alpha', () => {
    for (const type of ['AzShear', 'EchoTops']) {
        const colormap = byType.get(type);
        assert.equal(colormap.thresholds[0].alpha, 0, `${type} draws its zero band opaque`);
    }
});

test('bundled colormaps color the current GOES product IDs', () => {
    const cases = [
        ['GOES_ABI_C01_Reflectance', 'GOES_RGB_Raw'],
        ['GOES_ABI_C06_Reflectance', 'GOES_RGB_Raw'],
        ['GOES_ABI_C07_BrightnessTemp', 'GOES_ABI_C07'],
        ['GOES_ABI_C13_BrightnessTemp', 'GOES_IR'],
        ['GOES_ABI_C14_BrightnessTemp', 'GOES_IR'],
        ['GOES_ABI_C15_BrightnessTemp', 'GOES_IR'],
        ['GOES_ABI_C12_BrightnessTemp', 'GOES_ABI_C12'],
        ['GOES_ABI_C16_BrightnessTemp', 'GOES_ABI_C16'],
    ];
    for (const [product, type] of cases) {
        const resolved = resolveProductColormap(product, colormaps);
        assert.ok(resolved, `no colormap resolved for ${product}`);
        assert.equal(resolved.type, type, `wrong colormap for ${product}`);
    }
});


test('cloud cover uses white with opacity linear from zero to full coverage', () => {
    const colormap = byType.get('HRRR_CloudCover');
    assert.ok(colormap);
    for (const value of [0, 1, 10, 25, 50, 75, 99, 100]) {
        assert.deepEqual(mapValueToRgba(value, colormap, colormap.range), [255, 255, 255, Math.round(value * 255 / 100)]);
    }
    const texture = createColormapTextureData(colormap, colormap.range, 101);
    for (let value = 0; value <= 100; value++) {
        assert.deepEqual([...texture.slice(value * 4, value * 4 + 4)], [255, 255, 255, Math.round(value * 255 / 100)]);
    }
    const cutoff = { ...colormap, interpolateAlpha: undefined };
    assert.deepEqual(mapValueToRgba(50, cutoff, cutoff.range), [255, 255, 255, 255], 'existing transparent cutoff behavior stays the default');
});
