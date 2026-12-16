import assert from 'node:assert/strict';
import test from 'node:test';
import { getDataset, getModelField } from '@edgewarn/web-utils/models';
import { allowedDraw, autoInterval, defaultLayerDraw, drawStylesFor, layerBlockReason, layerChoices, legendLines, niceStep, parseLayers, readLayerParams, serializeLayers, writeLayerParams, MAX_PANEL_LAYERS } from '../src/components/ModelViewer/layers/panelLayers.ts';
import { comparisonParams, parseComparison } from '../src/components/ModelViewer/viewerComparison.ts';

const base = { model: 'hrrr', product: 'mean', run: 'latest', field: getDataset('hrrr').defaultField, leadMinutes: null, view: null };

test('contour steps round to 1, 2, 2.5 or 5 times a power of ten', () => {
    assert.deepEqual([0.7, 1.3, 2.2, 3, 7, 42, 0.013].map(niceStep), [1, 2, 2.5, 5, 10, 50, 0.02]);
    assert.equal(niceStep(0), 1);
    assert.equal(niceStep(Number.NaN), 1);
});

test('a field opens on its own contour spacing, else a round tenth of its colour scale', () => {
    assert.equal(autoInterval(getModelField('HRRR_HGT_500MB'), 100), 6);
    assert.equal(autoInterval(getModelField('HRRR_TMP_2M'), 60), 10);
    assert.equal(autoInterval(null, null), 1);
});

test('winds draw as barbs or streamlines but no contour lines, and categories only as a fill', () => {
    const wind = getModelField('HRRR_WIND_10M');
    assert.deepEqual(drawStylesFor(getModelField('HRRR_TMP_2M'), 'hrrr', 'mean'), ['fill', 'bands', 'lines']);
    assert.deepEqual(drawStylesFor(wind, 'hrrr', 'mean'), ['fill', 'bands', 'barbs', 'streamlines']);
    assert.equal(allowedDraw('lines', wind, 'hrrr', 'mean'), 'fill');
    assert.equal(allowedDraw('streamlines', wind, 'hrrr', 'mean'), 'streamlines');
    assert.equal(allowedDraw('barbs', getModelField('HRRR_TMP_2M'), 'hrrr', 'mean'), 'fill');
    assert.equal(defaultLayerDraw(wind, 'hrrr', 'mean'), 'barbs');
    assert.equal(defaultLayerDraw(getModelField('HRRR_TMP_2M'), 'hrrr', 'mean'), 'lines');
});

test('a spread of a wind is not a flow, so it has no streamlines', () => {
    assert.ok(!drawStylesFor(getModelField('HRRR_WIND_10M'), 'hrrr', 'sprd').includes('streamlines'));
});

test('layers round-trip through a link and bad entries are dropped', () => {
    const layers = [{ field: 'HRRR_HGT_500MB', draw: 'lines', interval: 6 }, { field: 'HRRR_TMP_2M', draw: 'bands', hidden: true }];
    const text = serializeLayers(layers);
    assert.equal(text, 'HRRR_HGT_500MB~lines~6,HRRR_TMP_2M~bands~~off');
    assert.deepEqual(parseLayers(text), layers);
    assert.deepEqual(parseLayers('NOT_A_FIELD~lines,HRRR_TMP_2M~weird~-3,HRRR_TMP_2M~lines,<x>'), [{ field: 'HRRR_TMP_2M', draw: 'fill' }]);
    const many = ['HRRR_TMP_2M', 'HRRR_DPT_2M', 'HRRR_RH_2M', 'HRRR_VIS'].join(',');
    assert.equal(parseLayers(many).length, MAX_PANEL_LAYERS);
});

test('the field browser says why a field cannot be added as a layer', () => {
    const layers = [{ field: 'HRRR_TMP_2M', draw: 'lines' }];
    const choices = [getModelField('HRRR_DPT_2M')];
    assert.equal(layerBlockReason('HRRR_TMP_2M', choices, 'HRRR_TMP_2M', []), 'the panel field');
    assert.equal(layerBlockReason('HRRR_TMP_2M', choices, 'HRRR_WIND_10M', layers), 'already a layer');
    assert.equal(layerBlockReason('HRRR_DPT_2M', choices, 'HRRR_WIND_10M', layers), null);
    assert.equal(layerBlockReason('HRRR_VIS', choices, 'HRRR_WIND_10M', layers), 'not available as a layer');
});

