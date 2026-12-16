import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { extractColormaps } from '@edgewarn/web-utils/colormap';
import { describeSpec, blendSpec, diffSpec, percentDiffSpec, runDeltaSpec, getModelField, MODEL_FIELDS, getDataset, registerComparison } from '@edgewarn/web-utils/models';
import { parseComparisonParams, serializeComparison } from '../src/utils/models/compare/serialize.ts';
import { modelDisplayValue, resolveModelColormap } from '../src/components/Map/layers/models/modelColormap.ts';
import { comparisonParams, isComparisonPanel, makeComparisonPanel, parseComparison, plainPanel } from '../src/components/ModelViewer/viewerComparison.ts';
import {
    alignedCatalog, alignmentMarks, comparePlayback, comparePreset, compareOverBudget, estimateCompareCost, isDeterministicComparison, offsetChoices,
    linkedPanels, operandFrom, specForMode, withBlend, withOperand, modeOf, PLAYBACK_OFF_REASON,
} from '../src/components/ModelViewer/compare/comparePanels.ts';
import { VIEWER_SHORTCUTS } from '../src/components/Map/keyboard/shortcutRegistry.ts';
import { serializeViewerParams } from '../src/utils/models/viewerParams.ts';

const colormaps = extractColormaps(JSON.parse(readFileSync(new URL('../public/colormaps.json', import.meta.url), 'utf8')));
const INIT = Date.UTC(2026, 9, 25, 12);
const HOUR = 3_600_000;
const T2M = 'HRRR_TMP_2M';
const operand = (id, model, extra = {}) => ({ id, model, product: getDataset(model).ensembles[0], fieldId: T2M, run: { kind: 'latest' }, ...extra });
const base = { model: 'hrrr', product: 'mean', run: 'latest', field: T2M, leadMinutes: null, view: null };
const first = parseComparison(new URLSearchParams(), base).panels[0];

test('no field id contains the dot the operand token is split on', () => {
    assert.deepEqual(MODEL_FIELDS.filter(f => f.id.includes('.')).map(f => f.id), []);
});

test('every preset and a custom formula round-trip through the link grammar', () => {
    const a = operand('a', 'hrrr'), b = operand('b', 'rrfs');
    const specs = [
        diffSpec([a, b]), percentDiffSpec([operand('a', 'hrrr', { fieldId: 'HRRR_APCP_1H' }), operand('b', 'rrfs', { fieldId: 'HRRR_APCP_1H' })]),
        runDeltaSpec(a, 6), blendSpec([a, b], [3, 1], true), blendSpec([a, b], [1, 1], false),
        { v: 1, operands: [a, b], expr: 'max(a, b)', reference: 'finest', time: 'hold' },
    ];
    for (const spec of specs) {
        const text = serializeComparison(spec, 7.5).toString();
        const parsed = parseComparisonParams(new URLSearchParams(text));
        assert.ok(parsed.ok, text);
        assert.equal(parsed.half, 7.5);
        assert.equal(parsed.spec.expr, spec.expr);
        assert.equal(serializeComparison(parsed.spec, parsed.half).toString(), text, 'stable on a second pass');
        assert.deepEqual(parsed.spec.operands.map(o => [o.model, o.fieldId, o.run]), spec.operands.map(o => [o.model, o.fieldId, o.run]));
    }
});

test('presets carry parameters, not expression text; a blend carries its expression', () => {
    const a = operand('a', 'hrrr'), b = operand('b', 'rrfs');
    assert.equal(serializeComparison(diffSpec([a, b])).has('x'), false);
    assert.equal(serializeComparison(blendSpec([a, b], [1, 1], true)).get('cmp'), 'x');
});

