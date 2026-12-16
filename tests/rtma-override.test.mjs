import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  SKY_RADIUS_KM,
  applyRtmaOverride,
  classifySkyCover,
  clearRtmaCache,
  fetchRtmaCloudOverride,
  isSkyOnlyDescription,
  meanCloudCover,
  parseRtmaHeader,
  rtmaCandidates,
  unpackCell,
  windowByteRange,
} from '../src/components/Forecast/rtma-override.ts';

// Real files from noaa-rtma-pds, analysis 2026-10-15 13:45 UTC.
const FIXTURES = new URL('./fixtures/rtma/', import.meta.url);
const IDX_TEXT = readFileSync(new URL('rtma2p5_ru.t1345z.2dvaranl_ndfd.grb2.idx', FIXTURES), 'utf8');
const HEADER = new Uint8Array(readFileSync(new URL('tcdc-header.bin', FIXTURES)));
const TCDC_START = 77710286;
const KEY = 'rtma2p5_ru.20261015/rtma2p5_ru.t1345z.2dvaranl_ndfd.grb2';
const BUCKET = 'https://noaa-rtma-pds.s3.amazonaws.com';

const header = () => parseRtmaHeader(HEADER, TCDC_START);

/** Simple-pack `codeOf(cell)` for the absolute byte span [first, last] of the header's Section 7. */
function packSpan(h, first, last, codeOf) {
  const out = new Uint8Array(last - first + 1);
  const total = h.grid.nx * h.grid.ny;
  for (let b = 0; b < out.length; b++) {
    let byte = 0;
    for (let k = 0; k < 8; k++) {
      const bit = (first - h.dataStart + b) * 8 + k;
      const cell = Math.floor(bit / h.bits);
      const v = cell < total ? codeOf(cell) : 0;
      byte = (byte << 1) | ((v >>> (h.bits - 1 - (bit % h.bits))) & 1);
    }
    out[b] = byte;
  }
  return out;
}

test('candidates floor to the quarter hour and cross midnight into the previous day', () => {
  const c = rtmaCandidates(new Date('2026-10-15T14:07:30Z'), 2);
  assert.deepEqual(c.map(x => x.key), [
    'rtma2p5_ru.20261015/rtma2p5_ru.t1400z.2dvaranl_ndfd.grb2',
    'rtma2p5_ru.20261015/rtma2p5_ru.t1345z.2dvaranl_ndfd.grb2',
  ]);
  assert.equal(c[1].timestamp, '20261015-134500');
  const night = rtmaCandidates(new Date('2026-10-16T00:07:00Z'), 2);
  assert.equal(night[0].key, 'rtma2p5_ru.20261016/rtma2p5_ru.t0000z.2dvaranl_ndfd.grb2');
  assert.equal(night[1].key, 'rtma2p5_ru.20261015/rtma2p5_ru.t2345z.2dvaranl_ndfd.grb2');
});

test('the real TCDC header parses to the RTMA grid and simple packing', () => {
  const h = header();
  assert.ok(h);
  assert.equal(h.grid.nx, 2345);
  assert.equal(h.grid.ny, 1597);
  assert.equal(h.grid.scanMode, 0x40);
  assert.ok(Math.abs(h.grid.dx - 2539.703) < 1e-6);
  assert.equal(h.grid.latin1, 25);
  assert.equal(h.grid.lov, 265);
  assert.equal(h.radiusM, 6371200);
  assert.deepEqual([h.ref, h.binaryScale, h.decimalScale, h.bits], [0, 0, 2, 14]);
  // Section 7 starts at byte 179; its packed values follow its 5-byte head.
  assert.equal(h.dataStart, TCDC_START + 184);
});

test('a header with complex packing, a bitmap, or a truncated read is rejected', () => {
  const complex = HEADER.slice();
  // Section 5 follows 1 (21), 3, 4 at fixed lengths in this file: find it by walking.
  const sectionAt = (bytes, num) => {
    let p = 16;
    while (p < bytes.length) {
      const len = (bytes[p] << 24 | bytes[p + 1] << 16 | bytes[p + 2] << 8 | bytes[p + 3]) >>> 0;
      if (bytes[p + 4] === num) return p;
      p += len;
    }
    return -1;
  };
  complex[sectionAt(complex, 5) + 10] = 3; // template 5.3
  assert.equal(parseRtmaHeader(complex, TCDC_START), null);

  const bitmap = HEADER.slice();
  bitmap[sectionAt(bitmap, 6) + 5] = 0;
  assert.equal(parseRtmaHeader(bitmap, TCDC_START), null);

  assert.equal(parseRtmaHeader(HEADER.subarray(0, 120), TCDC_START), null);
  assert.equal(parseRtmaHeader(new Uint8Array(512), TCDC_START), null);
});

