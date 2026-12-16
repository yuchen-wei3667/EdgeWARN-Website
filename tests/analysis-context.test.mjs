import test from 'node:test';
import assert from 'node:assert/strict';
import { analysisContextParams, parseAnalysisContext } from '../src/utils/analysisContext.ts';

const query = (text) => new URLSearchParams(text);
const parse = (text) => parseAnalysisContext(query(text));

const FULL = 'lat=35.208&lon=-97.407&model=hrrr&run=2026102906&valid=2026102912&sm=rm&cmp=gfs,rrfs&from=map&field=HRRR_SBCAPE';

test('a full link parses with no notes', () => {
    const { ctx, notes } = parse(FULL);
    assert.deepEqual(notes, []);
    assert.deepEqual(ctx, {
        v: 1, lat: 35.208, lon: -97.407, model: 'hrrr', run: Date.UTC(2026, 9, 29, 6), validMs: Date.UTC(2026, 9, 29, 12),
        field: 'HRRR_SBCAPE', stormMotion: { kind: 'bunkers-right' }, compare: ['gfs', 'rrfs'], from: 'map',
    });
});

test('the minimum link is a point and a model, and the rest take their defaults', () => {
    const { ctx, notes } = parse('lat=40&lon=-100&model=gfs');
    assert.deepEqual(notes, []);
    assert.deepEqual(ctx, { v: 1, lat: 40, lon: -100, model: 'gfs', run: 'latest', validMs: null });
});

test('round trip: parse(serialise(ctx)) is the context, and serialising leaves out the defaults', () => {
    const { ctx } = parse(FULL);
    const params = analysisContextParams(ctx);
    assert.equal(params.toString(), 'lat=35.208&lon=-97.407&model=hrrr&run=2026102906&valid=2026102912&sm=rm&cmp=gfs%2Crrfs&from=map&field=HRRR_SBCAPE');
    assert.deepEqual(parseAnalysisContext(params).ctx, ctx);
    const bare = { v: 1, lat: 40, lon: -100, model: 'gfs', run: 'latest', validMs: null };
    assert.equal(analysisContextParams(bare).toString(), 'lat=40.000&lon=-100.000&model=gfs');
    assert.deepEqual(parseAnalysisContext(analysisContextParams(bare)).ctx, bare);
});

test('valid time: an hour, or an hour and minutes for a 15-minute step', () => {
    assert.equal(parse('lat=1&lon=1&model=hrrr&valid=202610291215').ctx.validMs, Date.UTC(2026, 9, 29, 12, 15));
    const ctx = parse('lat=1&lon=1&model=hrrr&valid=202610291215').ctx;
    assert.equal(analysisContextParams(ctx).get('valid'), '202610291215');
    assert.equal(analysisContextParams({ ...ctx, validMs: Date.UTC(2026, 9, 29, 12) }).get('valid'), '2026102912');
});

test('storm motion: rm, lm, mw and direction/speed all round trip; anything else is dropped with a note', () => {
    for (const [code, want] of [['rm', { kind: 'bunkers-right' }], ['lm', { kind: 'bunkers-left' }], ['mw', { kind: 'mean-wind' }], ['240/12.5', { kind: 'user', dirDeg: 240, speedMs: 12.5 }]]) {
        const { ctx, notes } = parse(`lat=1&lon=1&model=hrrr&sm=${encodeURIComponent(code)}`);
        assert.deepEqual(notes, [], code);
        assert.deepEqual(ctx.stormMotion, want, code);
        assert.equal(analysisContextParams(ctx).get('sm'), code);
    }
    assert.deepEqual(parse('lat=1&lon=1&model=hrrr&sm=360/10').ctx.stormMotion, { kind: 'user', dirDeg: 0, speedMs: 10 }, '360 is north');
    for (const bad of ['xx', '240', '400/10', '240/500', '-10/5', '240/', 'RM']) {
        const { ctx, notes } = parse(`lat=1&lon=1&model=hrrr&sm=${encodeURIComponent(bad)}`);
        assert.equal(ctx.stormMotion, undefined, bad);
        assert.match(notes.join('\n'), /is not a storm motion/, bad);
    }
});

test('cmp: at most three, no repeats, never the primary model; ids that are not ids are dropped with a note', () => {
    const { ctx, notes } = parse('lat=1&lon=1&model=hrrr&cmp=gfs,hrrr,rrfs,gfs,aigfs,ecmwf-ifs');
    assert.deepEqual(ctx.compare, ['gfs', 'rrfs', 'aigfs']);
    assert.match(notes.join('\n'), /Only 3 models can be compared/);
    const bad = parse('lat=1&lon=1&model=hrrr&cmp=gfs,../x');
    assert.deepEqual(bad.ctx.compare, ['gfs']);
    assert.match(bad.notes.join('\n'), /"\.\.\/x" is not a model id to compare/);
    assert.equal(parse('lat=1&lon=1&model=hrrr&cmp=').ctx.compare, undefined);
});

test('coordinates are clamped with a note, and without a usable point there is no context', () => {
    const clamped = parse('lat=95&lon=-200&model=hrrr');
    assert.equal(clamped.ctx.lat, 90);
    assert.equal(clamped.ctx.lon, -180);
    assert.equal(clamped.notes.length, 2);
    for (const text of ['lon=1&model=hrrr', 'lat=x&lon=1&model=hrrr', 'lat=1&lon=&model=hrrr', 'lat=1&lon=1', 'lat=1&lon=1&model=HRRR%20X']) {
        const { ctx, notes } = parse(text);
        assert.equal(ctx, null, text);
        assert.ok(notes.length > 0, text);
    }
});

test('every bad optional parameter gives a note and leaves the default', () => {
    const cases = [
        ['run=2026', /"2026" is not a run time/, (c) => c.run === 'latest'],
        ['run=2026133306', /is not a run time/, (c) => c.run === 'latest'],
        ['valid=soon', /"soon" is not a valid time/, (c) => c.validMs === null],
        ['valid=2026102912600', /is not a valid time/, (c) => c.validMs === null],
        ['valid=202610291299', /is not a valid time/, (c) => c.validMs === null],
        ['from=nowhere', /is not a place a link comes from/, (c) => c.from === undefined],
        ['field=a%20b', /is not a field id/, (c) => c.field === undefined],
    ];
    for (const [extra, note, holds] of cases) {
        const { ctx, notes } = parse(`lat=1&lon=1&model=hrrr&${extra}`);
        assert.match(notes.join('\n'), note, extra);
        assert.ok(holds(ctx), extra);
    }
});

test('an unknown model id is kept as text for the consumer to reject', () => {
    const { ctx, notes } = parse('lat=1&lon=1&model=made-up-9');
    assert.deepEqual(notes, []);
    assert.equal(ctx.model, 'made-up-9');
    assert.equal(parse('lat=1&lon=1&model=HRRR').ctx.model, 'hrrr', 'case is folded');
});
