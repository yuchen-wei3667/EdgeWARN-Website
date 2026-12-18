import { MODEL_LOD_HYSTERESIS, MODEL_LOD_MAX_TEXEL_PX, MODEL_VIEW_PADDING, type ModelLevel } from '../../../../config/models.ts';
import { MODEL_TILE_SIZE } from '@edgewarn/web-utils/models';
import type { GridProjection } from '../../../../utils/models/projection/types.ts';
import type { ModelTileKey } from '../../../../utils/models/protocol.ts';
import { levelLayout, tileTexels } from '@edgewarn/web-utils/models';
import { tileId } from '../../../../utils/helpers/tiles.ts';

const EARTH_CIRCUMFERENCE_M = 40075016.686;
/** MapLibre renders 512-pixel tiles: zoom z spans 512 * 2^z CSS pixels around the equator. */
const WORLD_PX_AT_Z0 = 512;

/**
 * Size of one level texel on screen, in CSS pixels, at a zoom and latitude. `factors` are the cells
 * merged per texel at each level (the dataset's), so a 2.5 km grid and a 3 km grid pick their own.
 */
export function texelScreenPx(level: number, zoom: number, lat: number, cellMetres: number, factors: readonly number[]): number {
    const metresPerPx = EARTH_CIRCUMFERENCE_M * Math.cos(lat * Math.PI / 180) / (WORLD_PX_AT_Z0 * 2 ** zoom);
    return cellMetres * factors[level] / metresPerPx;
}

/**
 * The coarsest level whose texels are at most MODEL_LOD_MAX_TEXEL_PX on screen. With `previous`,
 * a change needs the threshold crossed by MODEL_LOD_HYSTERESIS, so small zooms do not flip levels.
 */
export function chooseModelLevel(
    zoom: number, lat: number, cellMetres: number, factors: readonly number[], previous?: ModelLevel | null,
): ModelLevel {
    const levels = [2, 1, 0] as const;
    const fits = (level: ModelLevel, limit: number) => texelScreenPx(level, zoom, lat, cellMetres, factors) <= limit;
    const ideal = levels.find((l) => fits(l, MODEL_LOD_MAX_TEXEL_PX)) ?? 0;
    if (previous === undefined || previous === null || previous === ideal) return ideal;
    if (previous > ideal) {
        // Zooming in: keep the coarser level until its texels are clearly too big.
        return fits(previous, MODEL_LOD_MAX_TEXEL_PX * (1 + MODEL_LOD_HYSTERESIS)) ? previous : ideal;
    }
    // Zooming out: move to a coarser level only once it clearly fits.
    return fits(ideal, MODEL_LOD_MAX_TEXEL_PX * (1 - MODEL_LOD_HYSTERESIS)) ? ideal : previous;
}

export interface ViewBounds { west: number; south: number; east: number; north: number }

/**
 * Tiles of a level that intersect the viewport plus MODEL_VIEW_PADDING per side (and `ring` extra
 * tiles around), ordered nearest the viewport centre first. The padded bounds are sampled on a 5x5
 * lattice through the forward projection because Lambert maps a lng/lat box to a curved shape.
 */
export function visibleModelTiles(
    proj: GridProjection, bounds: ViewBounds, level: number, factors: readonly number[], ring = 0,
): ModelTileKey[] {
    const layout = levelLayout(level, proj.nx, proj.ny, factors);
    const w = bounds.east - bounds.west;
    const h = bounds.north - bounds.south;
    const west = bounds.west - w * MODEL_VIEW_PADDING;
    const east = bounds.east + w * MODEL_VIEW_PADDING;
    const south = Math.max(-90, bounds.south - h * MODEL_VIEW_PADDING);
    const north = Math.min(90, bounds.north + h * MODEL_VIEW_PADDING);
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    const N = 4;
    for (let a = 0; a <= N; a++) {
        for (let b = 0; b <= N; b++) {
            const [i, j] = proj.forward(south + (north - south) * a / N, west + (east - west) * b / N);
            if (!Number.isFinite(i) || !Number.isFinite(j)) continue;
            i0 = Math.min(i0, i); i1 = Math.max(i1, i);
            j0 = Math.min(j0, j); j1 = Math.max(j1, j);
        }
    }
    if (!Number.isFinite(i0)) return [];
    const toTile = (cell: number) => Math.floor(cell / layout.factor / MODEL_TILE_SIZE);
    const tx0 = Math.max(0, toTile(i0) - ring);
    const tx1 = Math.min(layout.tilesX - 1, toTile(i1) + ring);
    const ty0 = Math.max(0, toTile(j0) - ring);
    const ty1 = Math.min(layout.tilesY - 1, toTile(j1) + ring);
    if (tx0 > tx1 || ty0 > ty1) return [];
    const [ci, cj] = proj.forward((bounds.south + bounds.north) / 2, (bounds.west + bounds.east) / 2);
    const cx = ci / layout.factor / MODEL_TILE_SIZE;
    const cy = cj / layout.factor / MODEL_TILE_SIZE;
    const out: ModelTileKey[] = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push({ level, tx, ty });
    return out.sort((a, b) => Math.hypot(a.tx + 0.5 - cx, a.ty + 0.5 - cy) - Math.hypot(b.tx + 0.5 - cx, b.ty + 0.5 - cy));
}

/**
 * For each tile (by `tileId`), the whole-cell rectangles [i0, i1) x [j0, j1) of the finer tiles near it, flat, at
 * most `maxRects` of them. Near is within the reach of the tile's mesh: its cells, one texel past each side and one
 * more cell of slack (`gridMeshData`). A finer tile farther away can neither cut the mesh nor cover one of the tile's
 * pixels. Tiles with no finer tile near them are absent.
 */
export function finerRectsByTile(
    keys: readonly ModelTileKey[], grid: { nx: number; ny: number }, factors: readonly number[], maxRects: number,
): Map<string, Float32Array> {
    const rects = keys.map((key) => {
        const layout = levelLayout(key.level, grid.nx, grid.ny, factors);
        const { c0, r0, c1, r1 } = tileTexels(layout, key.tx, key.ty);
        const f = layout.factor;
        return { key, cells: [c0 * f, r0 * f, Math.min(grid.nx, c1 * f), Math.min(grid.ny, r1 * f)] };
    });
    const byTile = new Map<string, Float32Array>();
    for (const own of rects) {
        const reach = factors[own.key.level] + 2;
        const [i0, j0, i1, j1] = own.cells.map((c, k) => (k < 2 ? c - reach : c + reach));
        const finer = rects.filter(({ key, cells: [x0, y0, x1, y1] }) => key.level < own.key.level && x0 < i1 && x1 > i0 && y0 < j1 && y1 > j0)
            .slice(0, maxRects);
        if (finer.length > 0) byTile.set(tileId(own.key), new Float32Array(finer.flatMap((rect) => rect.cells)));
    }
    return byTile;
}