test('a wind drawn as barbs or streamlines keeps its style through a link', () => {
    const layers = [{ field: 'HRRR_WIND_10M', draw: 'streamlines', hidden: true }];
    assert.equal(serializeLayers(layers), 'HRRR_WIND_10M~streamlines~~off');
    assert.deepEqual(parseLayers(serializeLayers(layers)), layers);
    const params = new URLSearchParams();
    writeLayerParams(params, { draw: 'barbs' });
    assert.deepEqual(readLayerParams(params), { draw: 'barbs' });
});

test('the layer picker leaves out overlay-only fields, a scalar panel field and fields already drawn', () => {
    const fields = ['HRRR_TMP_2M', 'HRRR_MSLP', 'HRRR_DPT_2M', 'HRRR_HGT_500MB'].map(getModelField);
    const ids = layerChoices(fields, 'HRRR_TMP_2M', [{ field: 'HRRR_DPT_2M', draw: 'lines' }], 'hrrr').map(f => f.id);
    assert.deepEqual(ids, ['HRRR_HGT_500MB']);
    // A wind panel field may be added again, so its fill can carry its own barbs.
    assert.deepEqual(layerChoices([getModelField('HRRR_WIND_10M')], 'HRRR_WIND_10M', [], 'hrrr').map(f => f.id), ['HRRR_WIND_10M']);
});

test('one panel keeps its draw style and layers in the top-level link', () => {
    const panel = { ...parseComparison(new URLSearchParams(), base).panels[0], draw: 'bands', interval: 2.5, layers: [{ field: 'HRRR_HGT_500MB', draw: 'lines' }] };
    const query = comparisonParams(base, 1, [panel], 0, null);
    assert.equal(query.get('draw'), 'bands');
    assert.equal(query.get('step'), '2.5');
    assert.equal(query.get('layers'), 'HRRR_HGT_500MB~lines');
    const back = parseComparison(query, base).panels[0];
    assert.equal(back.draw, 'bands');
    assert.equal(back.interval, 2.5);
    assert.deepEqual(back.layers, [{ field: 'HRRR_HGT_500MB', draw: 'lines' }]);
});

test('each panel of a layout carries its own layers', () => {
    const first = parseComparison(new URLSearchParams(), base).panels[0];
    const panels = [first, { ...first, layers: [{ field: 'HRRR_TMP_2M', draw: 'bands', interval: 5 }] }];
    const query = comparisonParams(base, 2, panels, 1, null);
    const back = parseComparison(query, base).panels;
    assert.equal(back[0].layers, undefined);
    assert.deepEqual(back[1].layers, [{ field: 'HRRR_TMP_2M', draw: 'bands', interval: 5 }]);
    assert.equal(back[1].draw, undefined, 'a fill is the default and stays out of the link');
});

test('the legend lists contour lines top first with their colour and spacing, leaving fills and hidden layers out', () => {
    const hgt = getModelField('HRRR_HGT_500MB');
    const tmp = getModelField('HRRR_TMP_2M');
    const lines = legendLines([
        { def: hgt, field: hgt.id, draw: 'lines', interval: 6 },
        { def: tmp, field: tmp.id, draw: 'bands', interval: 5 },
        { def: tmp, field: 'HRRR_DPT_2M', draw: 'lines', interval: 2.5, hidden: true },
        { def: null, field: 'HRRR_RH_2M', draw: 'lines', interval: 10 },
    ], ['a', 'b', 'c', 'd']);
    assert.deepEqual(lines, [
        { name: 'HRRR_RH_2M', detail: 'every 10', color: 'd' },
        { name: hgt.label, detail: `every 6 ${hgt.units}`, color: 'a' },
    ]);
});
