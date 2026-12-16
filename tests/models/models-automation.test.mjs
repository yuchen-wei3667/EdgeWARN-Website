import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXPORT_IMAGE_FORMATS, EXPORT_LIMITS, EXPORT_REGIONS, EXPORT_SIZES } from '../../src/config/models/export.ts';
import { defaultFormat, defaultSettings, formatFits, formatsFor } from '../../src/utils/models/export/settings.ts';
import { planExport } from '../../src/utils/models/export/plan.ts';
import { pickVideoCodec } from '../../src/utils/models/export/encodeVideo.ts';
import { applyLeads, AUTOMATION_PARAMS, parseAutomationParams, toAutomationQuery } from '../../src/utils/models/export/automation.ts';
import { buildGuide, guideExamples } from '../../src/utils/models/export/automationGuide.ts';
import { automationStatus } from '../../src/utils/models/export/automationStatus.ts';
import { isGuideRequest } from '../../src/utils/models/export/guideRequest.ts';
import { makeComparisonPanel } from '../../src/components/ModelViewer/viewerComparison.ts';
import { blendSpec, getDataset } from '@edgewarn/web-utils/models';

const HOUR = 3_600_000;
const INIT = Date.UTC(2026, 10, 4, 12);
const steps = Array.from({ length: 49 }, (_, h) => ({ minutes: h * 60, validMs: INIT + h * HOUR, published: h <= 40 }));
const hrrrField = getDataset('hrrr').defaultField;
const selection = { model: 'hrrr', product: 'mean', run: 'latest', field: hrrrField, showIsobars: false, showBarbs: false };
const base = () => ({ ...defaultSettings({ selection, validMs: INIT + 6 * HOUR, activeCompare: null }), range: { startMs: null, endMs: null, every: 1 } });
const parse = query => parseAutomationParams(new URLSearchParams(query));
const options = { fallbackModel: 'hrrr' };

// ---- planExport ----

test('planExport builds the job spec for a single model', () => {
    const plan = planExport(base(), selection, steps, options);
    assert.equal(plan.reason, null);
    assert.deepEqual(plan.spec.times, [INIT + 6 * HOUR]);
    assert.deepEqual(plan.size, { width: 1920, height: 1080 });
    assert.equal(plan.spec.format, 'png');
    assert.equal(plan.spec.strictFormat, false);
    assert.deepEqual(plan.domain, getDataset('hrrr').capabilities.bounds);
});

test('planExport: blend with overlap and without', () => {
    const operand = (model, id) => ({ id, model, product: 'mean', fieldId: hrrrField, run: { kind: 'latest' } });
    const panel = models => makeComparisonPanel(blendSpec(models.map((m, i) => operand(m, 'ab'[i])), [50, 50], true));
    const overlap = planExport({ ...base(), source: { kind: 'blend' } }, panel(['hrrr', 'hrrr']), steps, options);
    assert.equal(overlap.domainError, null);
    assert.ok(overlap.domain);
    const none = planExport(base(), panel(['hrrr', 'nbm-hi']), steps, options);
    assert.equal(none.domain, null);
    assert.equal(none.reason, 'These models have no area in common.');
    assert.equal(none.spec, null);
});

test('planExport: box region, polar globe, unpublished time and too many frames', () => {
    const box = planExport({ ...base(), region: { kind: 'box', bounds: [-100, 30, -90, 40] } }, selection, steps, options);
    assert.deepEqual(box.bounds, [-100, 30, -90, 40]);
    assert.equal(box.projection, 'mercator');
    const polar = planExport({ ...base(), region: { kind: 'preset', id: 'arctic' } }, selection, steps, options);
    assert.equal(polar.projection, 'globe');
    const late = planExport({ ...base(), validMs: INIT + 45 * HOUR }, selection, steps, options);
    assert.equal(late.spec, null);
    assert.equal(late.reason, 'This forecast step is not published yet.');
    const many = Array.from({ length: 300 }, (_, i) => ({ minutes: i * 60, validMs: INIT + i * HOUR, published: true }));
    const video = planExport({ ...base(), mode: 'video', format: 'mp4', range: { startMs: null, endMs: null, every: 1 } }, selection, many, options);
    assert.equal(video.spec, null);
    assert.match(video.reason, /over the limit of 240/);
    assert.equal(planExport(base(), selection, steps, { ...options, strictFormat: true }).spec.strictFormat, true);
});

// ---- format ----

test('formats fit their mode', () => {
    assert.deepEqual(formatsFor('image'), EXPORT_IMAGE_FORMATS.map(f => f.id));
    assert.equal(defaultFormat('video'), 'mp4');
    assert.equal(formatFits('video', 'png'), false);
    assert.equal(formatFits('image', 'webp'), true);
    assert.deepEqual(EXPORT_IMAGE_FORMATS.map(f => f.ext), ['png', 'jpg', 'webp']);
});

