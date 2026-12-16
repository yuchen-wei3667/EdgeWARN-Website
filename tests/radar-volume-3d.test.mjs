import test from 'node:test';
import assert from 'node:assert/strict';
import { cropToBox, levelIndexAt, levelModel, prepareVolume } from '../src/components/Map/ui/radarVolume/volumeData.ts';
import { DEFAULT_CAMERA, cameraMatrices, clampCamera, invert, multiply, projectPoint } from '../src/components/Map/ui/radarVolume/volumeCamera.ts';
import { buildFieldScale, colorAtValue, formatValue, isHidden } from '../src/components/Map/ui/radarVolume/volumeColor.ts';
import { volumeLevels } from '@edgewarn/web-utils/mrms';
import { gridCol, gridRow } from '@edgewarn/web-utils/mrms';

const levels = volumeLevels('reflectivity');
const heights = levels.map((l) => l.levelKm);
const colormaps = [
    { name: 'Z', description: '', type: 'reflectivity', units: 'dBZ', interpolate: true, range: [0, 80], thresholds: [{ value: 0, rgb: [0, 0, 0] }, { value: 40, rgb: [200, 100, 0] }, { value: 80, rgb: [255, 255, 255] }] },
    { name: 'ZDR', description: '', type: 'DifferentialReflectivity', units: 'dB', interpolate: false, range: [-8, 8], thresholds: [{ value: -8, rgb: [0, 0, 255] }, { value: 0, rgb: [0, 255, 0], alpha: 128 }] },
];

test('the three-stretch level model reproduces every MRMS height', () => {
    const model = levelModel(heights);
    assert.deepEqual(model.km, [0.5, 3, 9, 19]);
    assert.deepEqual(model.index, [0, 10, 22, 32]);
    heights.forEach((km, k) => assert.ok(Math.abs(levelIndexAt(model, km) - k) < 1e-9, `${km} km`));
    assert.ok(Math.abs(levelIndexAt(model, 3.25) - 10.5) < 1e-9, 'between 3 and 3.5 km');
    assert.equal(levelModel([1, 2, 3]), null);
});

