import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractColormaps } from '@edgewarn/web-utils/colormap';
import { getModelField } from '@edgewarn/web-utils/models';
import { modelDisplayValue, resolveModelColormap } from '../../src/components/Map/layers/models/modelColormap.ts';
import { displayPoint } from '../../src/components/ModelViewer/pointAnalysis.ts';

const colormaps = extractColormaps(JSON.parse(readFileSync(new URL('../../public/colormaps.json', import.meta.url), 'utf8')));
const units = { tempUnit: 'C', windSpeedUnit: 'm/s' };
const temperature = getModelField('HRRR_TMP_2M');

test('raw spread keeps physical units on the blue-yellow-red scale', () => {
    const spread = resolveModelColormap(temperature, colormaps, units, 'sprd');
    const mean = resolveModelColormap(temperature, colormaps, units);
    assert.equal(spread.stored.type, 'Model_Ensemble_Spread');
    assert.deepEqual(spread.stored.range, [0, 10]);
    assert.match(spread.display.name, /Spread \(sd\)/);
    assert.deepEqual(spread.display.range, [0, 10]);
    assert.equal(spread.display.units, '°C');
    assert.equal(spread.fallback, false);
    assert.notDeepEqual(spread.texture, mean.texture);
    assert.ok(spread.floor < 0, 'zero spread must remain visible');
    const colors = spread.stored.thresholds.map(({ rgb }) => rgb);
    assert.ok(colors[0][2] > colors[0][0], 'low spread is blue');
    assert.ok(colors.at(-2)[0] > colors.at(-2)[2] && colors.at(-2)[1] > colors.at(-2)[2], 'the upper middle is yellow');
    assert.ok(colors.at(-1)[0] > colors.at(-1)[1] && colors.at(-1)[0] > colors.at(-1)[2], 'high spread is red');
});

test('raw Fahrenheit spread keeps physical units, scales differences without adding 32', () => {
    const fahrenheit = { ...units, tempUnit: 'F' };
    const spread = resolveModelColormap(temperature, colormaps, fahrenheit, 'sprd');
    assert.deepEqual(spread.display.range, [0, 18]);
    assert.equal(spread.display.units, '°F');
    assert.equal(modelDisplayValue(temperature, fahrenheit, 'sprd')(5), 9);
    assert.equal(modelDisplayValue(temperature, fahrenheit)(5), 41);
    assert.deepEqual(spread.texture, resolveModelColormap(temperature, colormaps, units, 'sprd').texture);
});

test('pressure spread ignores storage offsets, and wind spread honors speed units', () => {
    const pressure = getModelField('HRRR_MSLP');
    assert.equal(modelDisplayValue(pressure, units, 'sprd')(5), 5);
    assert.equal(modelDisplayValue(pressure, units)(5), 1005);
    const spread = resolveModelColormap(pressure, colormaps, units, 'sprd');
    assert.equal(spread.display.range[0], 0);
    assert.equal(spread.display.units, 'hPa');
    const wind = resolveModelColormap(getModelField('HRRR_WIND_10M'), colormaps, { ...units, windSpeedUnit: 'km/h' }, 'sprd');
    assert.deepEqual(wind.stored.range, [0, 15]);
    assert.deepEqual(wind.display.range, [0, 54]);
    assert.equal(wind.display.units, 'km/h');
});

test('missing spread palette falls back to sequential grey instead of the absolute palette', () => {
    const spread = resolveModelColormap(temperature, colormaps.filter((c) => c.name !== 'Model_Ensemble_Spread'), units, 'sprd');
    assert.equal(spread.fallback, true);
    assert.deepEqual(spread.stored.range, [0, 10]);
    assert.deepEqual(spread.stored.thresholds.map((t) => t.rgb), [[32, 32, 32], [240, 240, 240]]);
});

test('point readouts and CSV conversion use temperature differences for spread', () => {
    const result = { frame: { fieldId: temperature.id, model: 'gefs', product: 'sprd' }, raw: [5], status: 'ready' };
    const displayed = displayPoint(result, { ...units, tempUnit: 'F' });
    assert.equal(displayed.value, 9);
    assert.equal(displayed.unit, '°F');
});

test('exceedance uses percent values independently of field units', () => {
    const scale = resolveModelColormap(temperature, colormaps, { ...units, tempUnit: 'F' }, 'exceed');
    assert.equal(scale.stored.type, 'MRMS_Probability');
    assert.deepEqual(scale.display.range, [0, 100]);
    assert.equal(scale.display.units, '%');
    assert.equal(modelDisplayValue(temperature, units, 'exceed')(35), 35);
    assert.ok(scale.floor < 0);
});
