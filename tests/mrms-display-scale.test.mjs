import test from 'node:test';
import assert from 'node:assert/strict';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { tileUniforms, valueOfCode } from '../src/components/Map/layers/mrms/mrmsVisibility.ts';

const grid = { R: 0, E: 0, D: 2 };

test('the height-above-isotherm products are shown in metres', () => {
    for (const id of ['H50_Above_0C_00.50', 'H50_Above_-20C_00.50', 'H60_Above_0C_00.50', 'H60_Above_-20C_00.50']) {
        const product = getMrmsProduct(id);
        assert.equal(product.units, 'm');
        assert.equal(product.colormap, 'MRMS_Height');
        assert.equal(product.displayScale, 1000);
    }
});

test('a file value in km reads out in metres, and the shader scale matches', () => {
    // packed 553 with D = 2 is 5.53 km in the file
    const product = getMrmsProduct('H50_Above_0C_00.50');
    assert.ok(Math.abs(valueOfCode(2, grid, 553, product.displayScale) - 5530) < 1e-6);
    const u = tileUniforms(product, grid, 553);
    assert.ok(Math.abs(u.offset + u.scale * 553 - 5530) < 1e-6);
});

test('products without a display scale are unchanged', () => {
    assert.equal(getMrmsProduct('MESH_00.50').displayScale, undefined);
    assert.ok(Math.abs(valueOfCode(2, grid, 553) - 5.53) < 1e-9);
});

test('precipitation type codes have names for the tooltip', () => {
    const names = getMrmsProduct('PrecipFlag_00.00').categories;
    assert.equal(names[3], 'Snow');
    assert.equal(names[6], 'Hail');
    assert.equal(names[96], 'Tropical/convective rain mix');
    assert.equal(getMrmsProduct('MESH_00.50').categories, undefined);
});
