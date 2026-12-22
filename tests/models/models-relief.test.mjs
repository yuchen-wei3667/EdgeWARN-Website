import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getDataset, getModelField, levelLayout, MODEL_TILE_SIZE, projectionFor, tileTexels } from '@edgewarn/web-utils/models';
import {
    clampReliefScale, formatReliefParam, nextReliefView, parseReliefParam, reliefHeight, reliefMeshData, reliefScaleLabel, reliefScaleOf,
    supportsRelief, RELIEF_DEFAULT_SCALE, RELIEF_MAX_SCALE, RELIEF_MIN_SCALE, RELIEF_OFF, RELIEF_SCREEN_SHARE, RELIEF_VERTEX_FLOATS,
} from '../../src/components/Map/layers/models/modelRelief.ts';
import { MODEL_RELIEF_UNIFORMS, modelReliefFragmentShader, modelReliefVertexShader } from '../../src/components/Map/maplibre/modelsShader.ts';

test('only geopotential height, snowfall, 1-h precipitation, precipitation rate and wind stand as heights', () => {
    for (const id of ['HRRR_HGT_500MB', 'HRRR_WIND_10M', 'HRRR_WIND_500MB', 'HRRR_ASNOW_TOTAL', 'HRRR_SNOWFALL_WE_1H', 'HRRR_SNOD', 'HRRR_WEASD', 'RRFS_SNOWC', 'HRRR_APCP_1H', 'HRRR_PRATE']) {
        assert.equal(supportsRelief(getModelField(id)), true, id);
    }
    for (const id of ['HRRR_TMP_2M', 'HRRR_REFC', 'HRRR_PWAT', 'APCP_TOTAL', 'HRRR_SHEAR_06KM', 'HRRR_FRZLVL', 'REFS_PROB_ASNOW25', 'REFS_PROB_WIND10M31']) {
        assert.equal(supportsRelief(getModelField(id)), false, id);
    }
    assert.equal(supportsRelief(getModelField('HRRR_PTYPE')), false);
    assert.equal(supportsRelief(getModelField('PTYPE_PRATE')), false);
    assert.equal(supportsRelief(null), false);
    assert.equal(supportsRelief({ ...getModelField('HRRR_TMP_2M'), kind: 'categorical' }), false);
    const segmented = { name: 'x', range: [0, 100], thresholds: [], segments: [{ value: 0 }, { value: 50 }] };
    assert.equal(supportsRelief(getModelField('HRRR_WIND_10M'), segmented), false, 'a scale of segments packs several ramps into one range');
});

test('the surface keeps the same share of the map high at any zoom, scaled by the slider', () => {
    // At zoom z the world is 512 * 2^z CSS pixels wide, so the height in mercator units times that is pixels.
    for (const zoom of [3, 6.5, 11]) {
        const px = reliefHeight(zoom, 800, 1) * 512 * 2 ** zoom;
        assert.ok(Math.abs(px - 800 * RELIEF_SCREEN_SHARE) < 1e-6, `zoom ${zoom}: ${px}px`);
    }
    assert.ok(Math.abs(reliefHeight(5, 800, 2) / reliefHeight(5, 800, 1) - 2) < 1e-9);
    assert.equal(reliefHeight(5, 0, 1), 0, 'a map with no height yet draws flat');
    assert.equal(reliefHeight(5, 800, 0), 0);
});

test('height scales snap to their steps and stay in range', () => {
    assert.equal(clampReliefScale(1.1), 1);
    assert.equal(clampReliefScale(1.2), 1.25);
    assert.equal(clampReliefScale(9), RELIEF_MAX_SCALE);
    assert.equal(clampReliefScale(0.01), RELIEF_MIN_SCALE);
    assert.equal(clampReliefScale(Number.NaN), RELIEF_DEFAULT_SCALE);
    assert.equal(reliefScaleLabel(1.5), '1.5×');
    assert.equal(reliefScaleLabel(2), '2×');
});

test('the link carries the height scale only while the view is 3D, and an old or odd value still opens', () => {
    assert.equal(parseReliefParam(null), null);
    assert.equal(parseReliefParam('1.5'), 1.5);
    assert.equal(parseReliefParam('on'), RELIEF_DEFAULT_SCALE);
    assert.equal(parseReliefParam(''), RELIEF_DEFAULT_SCALE);
    assert.equal(parseReliefParam('7'), RELIEF_MAX_SCALE);
    assert.equal(parseReliefParam('tall'), null);
    assert.equal(parseReliefParam('0'), null);
    assert.equal(formatReliefParam(1.25), '1.25');
});

