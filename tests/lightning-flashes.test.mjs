import test from 'node:test';
import assert from 'node:assert/strict';
import { glmFlashes, lightningFeatures, nldnSink } from '../src/utils/lightning/flashes.ts';
import { LightningLoader } from '../src/utils/lightning/loader.ts';

const glm = (lon, quality = 0) => ({ id: 1, lat: 35, lon, timeMs: 0, durationMs: 1, energyJ: 1e-13, areaM2: null, quality });

test('each GLM flash comes from one satellite, and degraded flashes from neither', () => {
    const file = { satellite: 'G19', startMs: 0, endMs: 0, flashes: [glm(-80), glm(-120), glm(175), glm(-80, 3)] };
    assert.deepEqual(glmFlashes(file, 'east').map((f) => f.lon), [-80]);
    assert.deepEqual(glmFlashes(file, 'west').map((f) => f.lon), [-120, 175]);
});

test('every positive NLDN cell is one flash at its centre', () => {
    const sink = nldnSink(1000);
    // Packed value 0 is -1 (no data); with R = -1000 and D = 3, 1000 is zero and 1950 is 0.95.
    sink.begin({ ni: 3, nj: 2, lat1: 54.995, lon1: 230.005, di: 0.01, dj: 0.01, scanMode: 0, R: -1000, E: 0, D: 3, nbits: 16 });
    sink.row(0, Uint16Array.of(0, 1000, 0));
    sink.row(1, Uint16Array.of(0, 0, 1950));
    assert.equal(sink.flashes.length, 1);
    const [flash] = sink.flashes;
    assert.equal(flash.source, 'nldn');
    assert.equal(flash.timeMs, 1000);
    assert.ok(Math.abs(flash.lat - 54.985) < 1e-9 && Math.abs(flash.lon - -129.975) < 1e-9);
});

test('only the window up to the map time shows, fading with age', () => {
    const at = (timeMs, source = 'glm') => ({ source, lat: 0, lon: 0, timeMs });
    const now = 1_000_000;
    const { features } = lightningFeatures([at(now, 'nldn'), at(now + 1), at(now - 300_000), at(now - 150_000)], now);
    assert.deepEqual(features.map((f) => [f.properties.source, f.properties.opacity]), [['glm', 0.65], ['nldn', 1]]);
});

test('the loader decodes each file once and keeps one source when another fails', async () => {
    const posted = [];
    let listener;
    const worker = {
        addEventListener: (type, next) => { if (type === 'message') listener = next; },
        terminate: () => {},
        postMessage: (job) => {
            posted.push(job);
            queueMicrotask(() => listener({ data: { jobId: job.jobId, flashes: [{ source: 'nldn', lat: 1, lon: 2, timeMs: job.timeMs }] } }));
        },
    };
    const xml = '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>CONUS/NLDN_CG_001min_AvgDensity_00.00/20261204/MRMS_NLDN_CG_001min_AvgDensity_00.00_20261204-145807.grib2.gz</Key><Size>1</Size></Contents></ListBucketResult>';
    const loader = new LightningLoader(worker, async (url) => (String(url).includes('mrms') ? new Response(xml) : new Response('', { status: 404 })));
    // A window inside one hour, so the fake bucket's single key is listed once.
    const timeMs = Date.UTC(2026, 11, 4, 14, 59, 30);
    const first = await loader.load(timeMs);
    const second = await loader.load(timeMs);
    assert.equal(first.flashes.length, 1);
    assert.equal(second.flashes.length, 1);
    assert.equal(first.errors.length, 2);
    assert.equal(posted.length, 1);
    loader.dispose();
});
