import test from 'node:test';
import assert from 'node:assert/strict';
import { EnsembleReducer, parseThreshold, thresholdKey } from '@edgewarn/web-utils/models';
import { fromHalf, HALF_NAN, toHalf } from '@edgewarn/web-utils/grib2';
import { modelFrameId } from '../../src/utils/models/protocol.ts';
import { memberIds } from '@edgewarn/web-utils/models';
import { computedStatOf } from '../../src/utils/models/jobRunner.ts';
import { validateConfigs } from '@edgewarn/web-utils/models';
import { MODEL_CONFIGS } from '@edgewarn/web-utils/models';

const half = (values) => Uint16Array.from(values, (v) => (Number.isNaN(v) ? HALF_NAN : toHalf(v)));
const reduce = (stat, members, threshold) => {
    const r = new EnsembleReducer(members[0].length, stat, threshold);
    for (const m of members) r.add(half(m));
    return Array.from(r.result(), fromHalf);
};
const MEMBERS = [[1, 2, NaN, NaN], [3, 2, 5, NaN], [5, 2, 7, NaN]];

test('mean, sd, min, max skip missing members per cell', () => {
    assert.deepEqual(reduce('mean', MEMBERS).slice(0, 3), [3, 2, 6]);
    const sd = reduce('sd', MEMBERS);
    assert.equal(sd[0], 2);
    assert.equal(sd[1], 0);
    assert.ok(Math.abs(sd[2] - Math.SQRT2 * 1) < 0.01);
    assert.deepEqual(reduce('min', MEMBERS).slice(0, 3), [1, 2, 5]);
    assert.deepEqual(reduce('max', MEMBERS).slice(0, 3), [5, 2, 7]);
});

test('a cell no member covers stays missing', () => {
    for (const stat of ['mean', 'sd', 'min', 'max']) assert.ok(Number.isNaN(reduce(stat, MEMBERS)[3]), stat);
});

test('sd of a single valid member is missing', () => {
    assert.ok(Number.isNaN(reduce('sd', [[4], [NaN]])[0]));
});

test('exceedance is the percent of valid members past the threshold', () => {
    assert.deepEqual(reduce('exceed', MEMBERS, { op: '>', value: 2 }).slice(0, 3), [200 / 3, 0, 100].map((v) => fromHalf(toHalf(v))));
    assert.deepEqual(reduce('exceed', MEMBERS, { op: '<', value: 2.5 }).slice(0, 3), [100 / 3, 100, 0].map((v) => fromHalf(toHalf(v))));
});

test('reducer matches a float64 reference on random fields', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const members = Array.from({ length: 9 }, () => Array.from({ length: 50 }, () => (rnd() < 0.1 ? NaN : fromHalf(toHalf(rnd() * 40 - 10)))));
    const got = reduce('mean', members);
    const sd = reduce('sd', members);
    for (let i = 0; i < 50; i++) {
        const v = members.map((m) => m[i]).filter((x) => !Number.isNaN(x));
        const mean = v.reduce((a, b) => a + b, 0) / v.length;
        assert.ok(Math.abs(got[i] - mean) <= Math.abs(mean) * 2 ** -10 + 2 ** -10, `mean ${i}`);
        const ref = v.length > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1)) : NaN;
        if (Number.isNaN(ref)) assert.ok(Number.isNaN(sd[i]));
        else assert.ok(Math.abs(sd[i] - ref) <= ref * 2 ** -10 + 2 ** -10, `sd ${i}`);
    }
});

test('exceed needs a threshold and the size must match', () => {
    assert.throws(() => new EnsembleReducer(2, 'exceed'));
    assert.throws(() => new EnsembleReducer(2, 'mean').add(new Uint16Array(3)));
});

test('threshold text round-trips', () => {
    assert.deepEqual(parseThreshold('gt35.5'), { op: '>', value: 35.5 });
    assert.deepEqual(parseThreshold('lt-5'), { op: '<', value: -5 });
    assert.equal(thresholdKey({ op: '>', value: 35.5 }), 'gt35.5');
    assert.equal(parseThreshold('bad'), null);
});

