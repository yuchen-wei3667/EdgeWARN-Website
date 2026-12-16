import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractColormaps } from '@edgewarn/web-utils/colormap';
import { DEFAULT_MRMS_PRODUCT, MRMS_GROUP_ORDER, MRMS_PRODUCTS, familyProducts, getMrmsProduct, isMrmsProductId, mrmsValueText, reconcileCatalog, resolveMrmsId } from '@edgewarn/web-utils/mrms';
import { PRECIP_TYPE_INPUTS, PRECIP_TYPE_PRODUCT, PRECIP_TYPE_SPAN, PRECIP_TYPES } from '../src/utils/mrms/precipType.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = JSON.parse(readFileSync(path.join(ROOT, 'public', 'colormaps.json'), 'utf8'));
const colormapTypes = new Set(extractColormaps(bundle).map((c) => c.type));
const live = MRMS_PRODUCTS.filter((p) => p.available);

test('the catalog covers the 243 CONUS directories, 241 of them publishing, plus the derived precipitation-type product', () => {
    assert.equal(MRMS_PRODUCTS.length, 244);
    assert.equal(live.length, 242);
    assert.deepEqual(MRMS_PRODUCTS.filter((p) => !p.available).map((p) => p.id).sort(), ['ANC_ConvectiveLikelihood_00.00', 'ANC_FinalForecast_00.00']);
    assert.equal(new Set(MRMS_PRODUCTS.map((p) => p.id)).size, 244);
});

test('every available product has a label, group, units and an existing colormap', () => {
    for (const p of live) {
        assert.ok(p.label && p.label !== p.id, `${p.id} needs a label`);
        assert.notEqual(p.group, 'other', `${p.id} is not grouped`);
        assert.ok(p.units, `${p.id} needs units`);
        assert.ok(colormapTypes.has(p.colormap), `${p.id} points to missing colormap ${p.colormap}`);
        assert.ok(['max', 'nearest', 'maxAbs'].includes(p.pool));
        assert.ok(p.sentinels.length > 0);
        assert.equal(p.domain, 'CONUS');
    }
});

test('group sizes match the selector layout', () => {
    const counts = Object.fromEntries(MRMS_GROUP_ORDER.map((g) => [g.id, live.filter((p) => p.group === g.id).length]));
    assert.deepEqual(counts, {
        reflectivity: 17, isothermal: 5, reflectivity3d: 33, dualpol3d: 66, echotops: 5, hail: 13, rotation: 14,
        vil: 6, precip: 6, qpe: 23, flash: 19, lightning: 8, environment: 5, quality: 22, other: 0,
    });
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 242);
});

test('labels are unique so the selector never shows two identical rows', () => {
    const seen = new Map();
    for (const p of live) {
        assert.ok(!seen.has(p.label), `${p.id} and ${seen.get(p.label)} share the label "${p.label}"`);
        seen.set(p.label, p.id);
    }
});

test('legacy IDs are unique and resolve to verified S3 products', () => {
    const expected = {
        MRMS_MergedReflectivityQC: 'MergedReflectivityQCComposite_00.50',
        MRMS_ReflectivityAtLowestAltitude: 'MergedReflectivityAtLowestAltitude_00.50',
        MRMS_ReflectivityAt0C: 'Reflectivity_0C_00.50',
        MRMS_ReflectivityAtM5C: 'Reflectivity_-5C_00.50',
        MRMS_ReflectivityAtM15C: 'Reflectivity_-15C_00.50',
        MRMS_EchoTop18: 'EchoTop_18_00.50',
        MRMS_EchoTop30: 'EchoTop_30_00.50',
        MRMS_PrecipRate: 'PrecipRate_00.00',
        MRMS_QPE: 'RadarOnly_QPE_01H_00.00',
        MRMS_VIL: 'VIL_00.50',
        MRMS_VII: 'VII_00.50',
        MRMS_MESH: 'MESH_00.50',
        MRMS_VILDensity: 'VIL_Density_00.50',
        MRMS_NLDN_CG_001min_AvgDensity: 'NLDN_CG_001min_AvgDensity_00.00',
        'MRMS_MergedAzShear_0-2kmAGL': 'MergedAzShear_0-2kmAGL_00.50',
        'MRMS_MergedAzShear_3-6kmAGL': 'MergedAzShear_3-6kmAGL_00.50',
    };
    const all = MRMS_PRODUCTS.flatMap((p) => p.legacyIds ?? []);
    assert.equal(new Set(all).size, all.length);
    assert.equal(all.length, 16);
    for (const [legacy, id] of Object.entries(expected)) {
        assert.equal(resolveMrmsId(legacy), id, legacy);
        assert.ok(isMrmsProductId(legacy));
        assert.equal(getMrmsProduct(id).legacyIds.includes(legacy), true);
    }
    assert.equal(resolveMrmsId('GOES_ABI_C13_BrightnessTemp'), null);
    assert.equal(isMrmsProductId('RAP_Something'), false);
    assert.equal(resolveMrmsId(DEFAULT_MRMS_PRODUCT), DEFAULT_MRMS_PRODUCT);
});

