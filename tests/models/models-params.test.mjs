import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelParams } from '../../src/utils/models/params.ts';
import { getDataset, initialModelFields, initialModelRuns, isModelId, MAP_MODEL_IDS, MODEL_IDS } from '@edgewarn/web-utils/models';
import { resolveModelFieldId } from '@edgewarn/web-utils/models';
import { modelDocRows, modelSourceText } from '../../src/utils/models/docs.ts';

test('a registered model in the URL is selected, with the field to turn on', () => {
    assert.deepEqual(parseModelParams({ modelDataset: 'rrfs' }), { ok: true, dataset: 'rrfs', field: null });
    assert.deepEqual(parseModelParams({ model: 'rrfs', field: 'HRRR_REFC' }), { ok: true, dataset: 'rrfs', field: 'HRRR_REFC' });
    assert.deepEqual(parseModelParams({ model: 'rrfs' }), { ok: true, dataset: 'rrfs', field: null }, 'a bare model name selects without turning a field on');
    assert.deepEqual(parseModelParams({ modelDataset: 'refs', field: 'REFS_PROB_REFC40' }), { ok: true, dataset: 'refs', field: 'REFS_PROB_REFC40' });
});

test('a bare field id or an old RAP name turns the field on in the current model', () => {
    assert.deepEqual(parseModelParams({ model: 'HRRR_REFC' }), { ok: true, dataset: null, field: 'HRRR_REFC' });
    assert.deepEqual(parseModelParams({ model: 'Temperature 2m' }), { ok: true, dataset: null, field: 'Temperature 2m' });
    assert.deepEqual(parseModelParams({ model: 'Wetbulbzeroheight' }), { ok: true, dataset: null, field: 'Wetbulbzeroheight' }, 'dropped names are dropped quietly, as before');
    assert.deepEqual(parseModelParams({}), { ok: true, dataset: null, field: null });
});

test('a model that does not exist is an error naming it and the models there are, never HRRR', () => {
    for (const params of [{ modelDataset: 'nope' }, { model: 'nope' }, { model: 'nope', modelDataset: 'rrfs' }]) {
        const result = parseModelParams(params);
        assert.equal(result.ok, false, JSON.stringify(params));
        assert.match(result.message, /^Unknown model "nope"\. Available: /);
        for (const id of MAP_MODEL_IDS) assert.ok(result.message.includes(`(${id})`), id);
    }
    // A field given explicitly makes a stray `model` a field, not a model: the old links keep working.
    assert.equal(parseModelParams({ model: 'nope', field: 'HRRR_REFC' }).ok, true);
    assert.equal(isModelId('nope'), false);
    assert.throws(() => getDataset('nope'), /Unknown model "nope"/);
});

test('a model the map does not offer is an error on the map, listing only the ones it does', () => {
    for (const params of [{ modelDataset: 'gfs' }, { model: 'gfs' }]) {
        const result = parseModelParams(params);
        assert.equal(result.ok, false, JSON.stringify(params));
        assert.match(result.message, /^Unknown model "gfs"\. Available: /);
        assert.ok(!result.message.includes('(gfs)'));
    }
    assert.ok(isModelId('gfs'), 'it is registered, for the models page');
});

test('switching a model on with nothing picked turns on a field the model has', () => {
    // The ids this replaced were not catalogue ids, so the Models switch did nothing for four of the five models.
    const stale = { 'hrrr-subh': 'HRRRSUBH_TMP_2M', rrfs: 'RRFS_TMP_2M', 'rrfs-subh': 'RRFSSUBH_TMP_2M', refs: 'REFS_TMP_2M' };
    for (const [id, field] of Object.entries(stale)) assert.equal(resolveModelFieldId(field, id), null, `${field} never resolved`);
    const first = initialModelFields();
    for (const id of MODEL_IDS) assert.equal(resolveModelFieldId(first[id], id), first[id], `${id} starts on ${first[id]}`);
    assert.equal(first.hrrr, 'HRRR_TMP_2M');
    assert.deepEqual(Object.keys(initialModelRuns()), [...MODEL_IDS]);
    assert.ok(Object.values(initialModelRuns()).every((r) => r === 'latest'));
});

test('the documentation page lists the registered models, from their config', () => {
    const rows = modelDocRows();
    assert.deepEqual(rows.map(([name]) => name), MODEL_IDS.map((id) => getDataset(id).label));
    assert.deepEqual(rows[0], ['HRRR', 'Every hour', '18 hours, 48 hours at 00, 06, 12 and 18 UTC']);
    assert.match(modelSourceText(), /^NOAA HRRR, RRFS(,| and) /);
});