test('turning the view off keeps its height for the next time it is turned on', () => {
    const tall = nextReliefView(nextReliefView(RELIEF_OFF, { on: true }), { scale: 2.2 });
    assert.deepEqual(tall, { on: true, scale: 2.25 });
    assert.equal(reliefScaleOf(tall), 2.25);
    const off = nextReliefView(tall, { on: false });
    assert.equal(reliefScaleOf(off), null);
    assert.deepEqual(nextReliefView(off, { on: true }), tall);
    assert.equal(nextReliefView(tall, { on: true }), tall, 'an unchanged view is the same object, so React skips the render');
});

/** Every vertex of a mesh, as objects. */
const verticesOf = (mesh) => Array.from({ length: mesh.vertices.length / RELIEF_VERTEX_FLOATS }, (_, k) => {
    const [x, y, lat, i, j] = mesh.vertices.subarray(k * RELIEF_VERTEX_FLOATS, (k + 1) * RELIEF_VERTEX_FLOATS);
    return { x, y, lat, i, j };
});

test('a tile mesh lies on the grid, reaches one texel past the tile, and fits 16-bit indices', () => {
    const hrrr = getDataset('hrrr');
    const proj = projectionFor(hrrr.grid);
    for (const level of [0, 2]) {
        const key = { level, tx: 1, ty: 1 };
        const mesh = reliefMeshData(hrrr.grid, proj, hrrr.factors, key);
        assert.ok(mesh, `level ${level}`);
        const vertices = verticesOf(mesh);
        assert.ok(vertices.length <= 65536, 'the last index is 65,535');
        assert.equal(mesh.indices.length % 6, 0);
        assert.ok(mesh.indices.every((v) => v < vertices.length));
        const f = hrrr.factors[level];
        const layout = levelLayout(level, hrrr.grid.nx, hrrr.grid.ny, hrrr.factors);
        const { c0, r0 } = tileTexels(layout, key.tx, key.ty);
        assert.equal(Math.min(...vertices.map((v) => v.i)), c0 * f - 0.5 - f);
        assert.equal(Math.min(...vertices.map((v) => v.j)), r0 * f - 0.5 - f);
        // Each vertex's mercator position is its grid position projected: the vertex shader trusts both.
        const v = vertices[Math.floor(vertices.length / 2)];
        const [lat, lng] = proj.inverse(v.i, v.j);
        assert.ok(Math.abs(v.lat - lat) < 1e-4);
        assert.ok(Math.abs(v.x - (lng + 180) / 360) < 1e-6);
        // One vertex per texel of a full-detail tile, not every second one, so the height follows the field's own resolution.
        const columns = new Set(vertices.map((p) => p.i)).size;
        assert.ok(columns >= MODEL_TILE_SIZE - 2 && columns <= MODEL_TILE_SIZE + 3,`${columns} columns for ${MODEL_TILE_SIZE} texels`);
    }
});

test('a tile over the antimeridian is laid in one piece', () => {
    const gfs = getDataset('gfs');
    const proj = projectionFor(gfs.grid);
    const layout = levelLayout(0, gfs.grid.nx, gfs.grid.ny, gfs.factors);
    let crossed = 0;
    for (let tx = 0; tx < layout.tilesX; tx++) {
        const mesh = reliefMeshData(gfs.grid, proj, gfs.factors, { level: 0, tx, ty: Math.floor(layout.tilesY / 2) });
        if (!mesh) continue;
        const xs = verticesOf(mesh).map((v) => v.x);
        const span = Math.max(...xs) - Math.min(...xs);
        assert.ok(span < 0.5, `tile ${tx} spans ${span} of the world`);
        if (Math.max(...xs) > 1 || Math.min(...xs) < 0) crossed++;
    }
    assert.ok(crossed > 0, 'some tile reaches past the antimeridian and is unwrapped, not split');
});

test('the height shaders read the uniforms the layer sets, and draw in both projections', () => {
    const shader = { vertexShaderPrelude: 'const float PI = 3.141592653589793;\nuniform mat4 u_projection_matrix;', define: '' };
    const vertex = modelReliefVertexShader(shader);
    assert.match(vertex, /^#version 300 es/);
    assert.match(vertex, /#ifdef GLOBE[\s\S]*u_projection_fallback_matrix[\s\S]*#else[\s\S]*u_projection_matrix/);
    for (const name of MODEL_RELIEF_UNIFORMS) {
        assert.ok(vertex.includes(name) || modelReliefFragmentShader.includes(name), name);
    }
    // The relief clears the depth buffer, so the globe's far side is left out by MapLibre's clipping plane.
    assert.match(vertex, /v_front = dot\(raised, u_projection_clipping_plane\.xyz\) \+ u_projection_clipping_plane\.w;[\s\S]*#else[\s\S]*v_front = 1\.0;/);
    assert.match(modelReliefFragmentShader, /if \(v_front < 0\.0\) discard;/);
    // The layer binds the mesh's two attributes in this order.
    const layer = readFileSync(new URL('../../src/components/Map/maplibre/ModelMapLibreLayer.ts', import.meta.url), 'utf8');
    assert.match(layer, /\['a_merc', 'a_ij'\]/);
});
