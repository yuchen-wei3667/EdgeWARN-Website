import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getDataset, VIEWER_MODEL_IDS } from '@edgewarn/web-utils/models';
import { firstMember, isComputedProduct, memberLabel, membersRead, offeredProducts, stepMemberId } from '@edgewarn/web-utils/models';
import { canReduce, computedTag, costLine, normalizedSpreadAvailable } from '../src/utils/models/ensembleOptions.ts';
import { groupModels } from '@edgewarn/web-utils/models';
import { buildModelSearchIndex, searchModels } from '../src/utils/models/modelSearch.ts';
import { viewerFrame } from '../src/utils/models/viewerFrames.ts';
import { parseViewerParams } from '../src/utils/models/viewerParams.ts';
import { memberPreset, parseComparison, comparisonParams } from '../src/components/ModelViewer/viewerComparison.ts';
import { viewerRailBadge, viewerRailEntries, viewerRailName } from '../src/components/ModelViewer/viewerRail.ts';
import { statusText, viewerStatus } from '../src/components/ModelViewer/viewerStatus.ts';
import { storedFromDisplay, displayFromStored, thresholdPresets, thresholdSentence, thresholdInRange } from '../src/components/ModelViewer/ensemble/threshold.ts';
import { getModelField } from '@edgewarn/web-utils/models';
import { SHORTCUTS, VIEWER_SHORTCUTS } from '../src/components/Map/keyboard/shortcutRegistry.ts';

const gefs = getDataset('gefs');
const ifsEns = getDataset('ecmwf-ifs-ens');
const hrrr = getDataset('hrrr');

test('normalized spread is available on unrestricted cycles and respects explicit restrictions', () => {
    for (const cycle of [0, 6, 12, 18, null]) assert.equal(normalizedSpreadAvailable(gefs, cycle), true);
    for (const cycle of [0, 12, null]) assert.equal(normalizedSpreadAvailable(ifsEns, cycle), true);
    for (const cycle of [6, 18]) assert.equal(normalizedSpreadAvailable(ifsEns, cycle), false);
    assert.equal(normalizedSpreadAvailable(hrrr, 0), false);
});

test('a model offers its configured products and then the statistics the worker can derive', () => {
    assert.deepEqual(offeredProducts(gefs), ['mean', 'sprd', 'member', 'min', 'max', 'exceed']);
    assert.deepEqual(offeredProducts(hrrr), [...hrrr.ensembles], 'a deterministic model gains nothing');
    assert.ok(offeredProducts(ifsEns).includes('exceed'));
});

test('computed products are the ones that read several members', () => {
    assert.equal(isComputedProduct(gefs, 'mean'), false, 'GEFS publishes its mean');
    assert.equal(isComputedProduct(gefs, 'max'), true);
    assert.equal(isComputedProduct(ifsEns, 'mean'), true, 'IFS ENS computes its mean');
    assert.equal(isComputedProduct(ifsEns, 'member'), false);
    assert.equal(isComputedProduct(hrrr, 'mean'), false);
    assert.equal(membersRead(ifsEns, 'sprd'), 50);
    assert.equal(membersRead(ifsEns, 'member'), 1);
    assert.match(costLine(ifsEns, 'sprd'), /Tries published product first; up to 50 members, about 15 MB/);
    assert.match(costLine(ifsEns, 'member'), /^1 member, about 0\.3 MB per frame$/);
    assert.match(computedTag(ifsEns, 'max'), /computed/);
    assert.equal(computedTag(gefs, 'mean'), '');
});

test('members step around, wrap, and are named', () => {
    assert.equal(memberLabel(0), 'Control');
    assert.equal(memberLabel(7), 'Member 07');
    assert.equal(stepMemberId(gefs.ensemble, 30, 1), 0, 'GEFS wraps from the last member to the control');
    assert.equal(stepMemberId(gefs.ensemble, 0, -1), 30);
    assert.equal(stepMemberId(ifsEns.ensemble, 1, -1), 50, 'IFS ENS has no control, so it wraps to member 50');
    assert.equal(firstMember(gefs.ensemble), 0);
    assert.equal(firstMember(ifsEns.ensemble), 1);
});