test('3D families have contiguous, ordered levels', () => {
    const levels = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    for (const family of ['MergedReflectivityQC', 'MergedZdr', 'MergedRhoHV']) {
        const products = familyProducts(family);
        assert.deepEqual(products.map((p) => p.family.levelKm), levels, family);
        assert.ok(products.every((p) => p.id === `${family}_${p.family.levelKm.toFixed(2).padStart(5, '0')}`), `${family} ids`);
        assert.equal(new Set(products.map((p) => p.group)).size, 1);
    }
});

test('sentinels: -3 stays real data for shear, Zdr and temperatures; categorical products use nearest sampling', () => {
    for (const id of ['MergedAzShear_0-2kmAGL_00.50', 'MergedZdr_01.00', 'Model_SurfaceTemp_00.50']) {
        assert.ok(!getMrmsProduct(id).sentinels.includes(-3), id);
        assert.ok(getMrmsProduct(id).sentinels.includes(-999), id);
    }
    assert.ok(getMrmsProduct('PrecipRate_00.00').sentinels.includes(-3));
    assert.ok(getMrmsProduct('FLASH_CREST_MAXSTREAMFLOW_00.00').sentinels.includes(-9999));
    for (const id of ['PrecipFlag_00.00', 'SyntheticPrecipRateID_00.00']) {
        assert.equal(getMrmsProduct(id).interpolate, false);
        assert.equal(getMrmsProduct(id).pool, 'nearest');
    }
    assert.equal(getMrmsProduct('MergedAzShear_0-2kmAGL_00.50').pool, 'maxAbs');
    assert.equal(getMrmsProduct('MESH_00.50').pool, 'max');
});

test('heavy products are the ones over 5 MB', () => {
    const heavy = live.filter((p) => p.heavy);
    assert.ok(heavy.length >= 10 && heavy.length <= 25, `${heavy.length} heavy products`);
    assert.ok(heavy.every((p) => p.sizeKB > 5 * 1024));
    assert.ok(live.filter((p) => !p.heavy).every((p) => p.sizeKB <= 5 * 1024));
    assert.ok(getMrmsProduct('BrightBandTopHeight_00.00').heavy);
    assert.ok(!getMrmsProduct('MergedReflectivityQCComposite_00.50').heavy);
});

test('reconcile hides missing products and shows unknown directories under Other', () => {
    const listed = MRMS_PRODUCTS.map((p) => p.id).filter((id) => id !== 'MESH_00.50');
    listed.push('BrandNewProduct_00.00');
    const result = reconcileCatalog(listed);
    assert.ok(!result.some((p) => p.id === 'MESH_00.50'), 'missing product hidden');
    assert.ok(!result.some((p) => p.id.startsWith('ANC_')), 'dead products stay hidden even when listed');
    const fresh = result.find((p) => p.id === 'BrandNewProduct_00.00');
    assert.equal(fresh.group, 'other');
    assert.ok(colormapTypes.has(fresh.colormap));
    assert.equal(reconcileCatalog(null).length, 242, 'a failed listing trusts the checked-in availability');
});

test('precipitation-type reflectivity is live only while both of its inputs are listed', () => {
    const ptype = getMrmsProduct(PRECIP_TYPE_PRODUCT);
    assert.equal(ptype.grid.ni, getMrmsProduct(PRECIP_TYPE_INPUTS.reflectivity).grid.ni);
    assert.equal(ptype.interpolate, true, 'smoothed like composite reflectivity; the shader keeps types apart');
    const all = MRMS_PRODUCTS.map((p) => p.id).filter((id) => id !== PRECIP_TYPE_PRODUCT);
    assert.ok(reconcileCatalog(all).some((p) => p.id === PRECIP_TYPE_PRODUCT));
    assert.ok(!reconcileCatalog(all.filter((id) => id !== PRECIP_TYPE_INPUTS.flag)).some((p) => p.id === PRECIP_TYPE_PRODUCT));
    assert.equal(mrmsValueText(PRECIP_TYPE_PRODUCT, 5), 'Rain, 5 dBZ');
    assert.equal(mrmsValueText(PRECIP_TYPE_PRODUCT, PRECIP_TYPE_SPAN + 25.5), 'Snow, 25.5 dBZ');
    assert.equal(mrmsValueText('PrecipFlag_00.00', 3), 'Snow');
    assert.equal(mrmsValueText('MergedReflectivityQCComposite_00.50', 30), undefined);
});

test('the precipitation-type colormap has one segment per type, each SPAN wide', () => {
    const colormap = extractColormaps(bundle).find((c) => c.type === getMrmsProduct(PRECIP_TYPE_PRODUCT).colormap);
    assert.deepEqual(colormap.segments, PRECIP_TYPES.map((label, i) => ({ label, value: i * PRECIP_TYPE_SPAN })));
    assert.deepEqual(colormap.range, [0, PRECIP_TYPES.length * PRECIP_TYPE_SPAN]);
    for (const segment of colormap.segments) {
        assert.ok(colormap.thresholds.some((t) => t.value === segment.value), `${segment.label} starts on a colour step`);
    }
});
