import test from 'node:test';
import assert from 'node:assert/strict';
import { modelCatalogItems, familyModelIds, familyPickerIds, MODEL_IDS, VIEWER_MODEL_IDS } from '@edgewarn/web-utils/models';
import { buildModelSearchIndex, modelSearchItems, rankPickerIds, searchModels } from '../src/utils/models/modelSearch.ts';
import { groupModelsByRank } from '../src/utils/models/modelGroups.ts';

const packageItems = modelCatalogItems();
const index = buildModelSearchIndex(packageItems);
const picker = familyPickerIds(VIEWER_MODEL_IDS);
const ranked = (query) => rankPickerIds(picker, searchModels(index, query), familyModelIds);

test('every site model is an item, merged with the package item of the same id', () => {
    const items = modelSearchItems(MODEL_IDS, packageItems);
    assert.deepEqual(items.map((item) => item.id), [...MODEL_IDS]);
    const hrrr = items.find((item) => item.id === 'hrrr');
    assert.ok(hrrr.variables.includes('Composite Reflectivity'));
    assert.ok(hrrr.keywords.includes('REFC'), 'GRIB short names come from the package');
    assert.ok(hrrr.coverage?.length > 0, 'grid coverage comes from the package');
    const siteOnly = modelSearchItems(['hrrr'])[0];
    assert.equal(siteOnly.coverage, undefined, 'without the package the item still has the site registry');
    assert.ok(siteOnly.keywords.includes('Every hour'));
});

test('free text matches by prefix and needs every word', () => {
    assert.deepEqual(ranked('ecmwf ens').map((hit) => hit.id), ['ecmwf-ifs-ens', 'ecmwf-aifs-ens']);
    assert.ok(ranked('hrr').some((hit) => hit.id === 'hrrr'));
    assert.deepEqual(ranked('ecmwf zzz'), []);
    assert.equal(searchModels(index, '  '), null);
});

test('var: keeps only models with a matching field and names the fields', () => {
    const hits = ranked('var:"composite reflectivity"');
    assert.ok(hits.length > 0);
    for (const hit of hits) assert.ok(hit.variables.some((field) => /composite reflectivity/i.test(field)), hit.id);
    assert.ok(!hits.some((hit) => hit.id === 'ecmwf-ifs'), 'IFS offers no composite reflectivity');
    const gfsSnow = ranked('gfs var:snow');
    assert.equal(gfsSnow[0].id, 'gfs');
    assert.ok(gfsSnow[0].variables.every((field) => /snow/i.test(field)));
});

test('a family matches through any member, and results come best first', () => {
    const wave = ranked('wave').map((hit) => hit.id);
    assert.ok(wave.includes('gfs'), 'GFS Wave is found under the GFS family entry');
    const scores = ranked('temp').map((hit) => hit.score);
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
});

test('grouped results put the group holding the best match first', () => {
    const groups = groupModelsByRank(['gefs', 'hrrr', 'gfs']);
    assert.deepEqual(groups.map((group) => group.id), ['ensemble', 'convection-allowing', 'global']);
});