test('winds and categories cannot be reduced over members', () => {
    assert.equal(canReduce('HRRR_TMP_2M', 'gefs'), true);
    const wind = getModelField('HRRR_WIND_10M');
    assert.ok(wind);
    assert.equal(canReduce('HRRR_WIND_10M', 'gefs'), false);
});

test('a frame carries a member only for the member product and a threshold only for exceed', () => {
    const base = ['gefs', 'member', 'HRRR_TMP_2M', 0, 0];
    assert.equal(viewerFrame(...base, { member: 7 }).member, 7);
    assert.equal(viewerFrame('gefs', 'mean', 'HRRR_TMP_2M', 0, 0, { member: 7 }).member, undefined);
    assert.deepEqual(viewerFrame('gefs', 'exceed', 'HRRR_TMP_2M', 0, 0, { threshold: { op: '>', value: 30 } }).threshold, { op: '>', value: 30 });
    assert.equal('threshold' in viewerFrame('gefs', 'max', 'HRRR_TMP_2M', 0, 0, { threshold: { op: '>', value: 30 } }), false);
});

test('a link to the member product with no member opens on the first member', () => {
    const parsed = parseViewerParams(new URLSearchParams('model=ecmwf-ifs-ens'));
    assert.equal(parsed.ok, true);
    const { panels } = parseComparison(new URLSearchParams(), parsed.state);
    assert.equal(panels[0].product, 'member');
    assert.equal(panels[0].member, 1);
});

test('each panel keeps its own member in the link', () => {
    const state = { model: 'gefs', product: 'member', run: 'latest', field: gefs.defaultField, member: 3, leadMinutes: null, view: null };
    const other = { ...state, member: 9 };
    const panels = [parseComparison(new URLSearchParams(), state).panels[0], parseComparison(new URLSearchParams(), other).panels[0]];
    const query = comparisonParams(state, 2, panels, 0, null);
    const round = parseComparison(query, parseViewerParams(query).state);
    assert.deepEqual(round.panels.map((p) => p.member), [3, 9]);
});

test('Compare members lays out the control, the mean, the spread and a member', () => {
    const state = { model: 'gefs', product: 'member', run: 'latest', field: gefs.defaultField, member: 12, leadMinutes: null, view: null };
    const base = parseComparison(new URLSearchParams(), state).panels[0];
    const four = memberPreset(base, 4);
    assert.deepEqual(four.map((p) => p.product), ['member', 'mean', 'sprd', 'member']);
    assert.deepEqual(four.map((p) => p.member), [0, undefined, undefined, 12]);
    assert.deepEqual(memberPreset(base, 2).map((p) => p.product), ['member', 'mean']);
    assert.equal(memberPreset({ ...base, model: 'hrrr', product: 'mean' }, 4), null, 'not an ensemble');
    const fresh = memberPreset({ ...base, member: 0 }, 4);
    assert.equal(fresh[3].member, 1, 'with the control already shown, the fourth panel takes the next member');
});

test('members read in the status line and an incomplete one is said so', () => {
    const layer = { phase: 'loading', message: null, done: 0, total: 0 };
    const input = { runsError: null, hasRun: true, stepPublished: true, nearestPublished: null, layer };
    const loading = viewerStatus({ ...input, members: { done: 12, total: 51 } });
    assert.equal(statusText(loading, ifsEns), 'Reading members 12 of 51');
    const partial = viewerStatus({ ...input, layer: { ...layer, phase: 'ready' }, membersUsed: { used: 47, expected: 50 } });
    assert.equal(statusText(partial, ifsEns), 'Incomplete: computed from 47 of 50 members');
    assert.equal(viewerStatus({ ...input, layer: { ...layer, phase: 'ready' }, membersUsed: { used: 50, expected: 50 } }).kind, 'ok');
});

test('Models warns while ensemble members are missing', () => {
    assert.equal(viewerRailEntries().top.some((e) => e.item === 'ensemble'), false);
    const state = { runPublishing: false, hostUnreachable: false, membersPartial: true };
    assert.deepEqual(viewerRailBadge('models', state), { kind: 'status', tone: 'warn' });
    assert.equal(viewerRailBadge('models', { ...state, membersPartial: false }), null);
    assert.match(viewerRailName('models', 'Models', state), /not published yet, shortcut M$/);
});

