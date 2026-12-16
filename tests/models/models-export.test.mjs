import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPORT_LIMITS, EXPORT_REGIONS, EXPORT_SIZES } from '../../src/config/models/export.ts';
import { exportProjection, projectionReason, exportCamera, aspectBox, intersectBounds, extendsPastDomain, regionBounds, regionCenter, lonSpan } from '../../src/utils/models/export/projection.ts';
import { defaultSettings, exportTimes, toPanelEntry } from '../../src/utils/models/export/settings.ts';
import { burnInInsets, burnInText, composeFrame, exportFileName, timeText } from '../../src/utils/models/export/compose.ts';
import { exportJobReducer, jobProgress, jobProgressText, startExportJob } from '../../src/utils/models/export/job.ts';
import { frameTimestamp, NO_VIDEO_ENCODER, pickVideoCodec } from '../../src/utils/models/export/encodeVideo.ts';
import { getColormapGradientStyle } from '../../src/components/UI/DataDisplay/colormapLegendUtils.ts';
import { colormapStops } from '@edgewarn/web-utils/colormap';
import { isComparisonPanel, makeComparisonPanel } from '../../src/components/ModelViewer/viewerComparison.ts';
import { blendSpec, diffSpec, getDataset } from '@edgewarn/web-utils/models';

const region = id => EXPORT_REGIONS.find(r => r.id === id).bounds;
const HOUR = 3_600_000;
const INIT = Date.UTC(2026, 10, 4, 12);
const steps = Array.from({ length: 49 }, (_, h) => ({ minutes: h * 60, validMs: INIT + h * HOUR, published: h <= 40 }));
const hrrrField = getDataset('hrrr').defaultField;
const selection = { model: 'hrrr', product: 'mean', run: 'latest', field: hrrrField, showIsobars: false, showBarbs: false };
const operand = (model, id) => ({ id, model, product: 'mean', fieldId: hrrrField, run: { kind: 'latest' } });

test('projection is Mercator for mid-latitude regions and globe for polar or wide ones', () => {
    assert.equal(exportProjection(region('conus')), 'mercator');
    assert.equal(exportProjection(region('southeast')), 'mercator');
    assert.equal(exportProjection(region('north-atlantic')), 'mercator');
    assert.equal(exportProjection(region('alaska')), 'globe');
    assert.equal(exportProjection(region('arctic')), 'globe');
    assert.equal(exportProjection(region('antarctica')), 'globe');
    assert.equal(exportProjection([-100, 0, 100, 40]), 'globe', 'a 200° span');
    assert.equal(lonSpan([170, 10, -170, 40]), 20, 'antimeridian span measured the short way');
    assert.equal(exportProjection([170, 10, -170, 40]), 'mercator');
    assert.equal(projectionReason(region('conus')), 'Mercator (auto)');
    assert.equal(projectionReason(region('alaska')), 'Globe (auto) · region reaches 72°N');
    assert.equal(projectionReason(region('antarctica')), 'Globe (auto) · region reaches 90°S');
    assert.equal(projectionReason([-100, 0, 100, 40]), 'Globe (auto) · region spans 200° of longitude');
});

test('camera: Mercator unwraps the antimeridian; globe centres caps on the pole and fits the output', () => {
    assert.deepEqual(exportCamera([170, 10, -170, 40], 'mercator', EXPORT_SIZES[0]), { kind: 'bounds', bounds: [[170, 10], [190, 40]] });
    assert.deepEqual(regionCenter(region('arctic')), [0, 90]);
    assert.deepEqual(regionCenter(region('antarctica')), [0, -90]);
    const arctic = exportCamera(region('arctic'), 'globe', EXPORT_SIZES[0]);
    assert.equal(arctic.kind, 'center');
    assert.ok(arctic.zoom > 0 && arctic.zoom < 4, `arctic zoom ${arctic.zoom}`);
    const alaska = exportCamera(region('alaska'), 'globe', EXPORT_SIZES[0]);
    assert.ok(alaska.zoom > arctic.zoom, 'a smaller region zooms further in');
    // A taller output fits the same region at no greater zoom than a wide one only when the region is wide.
    assert.ok(exportCamera(region('alaska'), 'globe', EXPORT_SIZES[2]).zoom < alaska.zoom);
});