test('hostile or stale comparison parameters never throw and fall back to a usable panel', () => {
    const cases = [
        'cmp=nonsense', 'cmp=diff', 'cmp=diff&a=hrrr.mean.NOPE.latest&b=rrfs.mean.HRRR_TMP_2M.latest',
        'cmp=x&a=hrrr.mean.HRRR_TMP_2M.latest&b=rrfs.mean.HRRR_TMP_2M.latest&x=constructor', `cmp=x&a=hrrr.mean.HRRR_TMP_2M.latest&b=rrfs.mean.HRRR_TMP_2M.latest&x=${'a+'.repeat(400)}a`,
        'cmp=x&a=hrrr.mean.HRRR_TMP_2M.latest&b=rrfs.mean.HRRR_TMP_2M.latest&x=process', 'cmp=diff&a=zzz.mean.HRRR_TMP_2M.latest&b=hrrr.mean.HRRR_TMP_2M.latest',
    ];
    for (const text of cases) {
        const query = new URLSearchParams({ layout: '2', panel2: text });
        const result = parseComparison(query, base);
        assert.equal(isComparisonPanel(result.panels[1]), false, text);
        assert.ok(result.notes.some(n => n.startsWith('Panel 2:')), text);
    }
    const good = parseComparison(new URLSearchParams({ layout: '2', panel2: serializeComparison(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')])).toString() }), base);
    assert.equal(isComparisonPanel(good.panels[1]), true);
    const stale = parseComparison(new URLSearchParams({ layout: '2', panel2: 'cmp=diff&a=hrrr.mean.HRRR_TMP_2M.latest&b=hrrr.mean.HRRR_TMP_2M.-0h' }), base);
    assert.equal(isComparisonPanel(stale.panels[1]), true, 'a bad run token keeps the panel and uses the latest run');
    assert.ok(stale.notes.some(n => /not a HRRR run/.test(n)));
});

test('a layout without a derived panel serializes exactly as before', () => {
    const panels = [first, { ...first, field: 'HRRR_DPT_2M' }];
    const query = comparisonParams(base, 2, panels, 1, INIT);
    assert.ok(![...query.keys()].some(k => k === 'cmp') && !query.get('panel1').includes('cmp'));
    assert.equal(query.get('panel2'), serializeViewerParams({ ...panels[1], leadMinutes: null, view: null }).toString());
    assert.equal(comparisonParams(base, 1, panels, 0, INIT).toString(), serializeViewerParams(base).toString());
});

test('a derived panel survives the link, and the top-level link stays a plain selection', () => {
    const panel = makeComparisonPanel(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]));
    const query = comparisonParams(base, 2, [first, panel], 1, INIT);
    const again = parseComparison(new URLSearchParams(query.toString()), base);
    assert.equal(isComparisonPanel(again.panels[1]), true);
    assert.equal(again.panels[1].compare.expr, 'a - b');
    assert.equal(again.panels[1].field, panel.field, 'same spec, same field id');
    assert.deepEqual(plainPanel(panel).model, 'hrrr');
});

test('start presets open one screen; the first model, the second and a free screen wait behind it', () => {
    const two = comparePreset(first, 'difference');
    assert.equal(two.layout, 1);
    assert.equal(two.panels.length, 4);
    assert.equal(two.active, 0);
    assert.equal(isComparisonPanel(two.panels[0]), true);
    assert.equal(two.panels[1].model, 'hrrr', 'screen 2 is the first model');
    assert.notEqual(two.panels[2].model, 'hrrr', 'screen 3 is the second model');
    assert.equal(isComparisonPanel(two.panels[3]), false, 'screen 4 is a plain screen the person sets');
    const run = comparePreset(first, 'run');
    assert.equal(run.layout, 1);
    assert.equal(describeSpec(run.panels[0].compare).kind, 'run');
    assert.equal(run.panels[1].model, 'hrrr');
    assert.equal(describeSpec(comparePreset(first, 'blend').panels[0].compare).kind, 'blend');
    assert.equal(modeOf(comparePreset(first, 'formula').panels[0].compare), 'formula');
});

test('linked screens follow the operands, and an earlier run shows the run it resolved to', () => {
    const spec = runDeltaSpec(operandFrom('a', first), 6);
    const [a, b] = linkedPanels(spec, { a: { initMs: INIT }, b: { initMs: INIT - 6 * 3600000 } });
    assert.equal(a.run, 'latest');
    assert.equal(b.run, INIT - 6 * 3600000);
    assert.equal(linkedPanels(spec, {})[1].run, 'latest', 'until the run is known');
    const swapped = linkedPanels(withOperand(spec, { ...spec.operands[0], model: 'rrfs' }), {});
    assert.equal(swapped[0].model, 'rrfs');
});

test('modes rebuild the expression from the same operands and keep the time policy', () => {
    const spec = { ...diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]), time: 'hold' };
    assert.equal(specForMode(spec, 'blend').time, 'hold');
    assert.equal(describeSpec(specForMode(spec, 'blend')).kind, 'blend');
    assert.equal(describeSpec(specForMode(spec, 'run')).kind, 'run');
    const blend = withBlend(spec, spec.operands, [75, 25], false);
    const described = describeSpec(blend);
    assert.equal(described.renormalize, false);
    assert.deepEqual(described.weights.map(w => Math.round(w * 100)), [75, 25]);
});

