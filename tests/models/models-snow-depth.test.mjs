import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getModelField } from '@edgewarn/web-utils/models';
import { extractColormaps } from '@edgewarn/web-utils/colormap';
import { modelDisplayUnits, modelDisplayValue, resolveModelColormap } from '../../src/components/Map/layers/models/modelColormap.ts';

const field = getModelField('HRRR_SNOD');
const units = { tempUnit: 'C', windSpeedUnit: 'm/s' };

test('snow depth is displayed in centimetres with metre sources converted to centimetres', () => {
    assert.ok(field);
    assert.equal(field.units, 'cm');
    assert.equal(field.inputs[0].transform?.scale, 100, 'source values in metres are converted to centimetres');
    assert.equal(modelDisplayUnits(field, units), 'cm');
    assert.equal(modelDisplayValue(field, units)(100), 100, '100 cm displays as 100 cm');

    const bundled = extractColormaps(JSON.parse(readFileSync(new URL('../../public/colormaps.json', import.meta.url), 'utf8')));
    const resolved = resolveModelColormap(field, bundled, units);
    assert.equal(resolved.display.units, 'cm');
    assert.ok(Math.abs(resolved.display.range[1] - 500) < 1e-6, 'the existing 5 m colormap spans 500 cm');
});