test('pickVideoCodec honours the preferred container, and strict never swaps it', async () => {
    const original = globalThis.VideoEncoder;
    const size = { width: 1920, height: 1080, fps: 6 };
    try {
        globalThis.VideoEncoder = { isConfigSupported: async ({ codec }) => ({ supported: codec.startsWith('vp09') || codec.startsWith('avc1') }) };
        assert.equal((await pickVideoCodec(size)).container, 'mp4');
        assert.equal((await pickVideoCodec(size, { preferred: 'webm' })).container, 'webm');
        globalThis.VideoEncoder = { isConfigSupported: async ({ codec }) => ({ supported: codec.startsWith('vp09') }) };
        assert.equal((await pickVideoCodec(size, { preferred: 'mp4' })).container, 'webm', 'the studio falls back');
        await assert.rejects(pickVideoCodec(size, { preferred: 'mp4', strict: true }), { message: 'This browser cannot encode MP4. Try format=webm.' });
        assert.equal((await pickVideoCodec(size, { preferred: 'webm', strict: true })).container, 'webm');
    } finally {
        if (original) globalThis.VideoEncoder = original; else delete globalThis.VideoEncoder;
    }
});

// ---- the link ----

test('parseAutomationParams reads the friendly keys', () => {
    const r = parse('mode=video&format=webm&model=hrrr&field=' + hrrrField + '&fhFrom=2&fhTo=12&every=2&fps=8&region=northeast&size=portrait&download=1&autostart=0&storm=14l');
    assert.deepEqual(r.issues, []);
    assert.equal(r.settings.mode, 'video');
    assert.equal(r.settings.format, 'webm');
    assert.deepEqual(r.settings.source.selection.model, 'hrrr');
    assert.deepEqual(r.leads, { at: null, from: 120, to: 720 });
    assert.equal(r.settings.range.every, 2);
    assert.equal(r.settings.fps, 8);
    assert.deepEqual(r.settings.region, { kind: 'preset', id: 'northeast' });
    assert.equal(r.settings.sizeId, 'portrait');
    assert.equal(r.download, true);
    assert.equal(r.autostart, false);
    assert.equal(r.storm, '14l');
    const image = parse('mode=image&model=hrrr&fh=6&t=1793797200000&region=box&box=-100,30,-90,40');
    assert.deepEqual(image.issues, []);
    assert.equal(image.leads.at, 360);
    assert.equal(image.settings.validMs, 1793797200000);
    assert.deepEqual(image.settings.region, { kind: 'box', bounds: [-100, 30, -90, 40] });
});

test('parseAutomationParams lists every problem and ignores unknown keys', () => {
    const r = parse('size=huge&fps=99&mode=film&every=0&region=mars&format=png&src=active&storm=x&download=2&nonsense=1&model=nope');
    assert.ok(r.issues.includes("Unknown size 'huge'. Use landscape, portrait, story or square."));
    assert.ok(r.issues.some(i => i.startsWith("Unknown fps '99'")));
    assert.ok(r.issues.some(i => i.startsWith("Unknown mode 'film'")));
    assert.ok(r.issues.some(i => i.startsWith("every '0'")));
    assert.ok(r.issues.some(i => i.startsWith("Unknown region 'mars'")));
    assert.ok(r.issues.some(i => i.includes('no Compare state')));
    assert.ok(r.issues.some(i => i.startsWith("storm 'x'")));
    assert.ok(r.issues.some(i => i.startsWith("download '2'")));
    assert.ok(!r.issues.some(i => i.includes('nonsense')));
    assert.ok(parse('mode=image&format=mp4').issues.some(i => i.includes('does not fit mode image')));
    assert.ok(parse('src=blend').issues.length > 0);
    assert.ok(parse('region=box&box=1,2,3').issues.length > 0);
    assert.ok(parse('model=nope').issues.some(i => i.includes('Unknown model')));
    assert.deepEqual(parse('').issues, []);
});

test('applyLeads settles forecast hours into valid times', () => {
    const image = parse('mode=image&fh=6');
    assert.equal(applyLeads(image.settings, image.leads, steps).settings.validMs, INIT + 6 * HOUR);
    assert.match(applyLeads(image.settings, { ...image.leads, at: 45 * 60 }, steps).error, /No published forecast step at hour 45/);
    assert.equal(applyLeads(parse('mode=image').settings, parse('mode=image').leads, steps).settings.validMs, INIT, 'no time: the first published step');
    assert.match(applyLeads({ ...image.settings, validMs: 5 }, { at: null, from: null, to: null }, steps).error, /No forecast step at/);
    const video = parse('mode=video&fhFrom=2&fhTo=100');
    const out = applyLeads(video.settings, video.leads, steps).settings.range;
    assert.equal(out.startMs, INIT + 2 * HOUR);
    assert.equal(out.endMs, INIT + 40 * HOUR, 'the last published step at or before the hour');
});