test('region bounds, domain intersection and the past-domain note', () => {
    const domain = [-134, 21, -60, 53];
    assert.deepEqual(regionBounds({ kind: 'model-domain' }, domain), domain);
    assert.deepEqual(regionBounds({ kind: 'preset', id: 'conus' }, domain), region('conus'));
    assert.deepEqual(regionBounds({ kind: 'box', bounds: [1, 2, 3, 4] }, domain), [1, 2, 3, 4]);
    assert.deepEqual(intersectBounds([[-180, -90, 180, 90], domain]), domain);
    assert.deepEqual(intersectBounds([[160, 0, -150, 50], [-180, 10, -160, 60]]), [-180, 10, -160, 50]);
    assert.equal(intersectBounds([[0, 0, 10, 10], [20, 0, 30, 10]]), null);
    assert.equal(extendsPastDomain(region('conus'), domain), false);
    assert.equal(extendsPastDomain(region('alaska'), domain), true);
    assert.equal(extendsPastDomain(region('arctic'), [-180, -90, 180, 90]), false);
});

test('aspectBox locks the drag to the output aspect in every direction', () => {
    assert.deepEqual(aspectBox({ x: 10, y: 10 }, { x: 170, y: 20 }, 16 / 9), { x: 10, y: 10, width: 160, height: 90 });
    assert.deepEqual(aspectBox({ x: 100, y: 100 }, { x: 90, y: 0 }, 1), { x: 0, y: 0, width: 100, height: 100 });
    const box = aspectBox({ x: 0, y: 0 }, { x: 5, y: 300 }, 1080 / 1920);
    assert.ok(Math.abs(box.width / box.height - 1080 / 1920) < 1e-9);
    assert.equal(box.height, 300);
});

test('exportTimes: image, range, every N, cap and empty range', () => {
    assert.deepEqual(exportTimes(steps, { mode: 'image', validMs: INIT + 3 * HOUR, range: { startMs: null, endMs: null, every: 1 } }), { times: [INIT + 3 * HOUR], error: null });
    assert.match(exportTimes(steps, { mode: 'image', validMs: INIT + 45 * HOUR, range: { startMs: null, endMs: null, every: 1 } }).error, /not published/);
    assert.match(exportTimes(steps, { mode: 'image', validMs: null, range: { startMs: null, endMs: null, every: 1 } }).error, /valid time/);
    const video = r => exportTimes(steps, { mode: 'video', validMs: null, range: r });
    assert.deepEqual(video({ startMs: INIT + 2 * HOUR, endMs: INIT + 8 * HOUR, every: 3 }).times, [2, 5, 8].map(h => INIT + h * HOUR));
    assert.equal(video({ startMs: null, endMs: null, every: 1 }).times.length, 41, 'unpublished steps are left out');
    assert.match(video({ startMs: INIT + 45 * HOUR, endMs: null, every: 1 }).error, /No published/);
    assert.match(video({ startMs: INIT + 9 * HOUR, endMs: INIT, every: 1 }).error, /after the end/);
    assert.match(video({ startMs: null, endMs: null, every: 0 }).error, /whole number/);
    const many = Array.from({ length: EXPORT_LIMITS.maxFrames + 1 }, (_, i) => ({ minutes: i * 15, validMs: INIT + i * 900_000, published: true }));
    const capped = exportTimes(many, { mode: 'video', validMs: null, range: { startMs: null, endMs: null, every: 1 } });
    assert.equal(capped.times.length, EXPORT_LIMITS.maxFrames + 1);
    assert.match(capped.error, /over the limit of 240/);
    assert.equal(exportTimes(many, { mode: 'video', validMs: null, range: { startMs: null, endMs: null, every: 2 } }).error, null);
});