test('unpackCell reads 14-bit codes at every bit phase', () => {
  const h = header();
  const codeOf = cell => (cell * 7919) % 16384;
  const first = h.dataStart + 1000;
  const buf = packSpan(h, first, first + 64, codeOf);
  // Cells fully inside the span, covering all eight starting bit phases.
  const startCell = Math.ceil((1000 * 8) / 14);
  const phases = new Set();
  for (let cell = startCell; cell < startCell + 16; cell++) {
    phases.add((cell * 14) % 8);
    const i = cell % h.grid.nx;
    const j = Math.floor(cell / h.grid.nx);
    assert.equal(unpackCell(buf, first, h, i, j), codeOf(cell) / 100);
  }
  assert.equal(phases.size, 4); // 14-bit codes only ever start on even bits
});

test('the read window covers the disk and is clipped at the grid edge', () => {
  const h = header();
  const win = windowByteRange(h, { i: 1000, j: 800 }, 6);
  assert.deepEqual([win.i0, win.i1, win.j0, win.j1], [994, 1006, 794, 806]);
  assert.equal(win.first, h.dataStart + Math.floor((794 * 2345 + 994) * 14 / 8));
  assert.ok(win.last - win.first < 50 * 1024);
  const corner = windowByteRange(h, { i: 2, j: 1595 }, 6);
  assert.deepEqual([corner.i0, corner.i1, corner.j0, corner.j1], [0, 8, 1589, 1596]);
});

test('meanCloudCover averages cells inside the radius and always includes the nearest', () => {
  const h = header();
  const win = windowByteRange(h, { i: 1000, j: 800 }, 6);
  const buf = packSpan(h, win.first, win.last, cell => (cell % h.grid.nx) === 1000 && Math.floor(cell / h.grid.nx) === 800 ? 10000 : 5000);
  const wide = meanCloudCover(buf, win.first, h, win, 1000, 800, SKY_RADIUS_KM * 1000);
  assert.ok(wide.cells > 100 && wide.cells < 13 * 13);
  assert.ok(Math.abs(wide.mean - (50 + 50 / wide.cells)) < 1e-9);
  const tiny = meanCloudCover(buf, win.first, h, win, 1000.2, 800.1, 1);
  assert.deepEqual(tiny, { mean: 100, cells: 1 });
});

test('sky cover bins follow NWS oktas with day and night wording', () => {
  assert.equal(classifySkyCover(0, true), 'Sunny');
  assert.equal(classifySkyCover(0, false), 'Clear');
  assert.equal(classifySkyCover(6.24, true), 'Sunny');
  assert.equal(classifySkyCover(6.25, true), 'Mostly Sunny');
  assert.equal(classifySkyCover(6.25, false), 'Mostly Clear');
  assert.equal(classifySkyCover(31.25, true), 'Partly Cloudy');
  assert.equal(classifySkyCover(31.25, false), 'Partly Cloudy');
  assert.equal(classifySkyCover(62.5, true), 'Mostly Cloudy');
  assert.equal(classifySkyCover(87.49, false), 'Mostly Cloudy');
  assert.equal(classifySkyCover(87.5, true), 'Cloudy');
  assert.equal(classifySkyCover(100, false), 'Cloudy');
  assert.equal(classifySkyCover(NaN, true), null);
  assert.equal(classifySkyCover(-1, true), null);
  assert.equal(classifySkyCover(101, true), null);
});

test('only sky-only NWS text can be replaced', () => {
  for (const t of ['Sunny', ' clear ', 'Fair', 'Mostly Sunny', 'A Few Clouds', 'Partly Sunny', 'OVERCAST', 'Cloudy', 'Forecast unavailable']) {
    assert.ok(isSkyOnlyDescription(t), t);
  }
  for (const t of ['Light Rain', 'Fog/Mist', 'Smoke', 'Haze', 'Fair and Breezy', 'Thunderstorm', '', null]) {
    assert.ok(!isSkyOnlyDescription(t), String(t));
  }
});

const base = { temperature: 60, feelsLike: 60, shortForecast: 'Mostly Sunny', wind: 'Calm', humidity: 50, dewPoint: 40, pressure: 1015, visibility: 10, category: 'clear-day', conditionSource: 'nws' };
const sample = { cloudCoverPercent: 95, cells: 112, analysisTimestamp: '20261015-134500' };
const categorize = (label, isDaytime) => `${label}|${isDaytime}`;

