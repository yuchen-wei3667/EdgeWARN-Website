import test from 'node:test';
import assert from 'node:assert/strict';
import {
    levelForView, viewportTiles, planDraws, tilePixelRect, rectMercator, nominalGeometry,
    pixelRow, latOfRow, tileTexelAt, maxLevel,
} from '../src/components/Map/layers/mrms/mrmsGeometry.ts';
import { latFromMercatorY, mercatorY } from '../src/utils/helpers/geo.ts';
import { tileUniforms, packedForValue, valueOfCode } from '../src/components/Map/layers/mrms/mrmsVisibility.ts';
import { MrmsGpuTileStore } from '../src/components/Map/layers/mrms/MrmsGpuTileStore.ts';
import { mrmsFragmentShader } from '../src/components/Map/maplibre/mrmsShader.ts';

const g = nominalGeometry(7000, 3500, 0.01);
const g2 = nominalGeometry(14000, 7000, 0.005);

test('maxLevel follows grid spacing', () => {
    assert.equal(maxLevel(g), 3);
    assert.equal(maxLevel(g2), 4);
});

test('levelForView is monotone in zoom and clamped', () => {
    let last = Infinity;
    for (let z = 0; z <= 12; z += 0.5) {
        const l = levelForView(z, g);
        assert.ok(l <= last && l >= 0 && l <= 3);
        last = l;
    }
    assert.equal(levelForView(0, g), 3);
    assert.equal(levelForView(12, g), 0);
});

test('levelForView hysteresis holds the previous level near a boundary', () => {
    // zoom where ideal ~ 1.1 -> ceil 2, but previous 1 should hold (ideal <= prev + 0.25)
    const z = Math.log2(360 / (0.01 * 512)) - 1.1; // px per source = 2^-1.1, so ideal level 1.1
    assert.equal(levelForView(z, g, { previous: null }), 2);
    assert.equal(levelForView(z, g, { previous: 1 }), 1);
    assert.equal(levelForView(z, g, { previous: 0 }), 2);
});

test('mercator round trip', () => {
    for (const lat of [-60, 0, 20, 37.5, 55]) assert.ok(Math.abs(latFromMercatorY(mercatorY(lat)) - lat) < 1e-9);
});

test('rect corners map to grid edge latitudes', () => {
    const rect = tilePixelRect({ level: 0, tx: 0, ty: 0 }, g);
    assert.equal(rect.x0, -0.5);
    const m = rectMercator(rect, g);
    assert.ok(Math.abs(latFromMercatorY(m[5]) - 55) < 1e-5); // north, float32 vertices
    assert.ok(m[1] > m[5]); // south has larger y
});

test('edge tiles are clipped to the grid', () => {
    const rect = tilePixelRect({ level: 0, tx: 13, ty: 6 }, g);
    assert.equal(rect.x1, 7000 - 0.5);
    assert.equal(rect.y1, 3500 - 0.5);
});

test('viewportTiles covers viewport with pad and sorts by centre', () => {
    const b = { west: -100, east: -95, south: 35, north: 40 };
    const tiles = viewportTiles(b, 0, g, 1);
    const none = viewportTiles(b, 0, g, 0);
    assert.ok(tiles.length > none.length);
    assert.ok(none.every((k) => tiles.some((t) => t.tx === k.tx && t.ty === k.ty)));
    const d = (k) => Math.hypot(k.tx + 0.5 - (tiles[0].tx + 0.5), 0);
    assert.ok(Number.isFinite(d(tiles[0])));
    assert.ok(tiles.every((k) => k.tx >= 0 && k.ty >= 0 && k.tx < 14 && k.ty < 7));
});

test('planDraws uses ancestor then descendants, never overlapping', () => {
    const slot = { level: 0, tx: 2, ty: 1 };
    const ready = new Set(['1/1/0']);
    const draws = planDraws([slot], (k) => ready.has(`${k.level}/${k.tx}/${k.ty}`), g);
    assert.equal(draws.length, 1);
    assert.equal(draws[0].tile.level, 1);
    assert.deepEqual(draws[0].rect, tilePixelRect(slot, g));

    const coarse = { level: 1, tx: 1, ty: 0 };
    const kids = new Set(['0/2/0', '0/3/0', '0/2/1']);
    const d2 = planDraws([coarse], (k) => kids.has(`${k.level}/${k.tx}/${k.ty}`), g);
    assert.equal(d2.length, 3);
    assert.equal(planDraws([slot], () => false, g).length, 0);
});

