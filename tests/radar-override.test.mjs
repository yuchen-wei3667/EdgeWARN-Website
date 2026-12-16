import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyRadarOverride,
  classifyMesh,
  classifyPrecipRate,
  resolveRadarOverride,
} from '../src/components/Forecast/radar-override.ts';

test('precip-rate thresholds follow the light/rain/heavy/downpour bands', () => {
  assert.equal(classifyPrecipRate(null), null);
  assert.equal(classifyPrecipRate(NaN), null);
  assert.equal(classifyPrecipRate(0), null);
  assert.equal(classifyPrecipRate(-0.2), null);
  assert.equal(classifyPrecipRate(0.05), 'Light Rain');
  assert.equal(classifyPrecipRate(0.099), 'Light Rain');
  assert.equal(classifyPrecipRate(0.1), 'Rain');
  assert.equal(classifyPrecipRate(0.29), 'Rain');
  assert.equal(classifyPrecipRate(0.3), 'Heavy Rain');
  assert.equal(classifyPrecipRate(1.0), 'Heavy Rain');
  assert.equal(classifyPrecipRate(1.01), 'Downpour');
  assert.equal(classifyPrecipRate(5), 'Downpour');
});

test('MESH thresholds follow the small/hail/severe/large bands', () => {
  assert.equal(classifyMesh(null), null);
  assert.equal(classifyMesh(undefined), null);
  assert.equal(classifyMesh(0), null);
  assert.equal(classifyMesh(0.25), 'Small Hail');
  assert.equal(classifyMesh(0.49), 'Small Hail');
  assert.equal(classifyMesh(0.5), 'Hail');
  assert.equal(classifyMesh(0.99), 'Hail');
  assert.equal(classifyMesh(1.0), 'Severe Hail');
  assert.equal(classifyMesh(2.5), 'Severe Hail');
  assert.equal(classifyMesh(2.51), 'Large Hail');
  assert.equal(classifyMesh(4), 'Large Hail');
});

test('hail takes precedence over rain when both are detected', () => {
  assert.deepEqual(resolveRadarOverride(0.8, 1.75), { shortForecast: 'Severe Hail', category: 'thunder' });
  assert.deepEqual(resolveRadarOverride(2.0, 0.25), { shortForecast: 'Small Hail', category: 'thunder' });
  assert.deepEqual(resolveRadarOverride(0.05, null), { shortForecast: 'Light Rain', category: 'light-rain' });
  assert.deepEqual(resolveRadarOverride(0.2, null), { shortForecast: 'Rain', category: 'rain' });
  assert.deepEqual(resolveRadarOverride(0.8, null), { shortForecast: 'Heavy Rain', category: 'heavy-rain' });
  assert.deepEqual(resolveRadarOverride(2.0, null), { shortForecast: 'Downpour', category: 'heavy-rain' });
  assert.deepEqual(resolveRadarOverride(null, 3.0), { shortForecast: 'Large Hail', category: 'thunder' });
  assert.equal(resolveRadarOverride(null, null), null);
  assert.equal(resolveRadarOverride(0, 0), null);
});

test('applyRadarOverride only replaces text on concrete detections', () => {
  const nws = {
    temperature: 72,
    feelsLike: 74,
    shortForecast: 'Partly Cloudy',
    wind: 'S 8 mph',
    humidity: 60,
    dewPoint: 60,
    pressure: 29.9,
    visibility: 10,
    category: 'cloud',
  };

  const hail = applyRadarOverride(nws, {
    precipRateInHr: 0.8,
    meshInches: 1.75,
    shortForecast: 'Severe Hail',
    category: 'thunder',
  });
  assert.equal(hail.shortForecast, 'Severe Hail');
  assert.equal(hail.category, 'thunder');
  assert.equal(hail.conditionSource, 'radar');
  assert.equal(hail.precipRateInHr, 0.8);
  assert.equal(hail.meshInches, 1.75);

  const clear = applyRadarOverride(nws, {
    precipRateInHr: 0,
    meshInches: 0,
    shortForecast: null,
    category: null,
  });
  assert.equal(clear.shortForecast, 'Partly Cloudy');
  assert.equal(clear.category, 'cloud');
  assert.equal(clear.conditionSource, undefined);
  assert.equal(clear.precipRateInHr, 0);
  assert.equal(clear.meshInches, 0);
});

