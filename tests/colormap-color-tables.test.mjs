import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    colorTableColormaps, colorTableKey, colorTableType, colorTableUnitsWarning, isColorTableColormap, parseColorTableSettings,
    parseValueRange, readColorTable, serializeColorTableSettings, updateColorTableSetting, MAX_PAL_BYTES,
} from '../src/utils/colormaps/colorTables.ts';
import { extractColormaps } from '@edgewarn/web-utils/colormap';
import { resolveProductColormap } from '../src/components/Map/utils/colormapResolution.ts';
import { createFallbackNexradColormap, resolveNexradColormap } from '../src/components/Map/layers/nexrad/nexradProducts.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundled = extractColormaps(JSON.parse(readFileSync(path.join(ROOT, 'public', 'colormaps.json'), 'utf8')));

const REFLECTIVITY_PAL = `; a GR reflectivity table
Product: BR
Units: dBZ
Step: 5
Color: 5 4 233 231
Color: 20 2 253 2 0 140 0
SolidColor: 50 255 0 0
Color: 65 255 255 255
`;

const VELOCITY_PAL = `Product: BV
Units: KTS
Scale: 1.9426
RF: 119 0 125
Color: -64 252 0 148
Color: 0 150 150 150
Color: 64 255 0 0
`;

const units = (source) => (source === 'nexrad' ? 'm/s' : 'dBZ');
const defaults = (source, product) => (source === 'nexrad' ? createFallbackNexradColormap(product) : resolveProductColormap(product, bundled));

test('a GR reflectivity table becomes a colormap with its own type and a transparent floor', () => {
    const read = readColorTable({ fileName: 'my-ref.pal', text: REFLECTIVITY_PAL }, 'mrms', 'MergedReflectivityQCComposite_00.50', 'dBZ');
    assert.equal(read.ok, true);
    assert.equal(read.colormap.type, colorTableType('mrms', 'MergedReflectivityQCComposite_00.50'));
    assert.equal(read.colormap.name, 'BR (custom)');
    assert.equal(read.colormap.units, 'dBZ');
    assert.equal(read.colormap.thresholds[0].alpha, 0, 'below the first entry is clear');
    assert.ok(read.colormap.range[0] < 5 && read.colormap.range[1] === 65);
    assert.equal(read.warning, null);
    assert.ok(isColorTableColormap(read.colormap));
});

test('a velocity table in knots with a Scale line lands in m/s and warns of nothing', () => {
    const read = readColorTable({ fileName: 'vel.pal', text: VELOCITY_PAL }, 'nexrad', 'VRADH', 'm/s');
    assert.equal(read.ok, true);
    const top = read.colormap.thresholds.at(-1).value;
    assert.ok(Math.abs(top - 64 / 1.9426) < 1e-6, `top ${top}`);
    assert.equal(read.colormap.units, 'm/s');
    assert.equal(read.warning, null);
});

test('a knots table without Scale is read but warned about', () => {
    const text = VELOCITY_PAL.replace(/^Scale.*\n/m, '');
    const read = readColorTable({ fileName: 'vel.pal', text }, 'nexrad', 'VRADH', 'm/s');
    assert.equal(read.ok, true);
    assert.match(read.warning, /KTS.*m\/s/);
    assert.equal(colorTableUnitsWarning({ units: 'kts', scale: 1, offset: 0 }, 'knots'), null);
    assert.equal(colorTableUnitsWarning({ units: null, scale: 1, offset: 0 }, 'dBZ'), null);
});

test('a file that is not a colour table gives a clear error', () => {
    const read = readColorTable({ fileName: 'notes.txt', text: 'hello\nworld\n' }, 'nexrad', 'DBZH', 'dBZ');
    assert.equal(read.ok, false);
    assert.match(read.message, /notes\.txt has no Color or SolidColor lines/);
    const big = readColorTable({ fileName: 'big.pal', text: 'x'.repeat(MAX_PAL_BYTES + 1) }, 'nexrad', 'DBZH', 'dBZ');
    assert.equal(big.ok, false);
    assert.match(big.message, /larger than a colour table/);
});

test('min and max must be two numbers in order', () => {
    assert.deepEqual(parseValueRange('10', '75'), { ok: true, range: [10, 75] });
    assert.equal(parseValueRange('', '75').ok, false);
    assert.equal(parseValueRange('80', '75').ok, false);
    assert.equal(parseValueRange('abc', '75').ok, false);
});

test('settings round-trip through storage and drop anything malformed', () => {
    let settings = updateColorTableSetting({}, colorTableKey('nexrad', 'DBZH'), { table: { fileName: 'a.pal', text: REFLECTIVITY_PAL } });
    settings = updateColorTableSetting(settings, colorTableKey('nexrad', 'VRADH'), { range: [-30, 30] });
    assert.deepEqual(parseColorTableSettings(serializeColorTableSettings(settings)), settings);
    assert.deepEqual(parseColorTableSettings(null), {});
    assert.deepEqual(parseColorTableSettings('{not json'), {});
    assert.deepEqual(parseColorTableSettings('[1,2]'), {});
    const junk = JSON.stringify({ 'goes:C13': { range: [0, 1] }, 'nexrad:DBZH': { range: [5, 1], table: { fileName: 1 } }, 'mrms:X': { range: [1, 2] } });
    assert.deepEqual(parseColorTableSettings(junk), { 'mrms:X': { table: null, range: [1, 2] } });
});

test('resetting both the table and the range removes the product', () => {
    const key = colorTableKey('nexrad', 'DBZH');
    let settings = updateColorTableSetting({}, key, { table: { fileName: 'a.pal', text: REFLECTIVITY_PAL }, range: [0, 70] });
    settings = updateColorTableSetting(settings, key, { table: null });
    assert.deepEqual(settings[key], { table: null, range: [0, 70] });
    settings = updateColorTableSetting(settings, key, { range: null });
    assert.deepEqual(settings, {});
});

test('overrides join the catalog and the radar resolvers pick them for their product only', () => {
    let settings = updateColorTableSetting({}, colorTableKey('mrms', 'MergedReflectivityQCComposite_00.50'), { table: { fileName: 'a.pal', text: REFLECTIVITY_PAL } });
    settings = updateColorTableSetting(settings, colorTableKey('nexrad', 'DBZH'), { table: { fileName: 'a.pal', text: REFLECTIVITY_PAL } });
    settings = updateColorTableSetting(settings, colorTableKey('nexrad', 'VRADH'), { range: [-20, 20] });
    const catalog = [...bundled, ...colorTableColormaps(settings, defaults, units)];

    assert.equal(resolveProductColormap('MergedReflectivityQCComposite_00.50', catalog).name, 'BR (custom)');
    const other = resolveProductColormap('MergedBaseReflectivityQC_00.50', catalog);
    assert.ok(other && !isColorTableColormap(other), 'another reflectivity product keeps its bundled colormap');
    assert.equal(other, resolveProductColormap('MergedBaseReflectivityQC_00.50', bundled));

    assert.equal(resolveNexradColormap('DBZH', catalog).name, 'BR (custom)');
    const velocity = resolveNexradColormap('VRADH', catalog);
    assert.deepEqual(velocity.range, [-20, 20], 'a range-only override keeps the default colours over the new range');
    assert.equal(resolveNexradColormap('ZDR', catalog), resolveNexradColormap('ZDR', bundled));
});

test('a stored table that no longer parses is skipped', () => {
    const settings = { 'nexrad:DBZH': { table: { fileName: 'x.pal', text: 'nothing' }, range: null } };
    assert.deepEqual(colorTableColormaps(settings, defaults, units), []);
});
