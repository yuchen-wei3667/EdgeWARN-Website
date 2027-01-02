import test from 'node:test';
import assert from 'node:assert/strict';
import { bandLevelOffset, COMPOSITE_TOP_LEVEL, compositeBands, GOES_COMPOSITES, GOES_RGB_PRODUCTS, getGoesComposite, isGoesCompositeId, subsolarPoint, topLevel } from '@edgewarn/web-utils/goes';
import { joinCompositeFrames } from '../src/components/Map/layers/goes/goesSource.ts';
import { goesLoadStore, goesStatusText, goesTilesText } from '../src/components/Map/layers/goes/goesLoadStore.ts';
import { GoesTilePipeline } from '../src/components/Map/layers/goes/GoesTilePipeline.ts';
import { goesFuseFragmentShader } from '../src/components/Map/maplibre/goesCompositeShader.ts';

test('the six requested composites exist, each with 2-4 known bands', () => {
    assert.deepEqual(GOES_COMPOSITES.map((c) => c.label), ['True Color', 'Airmass RGB', 'Day Cloud Phase', 'Sandwich RGB', 'NT Microphysics', 'Simple WV']);
    assert.deepEqual(GOES_COMPOSITES.map((c) => c.id), [...GOES_RGB_PRODUCTS]);
    for (const c of GOES_COMPOSITES) {
        const bands = compositeBands(c);
        assert.ok(bands.length >= 2 && bands.length <= 4, c.id);
        assert.ok(bands.every(Boolean), `${c.id} names an unknown band`);
        assert.ok(isGoesCompositeId(c.id));
    }
    assert.equal(isGoesCompositeId('GOES_ABI_C13_BrightnessTemp'), false);
});

test('component levels line up: composite level L reads each band where a texel is the same size', () => {
    for (const band of compositeBands(getGoesComposite('GOES_RGB_TrueColor'))) {
        const offset = bandLevelOffset(band);
        assert.equal(band.nativeKm * 2 ** offset, 2, band.id);
        assert.equal(COMPOSITE_TOP_LEVEL + offset, topLevel(band), 'top levels match the band pyramid');
    }
});

test('fusion shader samples every component and discards a texel missing in any of them', () => {
    const src = goesFuseFragmentShader(getGoesComposite('GOES_RGB_Airmass'));
    for (let i = 0; i < 4; i++) assert.match(src, new RegExp(`uniform usampler2D u_b${i};`));
    assert.match(src, /c0 == u_fill\[0\] \|\| c1 == u_fill\[1\] \|\| c2 == u_fill\[2\] \|\| c3 == u_fill\[3\]/);
    assert.match(src, /vec3 recipe\(float b0, float b1, float b2, float b3\)/);
});

const frame = (timestamp) => ({ timestamp, band: { key: timestamp, size: 1 }, mcmip: null });

test('composite frames are the scans every band has, tolerating seconds of skew', () => {
    const a = [frame('20261011-120117'), frame('20261011-120617'), frame('20261011-121117')];
    const b = [frame('20261011-120119'), frame('20261011-121117')]; // 12:06 missing
    const joined = joinCompositeFrames([a, b], 5);
    assert.deepEqual(joined.map((f) => f.timestamp), ['20261011-120117', '20261011-121117']);
    assert.equal(joined[0].components[1].timestamp, '20261011-120119');
    assert.deepEqual(joinCompositeFrames([a, []], 5), []);
});