// --- S3 point sampling ---
import { fetchRadarOverride, sampleMrmsPoint } from '../src/components/Forecast/radar-override.ts';
import { buildPngGrib } from './fixtures/mrms/grib2-builder.mjs';
import { makeS3 } from './fixtures/mrms/s3-sim.mjs';

function s3World(valuesByProduct, stamp = '20261011-115840') {
    const ni = 40, nj = 20;
    const grid = { lat1: 54.995, lon1: 230.005, lat2: 54.995 - 0.19, lon2: 230.005 + 0.39, di: 0.01, dj: 0.01 };
    const files = new Map();
    for (const [product, x] of Object.entries(valuesByProduct)) {
        const values = new Uint16Array(ni * nj).fill(0);
        values[5 * ni + 10] = x; // row 5, col 10
        files.set(`CONUS/${product}/${stamp.slice(0, 8)}/MRMS_${product}_${stamp}.grib2.gz`, buildPngGrib({ values, ni, nj, D: 1, grid, gzip: true }));
    }
    const sim = makeS3([...files.keys()]);
    const fetcher = async (url, init) => {
        if (String(url).includes('list-type')) return sim.fetcher(url, init);
        const key = decodeURIComponent(new URL(url).pathname.slice(1));
        const body = files.get(key);
        return body ? new Response(body) : new Response('', { status: 404 });
    };
    return fetcher;
}
const NOW_S3 = new Date('2026-10-11T12:00:00Z');
const AT = { lat: 54.995 - 0.05, lon: -129.995 + 0.10 };

test('sampleMrmsPoint reads the pixel under a point and stops there', async () => {
    const fetcher = s3World({ 'PrecipRate_00.00': 300 });
    const hit = await sampleMrmsPoint('PrecipRate_00.00', AT.lat, AT.lon, { fetcher, now: NOW_S3 });
    assert.equal(hit.value, 30);
    assert.equal(hit.timestamp, '20261011-115840');
    const miss = await sampleMrmsPoint('PrecipRate_00.00', AT.lat, AT.lon + 0.05, { fetcher, now: NOW_S3 });
    assert.equal(miss.value, 0);
    assert.equal(await sampleMrmsPoint('PrecipRate_00.00', 40, -100, { fetcher, now: NOW_S3 }), null);
});

test('sampleMrmsPoint ignores stale files and missing products', async () => {
    const fetcher = s3World({ 'PrecipRate_00.00': 300 });
    assert.equal(await sampleMrmsPoint('PrecipRate_00.00', AT.lat, AT.lon, { fetcher, now: new Date('2026-10-11T14:00:00Z') }), null);
    assert.equal(await sampleMrmsPoint('MESH_00.50', AT.lat, AT.lon, { fetcher, now: NOW_S3 }), null);
});

test('fetchRadarOverride converts mm to inches and lets hail win', async () => {
    const fetcher = s3World({ 'PrecipRate_00.00': 300, 'MESH_00.50': 300 });
    const result = await fetchRadarOverride({ lat: AT.lat, lon: AT.lon }, undefined, { fetcher, now: NOW_S3 });
    assert.ok(Math.abs(result.precipRateInHr - 30 / 25.4) < 1e-9);
    assert.equal(result.shortForecast, 'Severe Hail'); // 30 mm = 1.18 in
    const rainOnly = await fetchRadarOverride({ lat: AT.lat, lon: AT.lon }, undefined, { fetcher: s3World({ 'PrecipRate_00.00': 300 }), now: NOW_S3 });
    assert.equal(rainOnly.shortForecast, 'Downpour');
});