test('run offsets are only those that land on a cycle the model runs', () => {
    assert.deepEqual(offsetChoices('hrrr').map(c => c.hours), [1, 6, 12, 24]);
    const gfs = offsetChoices('gfs').map(c => c.hours);
    assert.equal(gfs[0], 6);
    assert.ok(!offsetChoices('ecmwf-ifs-ens').some(c => c.hours === 7));
});

test('the derived field is registered, unknown ids are still null, and a temperature difference never adds 32', () => {
    assert.equal(getModelField('cmp~nothing'), null);
    const { def } = registerComparison(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]));
    assert.equal(getModelField(def.id), def);
    assert.equal(def.derived.valueKind, 'delta');
    assert.equal(modelDisplayValue(def, { tempUnit: 'F', windSpeedUnit: 'm/s' })(10), 18);
    assert.equal(modelDisplayValue(def, { tempUnit: 'C', windSpeedUnit: 'm/s' })(10), 10);
    const plain = getModelField(T2M);
    assert.equal(modelDisplayValue(plain, { tempUnit: 'F', windSpeedUnit: 'm/s' })(0), 32, 'an absolute field still does');
});

test('the difference colormap is bundled, symmetric about zero, and follows a chosen range', () => {
    const ramp = colormaps.find(c => c.name === 'Model_Difference');
    assert.ok(ramp);
    assert.deepEqual(ramp.range, [-1, 1]);
    const { def } = registerComparison(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]));
    const resolved = resolveModelColormap(def, colormaps, { tempUnit: 'C', windSpeedUnit: 'm/s' });
    assert.equal(resolved.stored.range[0], -resolved.stored.range[1]);
    assert.ok(resolved.floor < 0, 'negative differences are data');
    assert.equal(resolved.fallback, false);
    const { def: tight } = registerComparison(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]), 2);
    assert.notEqual(tight.id, def.id, 'a different range is a different field');
    assert.deepEqual(resolveModelColormap(tight, colormaps, { tempUnit: 'C', windSpeedUnit: 'm/s' }).stored.range, [-2, 2]);
    const f = resolveModelColormap(tight, colormaps, { tempUnit: 'F', windSpeedUnit: 'm/s' }).display;
    assert.deepEqual(f.range, [-3.6, 3.6]);
    const absolute = resolveModelColormap(getModelField(T2M), colormaps, { tempUnit: 'C', windSpeedUnit: 'm/s' });
    assert.notEqual(absolute.stored.type, 'Model_Difference', 'ordinary fields are unchanged');
});

const steps = (model, hours, published = true) => hours.map(h => ({ minutes: h * 60, validMs: INIT + h * HOUR, published }));
test('exact keeps the intersection, hold and interpolate widen it, and the bar marks the rest', () => {
    const spec = diffSpec([operand('a', 'hrrr'), operand('b', 'gfs')]);
    const runs = { a: { initMs: INIT, published: 49 }, b: { initMs: INIT, published: 20 } };
    const exact = alignedCatalog(spec, runs);
    assert.ok(exact.steps.length > 0);
    assert.ok(exact.steps.every(s => s.alignment === 'native'));
    const hold = alignedCatalog({ ...spec, time: 'hold' }, runs);
    assert.ok(hold.steps.length >= exact.steps.length);
    assert.ok(alignedCatalog({ ...spec, time: 'interpolate' }, runs).steps.length >= exact.steps.length);
    assert.deepEqual([...alignmentMarks([exact.steps])], []);
    assert.equal(alignedCatalog(spec, { a: runs.a }).steps.length, 0, 'waiting for a run is not an error');
    const none = alignedCatalog(spec, { a: runs.a, b: { initMs: INIT, published: 0 } });
    assert.match(none.reason, /no published forecast step/);
    void steps;
});

