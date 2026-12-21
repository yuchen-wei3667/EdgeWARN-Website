/**
 * Ids of pyramid tiles, shared by the MRMS, GOES and model stacks. Imports nothing, so sharing it never
 * lets one stack reach another.
 */

interface PyramidTileKey { level: number; tx: number; ty: number }

/** A tile's id within one pyramid: "level/tx/ty". */
export const tileId = (key: PyramidTileKey): string => `${key.level}/${key.tx}/${key.ty}`;

/** A tile's id within one frame: "frame|level/tx/ty". */
export const frameTileId = (frame: string, key: PyramidTileKey): string => `${frame}|${tileId(key)}`;

/** The tiles of `wanted` that are not in `visible`: the ring around the view, loaded for the next pan. */
export function ringTiles<K extends PyramidTileKey>(wanted: readonly K[], visible: readonly K[]): K[] {
    const inView = new Set(visible.map(tileId));
    return wanted.filter((key) => !inView.has(tileId(key)));
}