test('toPanelEntry for a model, a blend and the active comparison', () => {
    assert.equal(toPanelEntry({ source: { kind: 'model', selection } }, null), selection);
    const blend = toPanelEntry({ source: { kind: 'blend', operands: [operand('hrrr'), operand('rrfs')], weights: [3, 1], renormalize: true } }, null);
    assert.ok(isComparisonPanel(blend));
    assert.deepEqual(blend.compare.operands.map(o => o.id), ['a', 'b']);
    const weights = [...blend.compare.expr.matchAll(/,(\d\.\d+)/g)].map(m => Number(m[1]));
    assert.equal(weights.length, 2);
    assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 1e-6, 'weights sum to 1');
    assert.throws(() => toPanelEntry({ source: { kind: 'blend', operands: [operand('hrrr'), operand('rrfs')], weights: [0, 0], renormalize: true } }, null), /weights/);
    assert.throws(() => toPanelEntry({ source: { kind: 'blend', operands: [operand('hrrr')], weights: [1], renormalize: true } }, null), /2 to 4/);
    assert.throws(() => toPanelEntry({ source: { kind: 'active' } }, null), /Set up a comparison/);
    const active = makeComparisonPanel(diffSpec([operand('hrrr', 'a'), operand('rrfs', 'b')]));
    assert.equal(toPanelEntry({ source: { kind: 'active' } }, active), active);
    assert.equal(defaultSettings({ selection, validMs: INIT, activeCompare: active }).source.kind, 'active');
    assert.deepEqual(defaultSettings({ selection, validMs: INIT, activeCompare: null }).source, { kind: 'model', selection });
});

test('file names and burn-in text', () => {
    assert.equal(exportFileName({ ...selection, field: 't2m' }, [Date.UTC(2026, 10, 4, 18)], 'png'), 'edgewarn_hrrr_t2m_20261104-1800z.png');
    assert.equal(exportFileName({ ...selection, field: 'refc' }, [Date.UTC(2026, 10, 4, 18), Date.UTC(2026, 10, 5, 6)], 'mp4'), 'edgewarn_hrrr_refc_20261104-1800z-20261105-0600z.mp4');
    const blend = makeComparisonPanel(blendSpec([operand('hrrr', 'a'), operand('rrfs', 'b')], [1, 1]));
    assert.match(exportFileName(blend, [INIT], 'png'), /^edgewarn_blend_hrrr_rrfs_[a-z0-9-]+_20261104-1200z\.png$/);
    assert.equal(timeText(Date.UTC(2026, 10, 4, 18), 'UTC'), 'Wed 4 Nov 2026, 18:00 UTC');
    assert.equal(timeText(Date.UTC(2026, 10, 4, 18), 'America/New_York'), 'Wed 4 Nov 2026, 18:00 UTC · 1:00 PM EST');
    assert.equal(timeText(Date.UTC(2026, 10, 5, 2), 'America/New_York'), 'Thu 5 Nov 2026, 02:00 UTC · Wed 9:00 PM EST');
    const text = burnInText(selection, INIT + 6 * HOUR, INIT, 'UTC');
    assert.match(text.title, /^HRRR · /);
    assert.equal(text.validText, 'Valid Wed 4 Nov 2026, 18:00 UTC (F+006)');
    assert.ok(text.credit.length > 0);
    assert.match(burnInText(blend, INIT, null, 'UTC').title, /Blend · HRRR, /);
    assert.doesNotMatch(burnInText(blend, INIT, null, 'UTC').title, /Blend.*Blend/);
});

const colormap = { name: 'temp', description: '', type: 'continuous', units: '°F', interpolate: true, range: [-40, 120], thresholds: [
    { value: -40, rgb: [0, 0, 255] }, { value: 32, rgb: [255, 255, 255] }, { value: 120, rgb: [255, 0, 0] }] };

/** A recording 2D context: text is measured at 0.6 of the font size per character. */
function fakeContext() {
    const calls = [];
    const state = { fillStyle: '', font: '10px x', textAlign: 'left', textBaseline: 'top' };
    const px = () => Number(/(\d+(?:\.\d+)?)px/.exec(state.font)[1]);
    const ctx = {
        calls,
        get fillStyle() { return state.fillStyle; }, set fillStyle(v) { state.fillStyle = v; },
        get font() { return state.font; }, set font(v) { state.font = v; },
        get textAlign() { return state.textAlign; }, set textAlign(v) { state.textAlign = v; },
        get textBaseline() { return state.textBaseline; }, set textBaseline(v) { state.textBaseline = v; },
        save: () => calls.push({ op: 'save' }), restore: () => calls.push({ op: 'restore' }),
        drawImage: (...a) => calls.push({ op: 'drawImage', a }),
        fillRect: (x, y, w, h) => calls.push({ op: 'fillRect', x, y, w, h, style: state.fillStyle }),
        fillText: (text, x, y) => calls.push({ op: 'fillText', text, x, y, w: text.length * px() * 0.6, size: px() }),
        measureText: text => ({ width: text.length * px() * 0.6 }),
        createLinearGradient: (x0, _y0, x1) => { const g = { kind: 'gradient', x0, x1, stops: [], addColorStop: (o, c) => g.stops.push([o, c]) }; return g; },
    };
    return ctx;
}