test('applyRtmaOverride relabels sky-only text and always records the percentage', () => {
  const next = applyRtmaOverride(base, sample, true, categorize);
  assert.equal(next.shortForecast, 'Cloudy');
  assert.equal(next.category, 'Cloudy|true');
  assert.equal(next.conditionSource, 'analysis');
  assert.equal(next.cloudCoverPercent, 95);
  assert.equal(base.shortForecast, 'Mostly Sunny');

  const radar = applyRtmaOverride({ ...base, shortForecast: 'Rain', conditionSource: 'radar', category: 'rain' }, sample, true, categorize);
  assert.deepEqual([radar.shortForecast, radar.category, radar.conditionSource, radar.cloudCoverPercent], ['Rain', 'rain', 'radar', 95]);

  const fog = applyRtmaOverride({ ...base, shortForecast: 'Fog/Mist', category: 'fog' }, sample, false, categorize);
  assert.deepEqual([fog.shortForecast, fog.conditionSource, fog.cloudCoverPercent], ['Fog/Mist', 'nws', 95]);
});

/** A fake bucket holding one analysis at KEY whose cells are all `percent`. */
function fakeBucket(percent, { posted = [KEY] } = {}) {
  const requests = [];
  const h = header();
  const fetcher = async (url, init = {}) => {
    const range = init.headers?.Range;
    requests.push(range ? `${url} ${range}` : url);
    const key = url.slice(BUCKET.length + 1).replace(/\.idx$/, '');
    if (!posted.includes(key)) return new Response('', { status: 404 });
    if (url.endsWith('.idx')) return new Response(IDX_TEXT, { status: 200 });
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(range).map(Number);
    if (a === TCDC_START) return new Response(HEADER.slice(0, b - a + 1), { status: 206 });
    return new Response(packSpan(h, a, b, () => percent * 100), { status: 206 });
  };
  return { fetcher, requests };
}

test('fetch reads idx, header and one ~48 KB window, falling back past an unposted analysis', async () => {
  clearRtmaCache();
  const { fetcher, requests } = fakeBucket(42);
  const now = new Date('2026-10-15T14:07:00Z');
  const result = await fetchRtmaCloudOverride({ lat: 41.88, lon: -87.63 }, undefined, { fetcher, now });
  assert.ok(result);
  assert.ok(Math.abs(result.cloudCoverPercent - 42) < 1e-9);
  assert.ok(result.cells > 100);
  assert.equal(result.analysisTimestamp, '20261015-134500');
  assert.equal(requests.length, 4); // 14:00 idx (404), 13:45 idx, header, window
  const [, a, b] = /bytes=(\d+)-(\d+)/.exec(requests[3]).map(Number);
  assert.ok(b - a < 50 * 1024);

  // Same analysis and cell: served from cache.
  const again = await fetchRtmaCloudOverride({ lat: 41.88, lon: -87.63 }, undefined, { fetcher, now: new Date(now.getTime() + 30_000) });
  assert.equal(again, result);
  assert.equal(requests.length, 4);
});

test('fetch returns null for stale or missing analyses, points off the grid, and errors', async () => {
  clearRtmaCache();
  const chicago = { lat: 41.88, lon: -87.63 };
  const stale = fakeBucket(42);
  assert.equal(await fetchRtmaCloudOverride(chicago, undefined, { fetcher: stale.fetcher, now: new Date('2026-10-15T15:30:00Z') }), null);

  clearRtmaCache();
  const none = fakeBucket(42, { posted: [] });
  assert.equal(await fetchRtmaCloudOverride(chicago, undefined, { fetcher: none.fetcher, now: new Date('2026-10-15T14:07:00Z') }), null);

  for (const place of [{ lat: 21.31, lon: -157.86 }, { lat: 61.22, lon: -149.9 }]) {
    clearRtmaCache();
    const { fetcher } = fakeBucket(42);
    assert.equal(await fetchRtmaCloudOverride(place, undefined, { fetcher, now: new Date('2026-10-15T14:07:00Z') }), null);
  }

  clearRtmaCache();
  const broken = async () => { throw new TypeError('network down'); };
  assert.equal(await fetchRtmaCloudOverride(chicago, undefined, { fetcher: broken, now: new Date('2026-10-15T14:07:00Z') }), null);

  clearRtmaCache();
  const wholeFile = async url => new Response(url.endsWith('.idx') ? IDX_TEXT : 'x', { status: 200 });
  assert.equal(await fetchRtmaCloudOverride(chicago, undefined, { fetcher: wholeFile, now: new Date('2026-10-15T14:07:00Z') }), null);
});