test('an empty intersection says why and what to try', () => {
    const spec = diffSpec([operand('a', 'hrrr', { run: { kind: 'pin', initMs: INIT } }), operand('b', 'hrrr', { run: { kind: 'pin', initMs: INIT + 40 * HOUR } })]);
    const result = alignedCatalog(spec, { a: { initMs: INIT, published: 5 }, b: { initMs: INIT + 40 * HOUR, published: 5 } });
    assert.equal(result.steps.length, 0);
    assert.match(result.reason, /no valid time in common.*Hold or interpolate/);
});

test('playback: deterministic pairs warn once, ensembles and interpolation are off, plain layouts are untouched', () => {
    const det = makeComparisonPanel(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]));
    const ens = makeComparisonPanel(diffSpec([operand('a', 'hrrr'), operand('b', 'gefs')]));
    const interp = makeComparisonPanel({ ...diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')]), time: 'interpolate' });
    assert.equal(comparePlayback([first, first], false), 'allowed');
    assert.equal(comparePlayback([first, det], false), 'warn');
    assert.equal(comparePlayback([first, det], true), 'allowed');
    assert.deepEqual(comparePlayback([first, ens], true), { disabled: PLAYBACK_OFF_REASON });
    assert.deepEqual(comparePlayback([det, interp], true), { disabled: PLAYBACK_OFF_REASON }, 'one heavy panel blocks the layout');
    assert.equal(isDeterministicComparison(det.compare), true);
    assert.equal(estimateCompareCost(det.compare), 2);
});

test('member reads in a comparison are held to the preset budget', () => {
    const a = operand('a', 'ecmwf-ifs-ens', { product: 'mean' });
    assert.equal(compareOverBudget(diffSpec([a, operand('b', 'ecmwf-ifs-ens', { product: 'max' })])), true);
    assert.equal(compareOverBudget(diffSpec([operand('a', 'hrrr'), operand('b', 'rrfs')])), false);
    assert.equal(operandFrom('a', { ...first, product: 'exceed' }).product, 'mean', 'an exceedance product without a threshold is not an operand');
});

test('the comparison UI keeps its promises in markup', () => {
    const read = name => readFileSync(new URL(`../src/components/ModelViewer/compare/${name}`, import.meta.url), 'utf8');
    assert.match(read('PlaybackHeadsUp.tsx'), /I understand[\s\S]*I work at NASA/);
    assert.match(read('PlaybackHeadsUp.tsx'), /NASA wifi/);
    assert.match(read('FormulaBox.tsx'), /Experimental/);
    assert.match(read('CompareLauncher.tsx'), /Two models[\s\S]*Run to run[\s\S]*Blend[\s\S]*Formula/);
    assert.match(read('BlendControls.tsx'), /Use what is available[\s\S]*Require every model/);
    const layout = readFileSync(new URL('../src/components/ModelViewer/ModelViewerLayout.tsx', import.meta.url), 'utf8');
    assert.match(layout, /playBlocked=/);
    assert.match(layout, /!isPhone \? <PlaybackHeadsUp|headsUp && !isPhone/);
    const hook = readFileSync(new URL('../src/components/ModelViewer/useModelViewer.ts', import.meta.url), 'utf8');
    assert.match(hook, /'timeline\.play': \(\) => \{ togglePlay\(\); \}/, 'the keyboard goes through the same gate as the button');
    assert.match(hook, /if \(playGate === 'allowed'\)[\s\S]*else if \(playGate === 'warn'\)/);
});

test('comparison adds no keyboard shortcut', () => {
    const keys = VIEWER_SHORTCUTS.map(s => s.keys.join('|'));
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(VIEWER_SHORTCUTS.some(s => /compare/i.test(s.id)), false);
});