const logo = { logo: true };

test('composeFrame draws map first, keeps text and colorbar inside the margins at every size', () => {
    const long = 'A very long product title that will certainly not fit on a single line of the narrowest output size at all';
    for (const size of EXPORT_SIZES) {
        const ctx = fakeContext();
        composeFrame(ctx, { canvas: true }, { title: long, initText: 'Init Wed 4 Nov 2026, 12:00 UTC', validText: 'Valid ' + long, colormap, credit: long, logo, size });
        const { width: W, height: H } = size;
        const m = Math.min(W, H) * 0.03 - 1e-6;
        assert.equal(ctx.calls[1].op, 'drawImage', 'the map is drawn before any burn-in');
        assert.deepEqual(ctx.calls[1].a.slice(1), [0, 0, W, H]);
        const texts = ctx.calls.filter(c => c.op === 'fillText');
        assert.ok(texts.length >= 6);
        for (const t of texts) {
            assert.ok(t.x >= m && t.x + t.w <= W - m, `${size.id}: "${t.text}" x ${t.x}..${t.x + t.w} of ${W}`);
            assert.ok(t.y >= 0 && t.y + t.size <= H, `${size.id}: "${t.text}" y ${t.y}`);
        }
        assert.ok(!texts.some(t => t.text === 'EdgeWARN'), 'the logo replaces the wordmark');
        const logoCall = ctx.calls.filter(c => c.op === 'drawImage').find(c => c.a[0] === logo);
        assert.ok(logoCall, `${size.id}: the logo is drawn`);
        const [, lx, ly, lw, lh] = logoCall.a;
        assert.ok(Math.abs(lx - m) < 1e-3 && lx + lw < W / 2 && ly + lh <= H - burnInInsets(size, 0).bottom, `${size.id}: logo sits bottom left above the colorbar`);
        assert.ok(texts.some(t => t.text.endsWith('…')), 'long text is cut with an ellipsis');
        const bar = ctx.calls.find(c => c.op === 'fillRect' && typeof c.style === 'object');
        assert.ok(bar.x >= m && bar.x + bar.w <= W - m + 1e-6 && bar.y > H / 2 && bar.y + bar.h <= H, `${size.id}: colorbar inside`);
        assert.deepEqual(bar.style.stops.map(([o]) => o), [0, 0.45, 1]);
        assert.equal(ctx.calls.at(-1).op, 'restore');
    }
    const plain = fakeContext();
    composeFrame(plain, {}, { title: 't', initText: 'i', validText: 'v', colormap: null, credit: 'c', size: EXPORT_SIZES[3] });
    assert.ok(!plain.calls.some(c => c.op === 'fillRect' && typeof c.style === 'object'), 'no colorbar without a colormap');
});

test('shared colormap stops keep the CSS legend output', () => {
    assert.equal(getColormapGradientStyle(colormap).background, 'linear-gradient(to right, rgb(0, 0, 255) 0%, rgb(255, 255, 255) 45%, rgb(255, 0, 0) 100%)');
    const stepped = { ...colormap, interpolate: false };
    assert.deepEqual(colormapStops(stepped).map(s => s.percent), [0, 45, 45, 100, 100, 100]);
    assert.equal(getColormapGradientStyle({ ...colormap, range: [1, 1] }).background, 'rgb(0, 0, 255)');
    assert.deepEqual(getColormapGradientStyle(null), {});
});

