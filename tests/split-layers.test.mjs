import test from 'node:test';
import assert from 'node:assert/strict';
import { MRMS_PRODUCTS, resolveMrmsId } from '@edgewarn/web-utils/mrms';
import { GOES_PRODUCTS, GOES_RGB_PRODUCTS } from '@edgewarn/web-utils/goes';
import { buildLayerFamilies } from '../src/components/UI/Panels/layerPicker/buildLayerFamilies.ts';
import { fieldsForModel } from '@edgewarn/web-utils/models';
import {
    applyMainChoice, colormapGradient, defaultRightChoice, formatReading,
    mainLayer, mainRasters, sameChoice, splitLayerNames,
} from '../src/components/Map/ui/split/splitLayers.ts';

const isMrmsProduct = (id) => resolveMrmsId(id) !== null;
const isGoesProduct = (id) => GOES_PRODUCTS.includes(id) || GOES_RGB_PRODUCTS.includes(id);
const products = [...MRMS_PRODUCTS.filter((p) => p.available).map((p) => p.id), ...GOES_PRODUCTS, ...GOES_RGB_PRODUCTS];
const families = buildLayerFamilies({ products, isMrmsProduct, isGoesProduct }).flatMap((s) => s.families);
const names = splitLayerNames(families, fieldsForModel('hrrr'));

test('strips name layers as the Map layers and Models windows do', () => {
    const goes = families.find((f) => f.source === 'goes');
    const product = goes.products[0];
    assert.equal(names.get(`goes:${product.id}`), product.label);
    const field = fieldsForModel('hrrr')[0];
    assert.equal(names.get(`model:${field.id}`), field.label);
    assert.ok([...names.keys()].some((key) => key.startsWith('mrms:')));
});

test('only MRMS, GOES and model fields are named; outlooks and overlays are not split layers', () => {
    assert.ok([...names.keys()].every((key) => /^(mrms|goes|model):/.test(key)));
    assert.ok(!names.has('model:HRRR_MSLP'));
});

test('the main map lists its rasters top first: model, then GOES, then visible MRMS', () => {
    const rasters = mainRasters({
        activeModelField: 'HRRR_REFC',
        activeGoesProductId: 'GOES_ABI_C13_BrightnessTemp',
        activeLayers: { MergedReflectivityQCComposite_00_50: { visible: true }, MESH_00_50: { visible: false }, GOES_ABI_C13_BrightnessTemp: { visible: true } },
        isMrmsProduct: (id) => id.startsWith('Merged') || id.startsWith('MESH'),
    });
    assert.deepEqual(rasters, [
        { kind: 'model', id: 'HRRR_REFC' },
        { kind: 'goes', id: 'GOES_ABI_C13_BrightnessTemp' },
        { kind: 'mrms', id: 'MergedReflectivityQCComposite_00_50' },
    ]);
    assert.deepEqual(mainLayer(rasters, null), rasters[0]);
    assert.deepEqual(mainLayer(rasters, 'DBZH'), { kind: 'nexrad', id: 'DBZH' });
    assert.equal(mainLayer([], null), null);
});

test('a choice becomes the main map\'s one raster: the other kinds are switched off', () => {
    const calls = [];
    const set = { mrms: (id) => calls.push(['mrms', id]), goes: (id) => calls.push(['goes', id]), model: (id) => calls.push(['model', id]) };
    applyMainChoice({ kind: 'goes', id: 'GOES_ABI_C02_Reflectance' }, set);
    assert.deepEqual(calls, [['mrms', null], ['goes', 'GOES_ABI_C02_Reflectance'], ['model', null]]);
});

test('an empty split takes the first preferred layer the main map is not drawing', () => {
    const refl = { kind: 'mrms', id: 'refl' };
    const ir = { kind: 'goes', id: 'ir' };
    assert.deepEqual(defaultRightChoice([], [refl, ir]), refl);
    assert.deepEqual(defaultRightChoice([refl], [refl, ir]), ir);
    assert.equal(defaultRightChoice([refl, ir], [refl, ir]), null);
    assert.ok(sameChoice(refl, { kind: 'mrms', id: 'refl' }));
    assert.ok(!sameChoice(refl, { kind: 'goes', id: 'refl' }));
    assert.ok(!sameChoice(refl, null));
});

test('readings drop decimals as the value grows', () => {
    assert.equal(formatReading(61.54, 'dBZ'), '61.5 dBZ');
    assert.equal(formatReading(2450.4, 'J/kg'), '2450 J/kg');
    assert.equal(formatReading(1.237, 'in'), '1.24 in');
    assert.equal(formatReading(0.0123, ''), '0.012');
    assert.equal(formatReading(40, 'dBZ'), '40 dBZ');
});

test('the strip scale spreads thresholds by value, or evenly for block colormaps', () => {
    const thresholds = [{ value: 0, rgb: [0, 0, 0] }, { value: 25, rgb: [255, 0, 0] }, { value: 100, rgb: [255, 255, 255] }];
    assert.equal(colormapGradient({ range: [0, 100], thresholds }), 'linear-gradient(90deg, rgb(0 0 0) 0.0%, rgb(255 0 0) 25.0%, rgb(255 255 255) 100.0%)');
    assert.equal(colormapGradient({ range: [0, 100], thresholds, uniformBlocks: true }), 'linear-gradient(90deg, rgb(0 0 0) 0.0%, rgb(255 0 0) 50.0%, rgb(255 255 255) 100.0%)');
    assert.equal(colormapGradient({ range: [0, 1], thresholds: [] }), 'none');
});
