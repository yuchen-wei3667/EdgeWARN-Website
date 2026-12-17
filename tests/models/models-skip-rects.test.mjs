import test from 'node:test';
import assert from 'node:assert/strict';
import { getDataset, levelLayout } from '@edgewarn/web-utils/models';
import { finerRectsByTile } from '../../src/components/Map/layers/models/modelGeometry.ts';
import { MODEL_MAX_SKIP_RECTS } from '../../src/components/Map/maplibre/modelsShader.ts';
import { tileId } from '../../src/utils/helpers/tiles.ts';

const hrrr = getDataset('hrrr');
const allTiles = (level) => {
    const l = levelLayout(level, hrrr.grid.nx, hrrr.grid.ny, hrrr.factors);
    const out = [];
    for (let ty = 0; ty < l.tilesY; ty++) for (let tx = 0; tx < l.tilesX; tx++) out.push({ level, tx, ty });
    return out;
};

test('a coarse tile is handed only the finer tiles near it, not every one on screen', () => {
    const fine = allTiles(0), coarse = allTiles(2);
    const byTile = finerRectsByTile([...fine, ...coarse], hrrr.grid, hrrr.factors, MODEL_MAX_SKIP_RECTS);
    const counts = coarse.map((key) => (byTile.get(tileId(key))?.length ?? 0) / 4);
    assert.ok(counts.every((n) => n > 0 && n < fine.length), `per coarse tile: ${counts.join(', ')} of ${fine.length}`);
    assert.equal(byTile.has(tileId(fine[0])), false, 'the finest tiles have nothing over them');
});

test('a finer tile far from a coarse tile is left out, one next to it is kept', () => {
    const coarse = { level: 2, tx: 0, ty: 0 };
    const near = { level: 0, tx: 0, ty: 0 };
    const far = { level: 0, tx: 6, ty: 4 };
    const rects = finerRectsByTile([coarse, near, far], hrrr.grid, hrrr.factors, MODEL_MAX_SKIP_RECTS).get(tileId(coarse));
    assert.equal(rects.length / 4, 1);
    assert.equal(rects[0], 0);
});