test('colour scale blends thresholds, holds the ends, and keeps the catalog hide rule', () => {
    const z = buildFieldScale('reflectivity', colormaps);
    assert.equal(z.ramp.length, 256 * 4);
    assert.deepEqual([...colorAtValue(colormaps[0], 20)], [100, 50, 0, 255]);
    assert.deepEqual([...colorAtValue(colormaps[0], 95)], [255, 255, 255, 255]);
    assert.deepEqual([...colorAtValue(colormaps[1], 3)], [0, 255, 0, 128]);
    assert.equal(isHidden(z, 0), true);
    assert.equal(isHidden(z, -5), true);
    assert.equal(isHidden(z, 12), false);
    assert.equal(formatValue(z, 41.4), '41 dBZ');
    assert.equal(formatValue(z, NaN), 'no echo');
    assert.match(z.gradient, /^linear-gradient\(90deg, rgb\(0 0 0\) 0\.0%/);
    const zdr = buildFieldScale('zdr', colormaps);
    assert.equal(formatValue(zdr, 1.26), '1.3 dB');
    assert.equal(isHidden(zdr, -0.5), false);
});

// A region near 38N / 98W: 60 x 60 cells, with every level carrying its own index as the value.
function makeRegion({ missing = [], notLoaded = [], rowsN = 60, colsN = 60 } = {}) {
    const r0 = Math.floor(gridRow(38.3)), c0 = Math.floor(gridCol(-98.3));
    const rect = { r0, r1: r0 + rowsN - 1, c0, c1: c0 + colsN - 1 };
    const data = levels.map((_, k) => (notLoaded.includes(k) ? null : new Float32Array(rowsN * colsN).fill(k * 2)));
    return { rect, data, missing: levels.map((_, k) => missing.includes(k)), levels };
}
const boxIn = (rect) => ({
    north: 38.3 - 0.1, south: 38.3 - 0.4, west: -98.3 + 0.1, east: -98.3 + 0.4,
    r: rect,
});

test('crops to the box and encodes values and coverage', () => {
    const region = makeRegion();
    const box = boxIn(region.rect);
    const crop = cropToBox(box, region.rect);
    const scale = buildFieldScale('reflectivity', colormaps);
    const prepared = prepareVolume({ box, region, mask: null, fieldScale: scale, reflScale: scale });
    assert.equal(prepared.nx, crop.c1 - crop.c0 + 1);
    assert.ok(prepared.nx >= 29 && prepared.nx <= 31);
    assert.equal(prepared.nl, 33);
    assert.equal(prepared.field.length, prepared.nx * prepared.ny * 33 * 2);
    // level 10 holds the value 20 dBZ → code round(20 / 80 * 255) = 64 and coverage 255
    const o = (10 * prepared.nx * prepared.ny + 3 * prepared.nx + 4) * 2;
    assert.equal(prepared.field[o], 64);
    assert.equal(prepared.field[o + 1], 255);
    assert.equal(prepared.refl, prepared.field, 'reflectivity is its own mask');
    // column max is the top level (value 64 dBZ) → code 204
    assert.equal(prepared.comp[0], 204);
    assert.ok(prepared.sizeKm.x > 20 && prepared.sizeKm.x < 40);
    assert.ok(prepared.sizeKm.y > 30 && prepared.sizeKm.y < 36);
});

test('a missing or unloaded level is filled by interpolating its neighbours', () => {
    const region = makeRegion({ missing: [5], notLoaded: [6, 7] });
    const box = boxIn(region.rect);
    const scale = buildFieldScale('reflectivity', colormaps);
    const prepared = prepareVolume({ box, region, mask: null, fieldScale: scale, reflScale: scale });
    const at = (k) => prepared.field[(k * prepared.nx * prepared.ny) * 2];
    assert.equal(prepared.loadedLevels, 30);
    // levels 4 and 8 hold 8 and 16 dBZ; level 6 is the midpoint of the gap between them (heights 1.75 of 1.5..2.5)
    const expected = (k) => Math.round(((8 + (16 - 8) * ((heights[k] - heights[4]) / (heights[8] - heights[4]))) / 80) * 255);
    for (const k of [5, 6, 7]) assert.equal(at(k), expected(k), `level ${k}`);
    assert.equal(prepared.field[(5 * prepared.nx * prepared.ny) * 2 + 1], 255);
});

test('a dual-pol field takes its reflectivity from the mask region, and has none without it', () => {
    const region = makeRegion();
    const box = boxIn(region.rect);
    const zdr = buildFieldScale('zdr', colormaps);
    const refl = buildFieldScale('reflectivity', colormaps);
    const without = prepareVolume({ box, region, mask: null, fieldScale: zdr, reflScale: refl });
    assert.equal(without.hasMask, false);
    assert.notEqual(without.refl, without.field);
    assert.ok(without.refl.every((v) => v === 0));
    const mask = makeRegion();
    mask.data.forEach((d) => d.fill(40));
    const withMask = prepareVolume({ box, region, mask, fieldScale: zdr, reflScale: refl });
    assert.equal(withMask.hasMask, true);
    assert.equal(withMask.refl[0], Math.round((40 / 80) * 255));
});

test('returns null until at least one level has loaded', () => {
    const region = makeRegion({ notLoaded: [...Array(33).keys()] });
    const scale = buildFieldScale('reflectivity', colormaps);
    assert.equal(prepareVolume({ box: boxIn(region.rect), region, mask: null, fieldScale: scale, reflScale: scale }), null);
});

test('camera: projection round-trips and the box centre lands mid-canvas', () => {
    const scene = { halfX: 15, halfY: 15, height: 40 };
    const m = cameraMatrices(DEFAULT_CAMERA, scene, 1.5);
    const [x, y, depth] = projectPoint(m.viewProj, [0, 0, 20], 600, 400);
    assert.ok(Math.abs(x - 300) < 1 && Math.abs(y - 200) < 1, `${x},${y}`);
    assert.ok(depth > -1 && depth < 1);
    const identity = multiply(m.viewProj, m.invViewProj);
    for (let i = 0; i < 16; i++) assert.ok(Math.abs(identity[i] - (i % 5 === 0 ? 1 : 0)) < 1e-3, `m[${i}]=${identity[i]}`);
    assert.ok(invert(new Float32Array(16)).every((v) => v === 0), 'a singular matrix inverts to zeros, not NaN');
    // the whole box stays on the canvas at the default zoom
    for (const cx of [-15, 15]) for (const cy of [-15, 15]) for (const cz of [0, 40]) {
        const [px, py] = projectPoint(m.viewProj, [cx, cy, cz], 600, 400);
        assert.ok(px >= 0 && px <= 600 && py >= 0 && py <= 400, `corner ${cx},${cy},${cz} → ${px},${py}`);
    }
    // eye is south-west of the box and above it
    assert.ok(m.eye[0] < 0 && m.eye[1] < 0 && m.eye[2] > 20);
});

test('camera limits: pitch between 3 and 86 degrees, zoom between 0.5 and 3', () => {
    const c = clampCamera({ yaw: 9, pitch: 5, zoom: 10 });
    assert.equal(c.yaw, 9);
    assert.ok(Math.abs(c.pitch - (86 * Math.PI) / 180) < 1e-9);
    assert.equal(c.zoom, 3);
    const d = clampCamera({ yaw: 0, pitch: -1, zoom: 0.1 });
    assert.ok(Math.abs(d.pitch - (3 * Math.PI) / 180) < 1e-9);
    assert.equal(d.zoom, 0.5);
});