test('pipeline.drop frees a fused component without telling evict listeners', () => {
    const grid = { x0: 0, y0: 0, dx: 1, dy: -1, width: 10, height: 10, perspectivePointHeight: 1, semiMajorAxis: 1, semiMinorAxis: 1, lon0: -75, scale: 1, offset: 0, fill: 65535 };
    let worker;
    let flush;
    const pipeline = new GoesTilePipeline({
        createWorker: () => (worker = { sent: [], onmessage: null, onerror: null, postMessage(m) { this.sent.push(m); }, terminate() {} }),
        workerCount: 1, jobsPerWorker: 1, gpuTileBytes: 1 << 30,
        config: { tileCacheBytes: 1, tileCacheMaxAgeMs: 1, memoryCacheBytes: 1, metaCacheFiles: 1, fetchConcurrency: 1 },
        schedule: (cb) => { flush = cb; },
    });
    const key = { level: 0, tx: 0, ty: 0 };
    pipeline.request({ frame: 'F', source: () => ({ url: 'u', size: 1, variable: 'CMI', headBytes: 1, shift: 0 }), tiles: [key], priority: 0 });
    flush();
    const job = worker.sent.find((m) => m.type === 'decode');
    worker.onmessage({ data: { type: 'tile', jobId: job.jobId, key, grid, width: 2, height: 2, data: new ArrayBuffer(64) } });
    let evicted = 0;
    pipeline.onEvict(() => evicted++);
    assert.equal(pipeline.residentBytes, 64);
    pipeline.drop('F', key);
    assert.equal(pipeline.residentBytes, 0);
    assert.equal(pipeline.has('F', key), false);
    assert.equal(evicted, 0);
});

test('load store: per-product status, plain-language text, and clear', () => {
    let calls = 0;
    const stop = goesLoadStore.subscribe(() => calls++);
    goesLoadStore.set('GOES_RGB_Airmass', { phase: 'decoding', done: 3, total: 12, pendingBands: ['C08', 'C12'] });
    goesLoadStore.set('GOES_RGB_Airmass', { phase: 'decoding', done: 3, total: 12, pendingBands: ['C08', 'C12'] });
    assert.equal(calls, 1, 'identical patches do not notify');
    assert.equal(goesStatusText(goesLoadStore.getSnapshot(), true), 'Downloading C08, C12');
    assert.equal(goesTilesText(goesLoadStore.getSnapshot()), '3 / 12 tiles');
    goesLoadStore.set('GOES_RGB_Airmass', { phase: 'ready', done: 12, timestamp: '20261011-183617' });
    assert.equal(goesStatusText(goesLoadStore.getSnapshot(), true), 'Loaded · scan 18:36 UTC');
    assert.equal(goesTilesText(goesLoadStore.getSnapshot()), null, 'no count once it is loaded');
    goesLoadStore.clear('GOES_ABI_C13_BrightnessTemp');
    assert.equal(goesLoadStore.getSnapshot().product, 'GOES_RGB_Airmass', 'clearing another product is a no-op');
    goesLoadStore.clear('GOES_RGB_Airmass');
    assert.equal(goesLoadStore.getSnapshot().phase, 'idle');
    stop();
});

test('True Color blends to band 13 at night by solar zenith', () => {
    const tc = getGoesComposite('GOES_RGB_TrueColor');
    assert.equal(tc.bands[3], 'GOES_ABI_C13_BrightnessTemp');
    assert.ok(tc.solar);
    const src = goesFuseFragmentShader(tc);
    assert.match(src, /g_sunCos = sunCos\(/);
    assert.match(src, /uniform vec2 u_sun;/);
    assert.doesNotMatch(goesFuseFragmentShader(getGoesComposite('GOES_RGB_Airmass')), /sunCos/, 'only solar recipes pay for it');
});

test('sub-solar point: June solstice noon UTC sits near 23.4N, 0E; December near 23.4S', () => {
    const deg = (r) => (r * 180) / Math.PI;
    const june = subsolarPoint(new Date(Date.UTC(2026, 5, 21, 12, 0, 0)));
    assert.ok(Math.abs(deg(june.lat) - 23.43) < 0.1, `lat ${deg(june.lat)}`);
    assert.ok(Math.abs(deg(june.lon)) < 1, `lon ${deg(june.lon)}`); // equation of time is ~-1.7 min here
    const dec = subsolarPoint(new Date(Date.UTC(2026, 11, 21, 18, 0, 0)));
    assert.ok(Math.abs(deg(dec.lat) + 23.43) < 0.1);
    assert.ok(Math.abs(deg(dec.lon) + 90) < 1.5, `lon ${deg(dec.lon)}`);
});