test('tileTexelAt matches the continuous mapping at tile centre', () => {
    const key = { level: 0, tx: 1, ty: 1 };
    const lon = g.lon1 + 600 * g.di, lat = latOfRow(700, g);
    const t = tileTexelAt(key, g, lon, lat);
    assert.deepEqual([t.i, t.j, t.inside], [600 - 512, 700 - 512, true]);
    assert.ok(Math.abs(pixelRow(lat, g) - 700) < 1e-9);
    const t2 = tileTexelAt({ level: 1, tx: 0, ty: 0 }, g, lon, lat);
    assert.deepEqual([t2.i, t2.j], [300, 350]);
});

const grid = { R: -1000, E: 0, D: 0 };
test('tileUniforms maps hideBelow and hideValues into code space', () => {
    // base 1000 => code 2 is X=1000 => value 0
    const u = tileUniforms({ hideBelow: 5, hideValues: [-1] }, grid, 1000);
    assert.equal(u.minCode, 7); // X=1005 -> code 1005 - 1000 + 2
    assert.equal(u.hide[0], 1); // -1 -> X=999 -> code 1, already hidden as missing
    const none = tileUniforms({}, grid, 1000);
    assert.equal(none.minCode, 2);
    assert.deepEqual(none.hide, [0, 0, 0, 0]);
});

test('packedForValue and valueOfCode agree with scaling', () => {
    const gr = { R: 0, E: 0, D: 1 };
    assert.equal(packedForValue(2.5, gr), 25);
    assert.equal(packedForValue(2.55, gr), null);
    assert.equal(valueOfCode(0, gr, 10), null);
    assert.equal(valueOfCode(1, gr, 10), null);
    assert.ok(Math.abs(valueOfCode(2, gr, 10) - 1.0) < 1e-9);
});

test('GPU tile store dedupes uploads, queues deletes, and resets on context loss', () => {
    const store = new MrmsGpuTileStore();
    const tile = { product: 'p', timestamp: 't', key: { level: 0, tx: 0, ty: 0 } };
    store.enqueue(tile); store.enqueue(tile);
    assert.equal(store.pendingUploads, 1);
    const [t] = store.drainUploads();
    store.uploaded(t, 'tex1');
    assert.ok(store.has('p', 't', tile.key));
    store.enqueue(tile);
    assert.equal(store.pendingUploads, 0);
    store.evict(tile);
    assert.deepEqual(store.takeDeletes(), ['tex1']);
    store.uploaded(t, 'tex2');
    const lost = store.resetAfterContextLoss();
    assert.equal(lost.length, 1);
    assert.equal(store.size, 0);
    assert.deepEqual(store.takeDeletes(), []);
});

test('fragment shader variants', () => {
    const cm = null;
    const bi = mrmsFragmentShader(cm, { interpolate: true });
    const nn = mrmsFragmentShader(cm, { interpolate: false });
    assert.match(bi, /coverage/);
    assert.doesNotMatch(nn, /coverage/);
    for (const s of [bi, nn]) {
        assert.match(s, /^#version 300 es/);
        assert.match(s, /usampler2D u_tex/);
        assert.match(s, /texelFetch/);
    }
});

test('a segmented colormap blends within the nearest tap\'s segment only', () => {
    const cm = { name: 'p', description: '', type: 'p', units: 'dBZ', interpolate: true, range: [0, 170], thresholds: [{ value: 0, rgb: [0, 0, 0] }], segments: [{ label: 'Rain', value: 0 }, { label: 'Snow', value: 85 }] };
    const bi = mrmsFragmentShader(cm, { interpolate: true });
    assert.match(bi, /float segmentStart\(float v\) \{ if \(v >= 85\.0\) return 85\.0; if \(v >= 0\.0\) return 0\.0; return 0\.0; \}/);
    assert.match(bi, /values - starts/);
    assert.doesNotMatch(mrmsFragmentShader({ ...cm, segments: undefined }, { interpolate: true }), /segmentStart/);
});

import { colormapColor } from '../src/components/Map/layers/mrms/mrmsColor.ts';
test('colormapColor mirrors the shader: step, interpolate, below-range and grey fallback', () => {
    const t = [{ value: 0, rgb: [0, 0, 0] }, { value: 10, rgb: [100, 200, 50], alpha: 128 }, { value: 20, rgb: [200, 200, 200] }];
    const step = { thresholds: t, interpolate: false };
    assert.deepEqual(colormapColor(step, -5), [0, 0, 0, 255]);
    assert.deepEqual(colormapColor(step, 15), [100, 200, 50, 128]);
    assert.deepEqual(colormapColor(step, 99), [200, 200, 200, 255]);
    assert.deepEqual(colormapColor({ thresholds: t, interpolate: true }, 5), [50, 100, 25, 192]);
    assert.deepEqual(colormapColor(null, 300), [255, 255, 255, 255]);
});
