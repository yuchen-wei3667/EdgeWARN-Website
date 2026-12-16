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