test('frame ids gain a member or threshold only when set', () => {
    const ref = { model: 'refs', product: 'mean', fieldId: 'F', initMs: 1, minutes: 60 };
    assert.equal(modelFrameId(ref), 'refs|F|1|60|mean');
    assert.equal(modelFrameId({ ...ref, product: 'member', member: 0 }), 'refs|F|1|60|member|m0');
    assert.equal(modelFrameId({ ...ref, product: 'exceed', threshold: { op: '>', value: 35 } }), 'refs|F|1|60|exceed|tgt35');
    assert.notEqual(modelFrameId({ ...ref, member: 1 }), modelFrameId({ ...ref, member: 2 }));
});

test('member ids include the control only when it exists', () => {
    assert.deepEqual(memberIds({ perturbed: 3, control: true, addressing: 'file', stats: 'computed' }), [0, 1, 2, 3]);
    assert.deepEqual(memberIds({ perturbed: 2, control: false, addressing: 'file', stats: 'computed' }), [1, 2]);
});

test('computed statistics follow the dataset, not the product name alone', () => {
    const computed = { ensemble: { stats: 'computed' } };
    const files = { ensemble: { stats: 'files' } };
    assert.equal(computedStatOf(computed, 'mean'), 'mean');
    assert.equal(computedStatOf(computed, 'sprd'), 'sd');
    assert.equal(computedStatOf(files, 'mean'), 'mean', 'published files also have a member fallback');
    assert.equal(computedStatOf(files, 'exceed'), 'exceed');
    assert.equal(computedStatOf({}, 'mean'), null);
    assert.equal(computedStatOf(computed, 'member'), null);
});

test('ensemble config rules reject a clone for each rule', () => {
    const base = MODEL_CONFIGS.find((c) => c.id === 'refs');
    const clone = (over) => validateConfigs([{ ...base, ...over }]).filter((p) => /ensemble/.test(p));
    assert.deepEqual(clone({ ensemble: { perturbed: 3, control: true, addressing: 'file', stats: 'files' } }).length, 1); // url does not vary by member
    assert.ok(clone({ ensemble: { perturbed: 0, control: true, addressing: 'file', stats: 'files' } }).some((p) => /perturbed/.test(p)));
    assert.ok(clone({ ensemble: { perturbed: 3, control: true, addressing: 'index', stats: 'files' } }).some((p) => /ecmwf/.test(p)));
    assert.ok(clone({ about: { ...base.about, category: 'ai', attribution: '' } }).some((p) => /AI model/.test(p)) || validateConfigs([{ ...base, about: { ...base.about, category: 'ai', attribution: '' } }]).some((p) => /AI model/.test(p)));
});

test('viewer URL carries member and threshold, dropping bad values with a note', async () => {
    const { parseViewerParams, serializeViewerParams } = await import('../../src/utils/models/viewerParams.ts');
    const q = (s) => new URLSearchParams(s);
    const ok = parseViewerParams(q('model=gefs&product=exceed&member=7&threshold=gt35.5'));
    assert.equal(ok.ok, true);
    assert.equal(ok.state.member, 7);
    assert.deepEqual(ok.state.threshold, { op: '>', value: 35.5 });
    assert.equal(serializeViewerParams(ok.state).get('threshold'), 'gt35.5');
    assert.equal(serializeViewerParams(ok.state).get('member'), null, 'a member means nothing to the exceedance product');
    const single = parseViewerParams(q('model=gefs&product=member&member=7'));
    assert.equal(serializeViewerParams(single.state).get('member'), '7');
    assert.equal(serializeViewerParams(single.state).get('threshold'), null);
    const bad = parseViewerParams(q('model=gefs&member=31&threshold=nope'));
    assert.equal(bad.state.member, undefined);
    assert.equal(bad.state.threshold, undefined);
    assert.equal(bad.notes.length, 2);
    assert.equal(parseViewerParams(q('model=ecmwf-ifs-ens&member=0')).state.member, undefined, 'IFS ENS has no control');
    assert.equal(parseViewerParams(q('model=gfs&member=1')).notes.length, 1);
});
