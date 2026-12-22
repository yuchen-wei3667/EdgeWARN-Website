export type PoolMode = 'max' | 'nearest' | 'maxAbs';

export interface TileKey {
    level: number;
    tx: number;
    ty: number;
}

/**
 * Tile codes: 0 = no coverage, 1 = missing, c >= 2 is the packed integer X = c - 2 + base.
 * `data` holds (width * height) codes of `codeBits` each, row-major, halo included.
 */
export interface EncodedTile {
    key: TileKey;
    width: number;
    height: number;
    codeBits: 8 | 16 | 32;
    base: number;
    data: ArrayBuffer;
}

const BLANK_SIZE = 1;

/**
 * `tile` as it is sent to the map: when no texel holds a value (nothing would be drawn), a single no-coverage texel
 * stands for the whole tile. Away from the storms that is a good part of the map, and each such tile was a full texture.
 */
export function dropBlankTexels(tile: EncodedTile): EncodedTile {
    const codes = tile.codeBits === 8 ? new Uint8Array(tile.data) : tile.codeBits === 16 ? new Uint16Array(tile.data) : new Uint32Array(tile.data);
    for (let k = 0; k < codes.length; k++) if (codes[k] >= 2) return tile;
    return { key: tile.key, width: BLANK_SIZE, height: BLANK_SIZE, codeBits: 8, base: 0, data: new ArrayBuffer(1) };
}

/** True for a tile `dropBlankTexels` found nothing in: it covers its place, but there is nothing to draw or read. */
export const isBlankTile = (tile: { width: number }): boolean => tile.width === BLANK_SIZE;
