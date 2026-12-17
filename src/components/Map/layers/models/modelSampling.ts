import { isPackedTypeField, MODEL_TILE_HALO, MODEL_TILE_SIZE, type ModelFieldDef } from '@edgewarn/web-utils/models';
import { fromHalf } from '@edgewarn/web-utils/grib2';
import type { GridProjection } from '../../../../utils/models/projection/types.ts';
import type { ModelTileKey } from '../../../../utils/models/protocol.ts';

interface SampleableTile {
    key: ModelTileKey;
    width: number;
    height: number;
    channels: 1 | 2;
    data: ArrayBuffer | null;
}

/** Whether a field is read at the nearest cell: a category, or a type packed with its rate, must not be blended. */
export const readsNearest = (def: ModelFieldDef): boolean => def.kind === 'categorical' || isPackedTypeField(def);

/**
 * Value(s) at a lng/lat from the finest resident tile with a CPU copy. Bilinear for continuous fields,
 * nearest for categorical ones. Returns one value per channel, or null when nothing covers the point.
 */
export function sampleModelTiles(
    proj: GridProjection, tiles: readonly SampleableTile[], lng: number, lat: number, nearest: boolean, factors: readonly number[],
): number[] | null {
    return modelTileSampler(proj, tiles, nearest, factors)(lng, lat);
}

/**
 * `sampleModelTiles` for many points over one set of tiles: the tiles are ordered and viewed once, here, rather than
 * at every point (wind barbs sample a few hundred).
 */
export function modelTileSampler(
    proj: GridProjection, tiles: readonly SampleableTile[], nearest: boolean, factors: readonly number[],
): (lng: number, lat: number) => number[] | null {
    const ordered = tiles.filter((t) => t.data).sort((a, b) => a.key.level - b.key.level)
        .map((tile) => ({ tile, data: new Uint16Array(tile.data!) }));
    return (lng, lat) => sampleOrdered(proj, ordered, lng, lat, nearest, factors);
}

function sampleOrdered(
    proj: GridProjection, ordered: ReadonlyArray<{ tile: SampleableTile; data: Uint16Array }>, lng: number, lat: number, nearest: boolean, factors: readonly number[],
): number[] | null {
    const [i, j] = proj.forward(lat, lng);
    if (!(i >= -0.5 && j >= -0.5 && i <= proj.nx - 0.5 && j <= proj.ny - 0.5)) return null;
    for (const { tile, data } of ordered) {
        const f = factors[tile.key.level];
        const cx = (i - (f - 1) / 2) / f - tile.key.tx * MODEL_TILE_SIZE;
        const cy = (j - (f - 1) / 2) / f - tile.key.ty * MODEL_TILE_SIZE;
        const w = tile.width - 2 * MODEL_TILE_HALO;
        const h = tile.height - 2 * MODEL_TILE_HALO;
        if (cx < -0.5 || cy < -0.5 || cx >= w - 0.5 || cy >= h - 0.5) continue;
        const at = (x: number, y: number, c: number) => {
            const xx = Math.min(Math.max(x + MODEL_TILE_HALO, 0), tile.width - 1);
            const yy = Math.min(Math.max(y + MODEL_TILE_HALO, 0), tile.height - 1);
            return fromHalf(data[(yy * tile.width + xx) * tile.channels + c]);
        };
        const out: number[] = [];
        for (let c = 0; c < tile.channels; c++) {
            if (nearest) { out.push(at(Math.round(cx), Math.round(cy), c)); continue; }
            const x0 = Math.floor(cx), y0 = Math.floor(cy);
            const fx = cx - x0, fy = cy - y0;
            out.push(
                at(x0, y0, c) * (1 - fx) * (1 - fy) + at(x0 + 1, y0, c) * fx * (1 - fy)
                + at(x0, y0 + 1, c) * (1 - fx) * fy + at(x0 + 1, y0 + 1, c) * fx * fy,
            );
        }
        if (out.some((v) => Number.isNaN(v))) return null;
        return out;
    }
    return null;
}