test('the new keys exist only on the viewer and collide with nothing', () => {
    const ids = ['viewer.member.prev', 'viewer.member.next'];
    for (const id of ids) {
        assert.ok(VIEWER_SHORTCUTS.some((d) => d.id === id), `${id} is a viewer key`);
        assert.equal(SHORTCUTS.some((d) => d.id === id), false, `${id} stays off the map`);
    }
    const keys = VIEWER_SHORTCUTS.flatMap((d) => d.keys.map((k) => k.toLowerCase()));
    assert.equal(new Set(keys).size, keys.length, 'no two viewer shortcuts share a key');
});

test('the picker groups models, and a search finds them by name, producer or run length', () => {
    const groups = groupModels(VIEWER_MODEL_IDS);
    assert.deepEqual(groups.map((g) => g.id), ['convection-allowing', 'regional', 'global', 'ensemble', 'ai', 'hurricane', 'climate', 'analysis']);
    assert.deepEqual(groups.find((g) => g.id === 'analysis').ids, ['urma']);
    assert.deepEqual(groups.find((g) => g.id === 'hurricane').ids, ['hafs-a', 'hafs-b']);
    assert.deepEqual(groups.find((g) => g.id === 'climate').ids, ['cfs']);
    assert.ok(groups.find((g) => g.id === 'convection-allowing').ids.includes('hrrr'));
    assert.ok(groups.find((g) => g.id === 'regional').ids.includes('nbm'));
    assert.ok(groups.find((g) => g.id === 'global').ids.includes('gfs'));
    assert.ok(groups.find((g) => g.id === 'ensemble').ids.includes('gefs'));
    assert.ok(groups.find((g) => g.id === 'ai').ids.includes('aigfs'));
    assert.equal(groups.flatMap((g) => g.ids).length, VIEWER_MODEL_IDS.length, 'every model sits in exactly one group');
    assert.deepEqual(groupModels(['hrrr', 'gfs']).map((g) => g.id), ['convection-allowing', 'global']);
    const index = buildModelSearchIndex();
    const found = (query) => searchModels(index, query);
    assert.equal(found('ecmwf ens').has('ecmwf-ifs-ens'), true);
    assert.equal(found('ecmwf').has('gefs'), false);
    assert.equal(found(''), null, 'an empty box leaves every model');
    assert.equal(found('NOAA').has('gefs'), true);
});

test('a threshold converts between the units a person reads and the stored ones', () => {
    const temp = getModelField('HRRR_TMP_2M');
    const c = { tempUnit: 'C', windSpeedUnit: 'kts' };
    const f = { tempUnit: 'F', windSpeedUnit: 'kts' };
    assert.ok(Math.abs(storedFromDisplay(temp, f, 95) - 35) < 1e-9, '95 F is 35 C');
    assert.equal(displayFromStored(temp, f, 35), 95);
    assert.equal(displayFromStored(temp, c, 35), 35);
    assert.deepEqual(thresholdPresets(temp, c, { range: [-40, 50], thresholds: [] }), [0, 20, 35]);
    assert.deepEqual(thresholdPresets(temp, f, { range: [-40, 120], thresholds: [] }), [32, 70, 95]);
    assert.equal(thresholdInRange({ range: [-40, 50] }, 60), false);
    assert.equal(thresholdInRange({ range: [-40, 50] }, NaN), false);
    assert.equal(thresholdSentence('2 m Temperature', '>', 35, '°C'), 'Chance that 2 m Temperature is above 35 °C');
});

test('the viewer styles for the picker menu use tokens only', () => {
    const css = readFileSync(new URL('../src/components/Map/ui/models/ModelMenu.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
    const isTokens = (rule) => rule.body.split(';').some((d) => d.trim().startsWith('--ew-menu-'));
    const offenders = [];
    for (const rule of rules.filter((r) => !isTokens(r))) {
        const body = rule.body.replace(/var\(--[\w-]+(?:,[^)]*)?\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
    const declared = new Set(rules.filter(isTokens).flatMap((r) => [...r.body.matchAll(/(--ew-menu-[\w-]+)\s*:/g)].map((m) => m[1])));
    const used = new Set([...css.matchAll(/var\((--ew-menu-[\w-]+)\)/g)].map((m) => m[1]));
    assert.deepEqual([...used].filter((n) => !declared.has(n)), []);
});
