import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

import { decodeStormProbField, pickStormProbTimestamp, stormProbImage } from '../src/utils/stormprob/field.ts';
import { STORMPROB_COLORMAP, STORMPROB_COMING_SOON } from '../src/config/stormProb.ts';
import { toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';

/**
 * An EWSPv2U1 artifact as EdgeWARN Core's `encode_field` writes it: a plain 64-byte header, then the
 * gzip count plane (left out on a quiet scan), row 0 the northernmost, origin at the north-west centre.
 */
function artifact({ rows, cols, counts, flags = 1, cropLat = 35, cropLon = 262.5 }) {
    const header = new Uint8Array(64);
    const view = new DataView(header.buffer);
    header.set([...'EWSPv2U1'].map((c) => c.charCodeAt(0)), 0);
    view.setBigUint64(8, BigInt(Date.UTC(2026, 10, 23, 18, 0)), true);
    view.setUint16(16, 15, true);
    view.setUint16(18, 60, true);
    view.setUint16(20, 20, true);
    view.setUint32(24, 2, true);
    view.setUint32(28, flags, true);
    [54.995, 230.005, 0.01, 0.01].forEach((v, i) => view.setFloat32(32 + i * 4, v, true));
    view.setFloat32(48, cropLat, true);
    view.setFloat32(52, cropLon, true);
    view.setUint32(56, rows, true);
    view.setUint32(60, cols, true);
    if (!(flags & 1)) return header;
    return new Uint8Array([...header, ...gzipSync(Uint8Array.from(counts))]);
}

test('the plain header and the gzip member counts are read, longitude folded to -180..180', async () => {
    const field = await decodeStormProbField(artifact({ rows: 2, cols: 3, counts: [0, 1, 2, 10, 20, 0] }));
    assert.equal(field.analysisMs, Date.UTC(2026, 10, 23, 18, 0));
    assert.equal(field.windowStartMinutes, 15);
    assert.equal(field.windowEndMinutes, 60);
    assert.equal(field.ensembleSize, 20);
    assert.equal(field.cellCount, 2);
    assert.equal(field.rows, 2);
    assert.equal(field.cols, 3);
    assert.ok(Math.abs(field.dLat - 0.01) < 1e-6);
    assert.equal(field.cropLon, -97.5);
    assert.deepEqual([...field.counts], [0, 1, 2, 10, 20, 0]);
});

test('a quiet scan (header only) has no image', async () => {
    const field = await decodeStormProbField(artifact({ rows: 0, cols: 0, counts: [], flags: 0 }));
    assert.equal(field.counts.length, 0);
    assert.equal(stormProbImage(field, STORMPROB_COLORMAP), null);
});

test('a bad magic or a short count plane is rejected', async () => {
    const bad = artifact({ rows: 1, cols: 1, counts: [1] });
    bad[0] = 0;
    await assert.rejects(decodeStormProbField(bad), /magic/);
    const header = artifact({ rows: 2, cols: 2, counts: [1, 2, 3, 4] }).slice(0, 64);
    await assert.rejects(decodeStormProbField(new Uint8Array([...header, ...gzipSync(Uint8Array.of(1, 2))])), /expected 4/);
});

/** Alpha of each image row's first pixel, top to bottom. */
const columnAlpha = (image) => Array.from({ length: image.height }, (_, y) => image.rgba[y * image.width * 4 + 3]);

test('row 0 is the north row: the covered half sits at the top and the image fades to clear below', async () => {
    const counts = [...Array(10).fill(20), ...Array(10).fill(0)];
    const field = await decodeStormProbField(artifact({ rows: 20, cols: 1, counts }));
    const image = stormProbImage(field, STORMPROB_COLORMAP);
    assert.equal(image.width, 3, 'small crops get three pixels per cell');
    assert.equal(image.height, 60);
    const alpha = columnAlpha(image);
    assert.equal(alpha[0], 255, 'north edge opaque');
    assert.equal(alpha.at(-1), 0, 'south edge clear');
    for (let y = 1; y < alpha.length; y += 1) assert.ok(alpha[y] <= alpha[y - 1], `alpha never rises southward (row ${y})`);
    const [[west, north], , [east, south]] = image.coordinates;
    assert.ok(Math.abs(west - -97.505) < 1e-4 && Math.abs(east - -97.495) < 1e-4);
    assert.ok(Math.abs(north - 35.005) < 1e-4 && Math.abs(south - 34.805) < 1e-4);
});

test('smoothing leaves no hard step between neighbouring cells', async () => {
    const counts = Array.from({ length: 12 }, (_, i) => (i < 6 ? 20 : 4));
    const image = stormProbImage(await decodeStormProbField(artifact({ rows: 1, cols: 12, counts })), STORMPROB_COLORMAP);
    const reds = Array.from({ length: image.width }, (_, x) => image.rgba[x * 4]);
    const distinct = new Set(reds.slice(12, 24)).size;
    assert.ok(distinct > 4, `the 100% to 20% edge spans a ramp of colours, got ${distinct}`);
});

test('a crop wider than a texture is shrunk and a lone covered cell still shows', async () => {
    const cols = 5000;
    const counts = new Uint8Array(cols);
    counts[4999] = 20;
    const image = stormProbImage(await decodeStormProbField(artifact({ rows: 1, cols, counts })), STORMPROB_COLORMAP);
    assert.equal(image.width, 4096);
    assert.ok(image.rgba[(4095 * 4) + 3] > 0, 'the lone covered cell survives');
});

test('the readout samples the drawn probability, and nothing outside the crop or where it is clear', async () => {
    const counts = [...Array(10).fill(20), ...Array(10).fill(0)];
    const image = stormProbImage(await decodeStormProbField(artifact({ rows: 20, cols: 1, counts })), STORMPROB_COLORMAP);
    // Row 0 is centred on 35.000 N, 97.500 W (262.5 E); the covered half reaches 34.905 N.
    assert.ok(image.probabilityAt(35, -97.5) > 0.9, 'inside the covered rows');
    assert.ok(image.probabilityAt(35, 262.5) > 0.9, 'longitude given 0-360 reads the same');
    const edge = image.probabilityAt(34.905, -97.5);
    assert.ok(edge > 0.3 && edge < 0.7, `the smoothed edge reads in between, got ${edge}`);
    assert.equal(image.probabilityAt(34.81, -97.5), null, 'clear where the image is clear');
    assert.equal(image.probabilityAt(36, -97.5), null, 'outside the crop');
});

test('a frame takes the closest published field within the tolerance', () => {
    const published = ['20261123-180400', '20261123-180200', '20261123-180000'];
    assert.equal(pickStormProbTimestamp('20261123-180200', published, 600000), '20261123-180200');
    assert.equal(pickStormProbTimestamp('20261123-183000', published, 600000), null);
    assert.equal(pickStormProbTimestamp(null, published, 600000), null);
});

test('the picker row says coming soon when the server publishes no fields', () => {
    const layerState = { showStormProb: false, stormProbAvailable: false, toggleStormProb() {}, stormProbOpacity: 0.7, setStormProbOpacity() {} };
    const input = { layerState, activeLayers: {}, onLayerToggle() {}, onOpacityChange() {} };
    const row = { id: 'stormprob', label: 'StormProb', category: 'edgewarn', searchText: '' };
    assert.equal(toggleBinding(row, input).disabledReason, STORMPROB_COMING_SOON);
    assert.equal(toggleBinding(row, { ...input, layerState: { ...layerState, stormProbAvailable: null } }).disabledReason, undefined);
});
