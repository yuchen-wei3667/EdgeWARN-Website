import assert from 'node:assert/strict';
import test from 'node:test';
import { parseViewerParams } from '../../src/utils/models/viewerParams.ts';
import { MAP_MODEL_IDS, MODEL_IDS, getDataset } from '@edgewarn/web-utils/models';
import {
    parseSoundingHref, soundingBlockReason, soundingFromMap, soundingFromViewer, soundingModelForMap, viewerHrefForContext,
} from '../../src/utils/sounding/handoff.ts';

/** The handoffs between the viewer, the map and the sounding page: the links they build and the contexts they read back. Model ids come from the registry, never typed. */

const withProfiles = MODEL_IDS.filter((id) => getDataset(id).capabilities.profiles);
const without = MODEL_IDS.filter((id) => !getDataset(id).capabilities.profiles);
const borrower = withProfiles.find((id) => getDataset(id).profiles?.borrowFrom);
const viewerModel = withProfiles.find((id) => getDataset(id).surfaces.includes('viewer'));
const ensemble = MODEL_IDS.find((id) => getDataset(id).ensemble);
const POINT = { lat: 35.2076, lon: -97.4068 };
const RUN = Date.UTC(2026, 9, 29, 6);
const VALID = Date.UTC(2026, 9, 29, 12);

test('a model that cannot make a profile says why, an ensemble says so, and an unknown id is not a model', () => {
    assert.equal(soundingBlockReason(withProfiles[0]), null);
    assert.match(soundingBlockReason(without.find((id) => !getDataset(id).ensemble)), /no pressure levels/);
    assert.match(soundingBlockReason(ensemble), /ensembles/);
    assert.match(soundingBlockReason('nope'), /not a model/);
});

test('from the viewer: the link carries the model, run, field, point and valid time, and reads back as the same context', () => {
    const result = soundingFromViewer({ model: viewerModel, run: RUN, field: getDataset(viewerModel).defaultField }, POINT, VALID);
    assert.ok(result.ok);
    assert.ok(result.href.startsWith('/sounding?'));
    const back = parseSoundingHref(result.href);
    assert.deepEqual(back.notes, []);
    assert.deepEqual(back.ctx, { ...result.ctx, lat: 35.208, lon: -97.407 }, 'coordinates keep three decimals in a link');
    assert.equal(back.ctx.from, 'models');
    assert.equal(back.ctx.validMs, VALID);
    assert.equal(parseSoundingHref(`https://example.test${result.href}#top`).ctx.model, viewerModel);
});

test('from the viewer: a model without profiles gives a reason and no link', () => {
    const result = soundingFromViewer({ model: without[0], run: 'latest', field: 'x' }, POINT, null);
    assert.equal(result.ok, false);
    assert.equal(typeof result.reason, 'string');
});

test('map: the active model is used when it has profiles, a borrower stays itself, and otherwise the first map model that has them', () => {
    const mapWith = MAP_MODEL_IDS.filter((id) => getDataset(id).capabilities.profiles);
    assert.ok(mapWith.length > 0);
    assert.equal(soundingModelForMap(mapWith[0]), mapWith[0]);
    if (borrower && MAP_MODEL_IDS.includes(borrower)) assert.equal(soundingModelForMap(borrower), borrower);
    const mapWithout = MAP_MODEL_IDS.find((id) => !getDataset(id).capabilities.profiles);
    if (mapWithout) assert.equal(soundingModelForMap(mapWithout), mapWith[0]);
    assert.equal(soundingModelForMap('nope', []), null);
});

test('map: the run is the one the map shows for the chosen model, and the link says it came from the map', () => {
    const mapWithout = MAP_MODEL_IDS.find((id) => !getDataset(id).capabilities.profiles);
    const first = MAP_MODEL_IDS.find((id) => getDataset(id).capabilities.profiles);
    const result = soundingFromMap({ modelId: mapWithout ?? first, runs: { [first]: RUN }, point: POINT, validMs: VALID });
    assert.ok(result.ok);
    assert.equal(result.ctx.model, first);
    assert.equal(result.ctx.run, RUN);
    assert.equal(result.ctx.from, 'map');
    assert.equal(parseSoundingHref(result.href).ctx.run, RUN);
    assert.equal(soundingFromMap({ modelId: first, runs: {}, point: POINT, validMs: null }).ctx.run, 'latest');
    assert.equal(soundingFromMap({ modelId: 'nope', runs: {}, point: POINT, validMs: null }).ok, MAP_MODEL_IDS.some((id) => getDataset(id).capabilities.profiles));
});

test('the way back: a context from the viewer returns to the same model, field and run, centred on the point at the lead of the valid time', () => {
    const field = getDataset(viewerModel).defaultField;
    const { ctx } = soundingFromViewer({ model: viewerModel, run: RUN, field }, POINT, VALID);
    const href = viewerHrefForContext(ctx);
    assert.ok(href.startsWith('/models?'));
    const state = parseViewerParams(new URLSearchParams(href.slice(href.indexOf('?') + 1)));
    assert.ok(state.ok);
    assert.equal(state.state.model, viewerModel);
    assert.equal(state.state.run, RUN);
    assert.equal(state.state.field, field);
    assert.equal(state.state.leadMinutes, (VALID - RUN) / 60000);
    assert.equal(state.state.view.lat, 35.208);
    assert.equal(viewerHrefForContext({ ...ctx, from: 'map' }), null);
    assert.equal(viewerHrefForContext({ ...ctx, model: 'nope' }), null);
    assert.equal(parseViewerParams(new URLSearchParams(viewerHrefForContext({ ...ctx, validMs: null, run: 'latest' }).split('?')[1])).state.leadMinutes, null);
});