test('automation links round trip through the parser', () => {
    const cases = [
        { ...base(), format: 'jpeg', region: { kind: 'preset', id: 'conus' }, sizeId: 'square' },
        { ...base(), mode: 'video', format: 'webm', validMs: null, range: { startMs: INIT, endMs: INIT + 6 * HOUR, every: 3 }, fps: 12, region: { kind: 'box', bounds: [-100, 30, -90, 40] }, sizeId: 'story' },
        { ...base(), source: { kind: 'blend', operands: [{ model: 'hrrr', product: 'mean', fieldId: hrrrField, run: { kind: 'latest' } }, { model: 'hrrr', product: 'mean', fieldId: hrrrField, run: { kind: 'latest' } }], weights: [70, 30], renormalize: false } },
    ];
    for (const settings of cases) {
        const query = toAutomationQuery(settings);
        const parsed = parse(query);
        assert.deepEqual(parsed.issues, [], query);
        assert.deepEqual(parsed.settings, settings, query);
        assert.equal(parsed.download, true);
    }
    assert.equal(toAutomationQuery({ ...base(), source: { kind: 'active' } }), null);
    assert.equal(parse(toAutomationQuery(base(), { storm: '14l', download: false })).download, false);
});

// ---- the guide ----

test('the guide lists every key, matches the config, and its examples parse', () => {
    const guide = buildGuide('https://example.test');
    assert.deepEqual(JSON.parse(JSON.stringify(guide)), JSON.parse(JSON.stringify(guide)));
    const keys = new Set(guide.params.map(p => p.key));
    for (const key of ['mode', 'format', 'src', 'model', 'fh', 't', 'from', 'to', 'fhFrom', 'fhTo', 'every', 'fps', 'region', 'box', 'size', 'download', 'autostart', 'help', 'storm', 'blend', 'w', 'norm']) assert.ok(keys.has(key), key);
    assert.equal(AUTOMATION_PARAMS.length, keys.size);
    assert.deepEqual(guide.sizes.map(s => s.id), EXPORT_SIZES.map(s => s.id));
    assert.deepEqual(guide.regions.map(r => r.id), EXPORT_REGIONS.map(r => r.id));
    assert.equal(guide.limits.maxFrames, EXPORT_LIMITS.maxFrames);
    assert.ok(guide.examples.length > 0);
    for (const { query } of guideExamples()) assert.deepEqual(parse(query).issues, [], query);
    for (const { url } of guide.examples) assert.ok(url.startsWith('https://example.test/automation/models?'));
    const one = buildGuide('https://example.test', 'hrrr');
    assert.deepEqual(one.models.map(m => m.id), ['hrrr']);
    assert.ok(Array.isArray(one.models[0].fields.mean) || Object.keys(one.models[0].fields).length > 0);
});

test('isGuideRequest: no arguments or help=1 only', () => {
    for (const search of ['', '?', '?help=1', '?mode=image&help=1']) assert.equal(isGuideRequest(search), true, search);
    for (const search of ['?mode=image', '?unknown=1', '?help=0']) assert.equal(isGuideRequest(search), false, search);
});

test('the proxy runs on one path only', () => {
    const source = readFileSync(new URL('../../src/proxy.ts', import.meta.url), 'utf8');
    assert.match(source, /matcher: '\/automation\/models' \}/);
});

// ---- page status ----

test('automationStatus maps the run onto the attributes scripts read', () => {
    const idle = { issues: [], reason: null, waiting: false, autostart: false, jobState: null, running: false, hasResult: false };
    assert.equal(automationStatus(idle).status, 'idle');
    assert.equal(automationStatus({ ...idle, autostart: true }).status, 'running');
    assert.deepEqual(automationStatus({ ...idle, issues: ['a', 'b'] }), { status: 'error', progress: 0, error: 'a b' });
    assert.equal(automationStatus({ ...idle, reason: 'No area', waiting: false }).status, 'error');
    assert.equal(automationStatus({ ...idle, reason: 'Finding the run…', waiting: true, autostart: true }).status, 'running');
    assert.equal(automationStatus({ ...idle, hasResult: true }).status, 'done');
    const state = { phase: 'error', times: [1], index: 0, error: 'Frame missing' };
    assert.deepEqual(automationStatus({ ...idle, jobState: state }), { status: 'error', progress: 0, error: 'Frame missing' });
    assert.equal(automationStatus({ ...idle, jobState: { ...state, phase: 'cancelled', error: null } }).status, 'cancelled');
    assert.equal(automationStatus({ ...idle, jobState: { ...state, phase: 'drawing', error: null }, running: true }).status, 'running');
});