test('job phases: load, draw, capture, next frame, finish; missing data and cancel stop it', () => {
    const times = [INIT, INIT + HOUR];
    let s = startExportJob(times);
    assert.equal(s.phase, 'loading');
    assert.equal(jobProgressText(s, 'MP4'), 'Frame 1 of 2 · loading data');
    s = exportJobReducer(s, { type: 'observe', drawable: true, failed: false, basemapIdle: false });
    assert.equal(s.phase, 'loading', 'waits for the basemap');
    s = exportJobReducer(s, { type: 'captured' });
    assert.equal(s.phase, 'loading', 'events out of phase are ignored');
    s = exportJobReducer(s, { type: 'observe', drawable: true, failed: false, basemapIdle: true });
    assert.equal(s.phase, 'drawing');
    assert.equal(jobProgressText(s, 'MP4'), 'Frame 1 of 2 · drawing');
    s = exportJobReducer(exportJobReducer(s, { type: 'drawn' }), { type: 'captured' });
    assert.deepEqual([s.phase, s.index], ['loading', 1]);
    for (const e of [{ type: 'observe', drawable: true, failed: false, basemapIdle: true }, { type: 'drawn' }, { type: 'captured' }]) s = exportJobReducer(s, e);
    assert.equal(s.phase, 'finishing');
    assert.equal(jobProgressText(s, 'MP4'), 'Finishing MP4');
    assert.ok(jobProgress(s) < 1);
    s = exportJobReducer(s, { type: 'finished' });
    assert.equal(s.phase, 'done');
    assert.equal(jobProgress(s), 1);
    assert.equal(exportJobReducer(s, { type: 'cancel' }), s, 'a finished job stays finished');

    const failed = exportJobReducer(startExportJob(times), { type: 'observe', drawable: false, failed: true, basemapIdle: true });
    assert.equal(failed.phase, 'error');
    assert.equal(failed.error, 'No data could be read for 4 Nov, 12:00 UTC.');
    assert.equal(exportJobReducer(startExportJob(times), { type: 'cancel' }).phase, 'cancelled');
    assert.equal(startExportJob([]).phase, 'error');
});

test('codec choice: H.264/MP4, else VP9/WebM, else a readable error; frame timestamps', async () => {
    const original = globalThis.VideoEncoder;
    const stub = supported => { globalThis.VideoEncoder = { isConfigSupported: async ({ codec }) => ({ supported: supported.some(p => codec.startsWith(p)) }) }; };
    try {
        stub(['avc1', 'vp09']);
        assert.equal((await pickVideoCodec({ width: 1920, height: 1080, fps: 6 })).container, 'mp4');
        stub(['vp09']);
        assert.deepEqual(await pickVideoCodec({ width: 1080, height: 1920, fps: 6 }), { codec: 'vp9', container: 'webm', mimeType: 'video/webm' });
        stub([]);
        await assert.rejects(pickVideoCodec({ width: 1080, height: 1080, fps: 6 }), { message: NO_VIDEO_ENCODER });
        globalThis.VideoEncoder = { isConfigSupported: async () => { throw new TypeError('bad codec'); } };
        await assert.rejects(pickVideoCodec({ width: 1080, height: 1080, fps: 6 }), { message: NO_VIDEO_ENCODER });
        delete globalThis.VideoEncoder;
        await assert.rejects(pickVideoCodec({ width: 1080, height: 1080, fps: 6 }), { message: NO_VIDEO_ENCODER });
    } finally {
        if (original) globalThis.VideoEncoder = original; else delete globalThis.VideoEncoder;
    }
    assert.deepEqual([0, 1, 6, 12].map(i => frameTimestamp(i, 6)), [0, 1 / 6, 1, 2]);
});

test('export settings survive a round trip through the link', async () => {
    const { parseExportSettings, serializeExportSettings } = await import('../../src/utils/models/export/settingsParams.ts');
    const defaults = defaultSettings({ selection, validMs: INIT, activeCompare: null });
    const blend = { kind: 'blend', operands: [operand('hrrr', 'a'), operand('hrrr', 'b')].map(({ id, ...o }) => o), weights: [70, 30], renormalize: false };
    const saved = {
        ...defaults, mode: 'video', format: 'webm', source: blend, validMs: INIT + HOUR,
        range: { startMs: INIT, endMs: INIT + 6 * HOUR, every: 2 }, fps: 12,
        region: { kind: 'box', bounds: [-100, 30, -90, 40] }, sizeId: 'story',
    };
    assert.deepEqual(parseExportSettings(serializeExportSettings(saved), defaults), saved);
    const preset = { ...defaults, region: { kind: 'preset', id: 'conus' }, sizeId: 'square' };
    assert.deepEqual(parseExportSettings(serializeExportSettings(preset), defaults), preset);
    assert.deepEqual(parseExportSettings(serializeExportSettings(defaults), defaults), defaults);
    const junk = parseExportSettings('mode=video&fps=99&size=nope&region=mars&every=0&src=blend&blend=x', defaults);
    assert.equal(junk.fps, defaults.fps);
    assert.equal(junk.sizeId, defaults.sizeId);
    assert.deepEqual(junk.region, defaults.region);
    assert.equal(junk.range.every, 1);
    assert.deepEqual(junk.source, defaults.source);
});
