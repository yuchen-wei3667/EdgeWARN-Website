import { MRMS_TILE_SIZE } from '@/config/mrms';
import type { TileKey, WireGridInfo } from '@/utils/mrms/protocol';
import { mercatorX, mercatorY } from '@/utils/helpers/geo';

/** Regular lat/lon grid. Pixel centres sit on integer indices, row 0 is the northernmost row. */
export interface GridGeometry {
    ni: number;
    nj: number;
    /** Latitude of the centre of row 0. */
    lat1: number;
    /** Longitude of the centre of column 0, in -180..180. */
    lon1: number;
    di: number;
    dj: number;
}

export interface PxRect { x0: number; y0: number; x1: number; y1: number }
export interface LonLatBounds { west: number; south: number; east: number; north: number }
export interface Draw { tile: TileKey; rect: PxRect }

const normalizeLon = (lon: number): number => (lon > 180 ? lon - 360 : lon);

export function geometryFromWire(g: WireGridInfo): GridGeometry {
    return { ni: g.ni, nj: g.nj, lat1: g.lat1, lon1: normalizeLon(g.lon1), di: g.di, dj: g.dj };
}

/**
 * The CONUS MRMS grids share one extent (55N..20N, 130W..60W) at 0.01 or 0.005 degrees. Used only to
 * choose tiles before any file has been read; drawing and sampling always use the file's own grid.
 */
export function nominalGeometry(ni: number, nj: number, di: number): GridGeometry {
    return { ni, nj, lat1: 55 - di / 2, lon1: -130 + di / 2, di, dj: di };
}


/** Continuous source column / row for a coordinate (the same maths the fragment shader runs). */
export const pixelCol = (lon: number, g: GridGeometry): number => (lon - g.lon1) / g.di;
export const pixelRow = (lat: number, g: GridGeometry): number => (g.lat1 - lat) / g.dj;
const lonOfCol = (col: number, g: GridGeometry): number => g.lon1 + col * g.di;
export const latOfRow = (row: number, g: GridGeometry): number => g.lat1 - row * g.dj;

/** Deepest pyramid level: level 3 for 0.01 degree grids (875x438), level 4 for 0.005 degree grids. */
export const maxLevel = (g: GridGeometry): number => (g.di < 0.0075 ? 4 : 3);

/** Tile footprint in continuous pixel coordinates (pixel edges at +-0.5), clipped to the grid. */
export function tilePixelRect(key: TileKey, g: GridGeometry, T = MRMS_TILE_SIZE): PxRect {
    const span = T * 2 ** key.level;
    return {
        x0: Math.max(key.tx * span, 0) - 0.5,
        y0: Math.max(key.ty * span, 0) - 0.5,
        x1: Math.min((key.tx + 1) * span, g.ni) - 0.5,
        y1: Math.min((key.ty + 1) * span, g.nj) - 0.5,
    };
}

const isEmptyRect = (r: PxRect): boolean => r.x1 <= r.x0 || r.y1 <= r.y0;

/** TRIANGLE_STRIP (SW, SE, NW, NE) in MapLibre normalised mercator for a pixel rectangle. */
export function rectMercator(rect: PxRect, g: GridGeometry): Float32Array {
    const west = mercatorX(lonOfCol(rect.x0, g));
    const east = mercatorX(lonOfCol(rect.x1, g));
    const north = mercatorY(latOfRow(rect.y0, g));
    const south = mercatorY(latOfRow(rect.y1, g));
    return new Float32Array([west, south, east, south, west, north, east, north]);
}

/**
 * Level of detail for a zoom: the smallest level whose texel is at least one CSS pixel (or one device
 * pixel when `crisp`). `previous` adds hysteresis so a pinch does not thrash between levels.
 */
export function levelForView(
    zoom: number,
    g: GridGeometry,
    options: { devicePixelRatio?: number; crisp?: boolean; previous?: number | null; bias?: number; hysteresis?: number } = {},
): number {
    const dpr = options.crisp ? (options.devicePixelRatio ?? 1) : 1;
    const hysteresis = options.hysteresis ?? 0.25;
    const pxPerSource = (g.di * 512 * 2 ** zoom * dpr) / 360;
    const ideal = Math.log2(1 / pxPerSource) + (options.bias ?? 0); // continuous level
    const top = maxLevel(g);
    const clamp = (level: number) => Math.max(0, Math.min(top, level));
    const prev = options.previous;
    if (prev !== null && prev !== undefined && ideal > prev - 1 - hysteresis && ideal <= prev + hysteresis) return clamp(prev);
    return clamp(Math.ceil(ideal));
}

/** Tiles at `level` intersecting the viewport plus a ring of `pad` tiles, nearest the centre first. */
export function viewportTiles(bounds: LonLatBounds, level: number, g: GridGeometry, pad = 1, T = MRMS_TILE_SIZE): TileKey[] {
    const span = T * 2 ** level;
    const cols = Math.ceil(g.ni / span), rows = Math.ceil(g.nj / span);
    const c0 = (pixelCol(bounds.west, g) + 0.5) / span, c1 = (pixelCol(bounds.east, g) + 0.5) / span;
    const r0 = (pixelRow(bounds.north, g) + 0.5) / span, r1 = (pixelRow(bounds.south, g) + 0.5) / span;
    const tx0 = Math.floor(Math.min(c0, c1)) - pad, tx1 = Math.floor(Math.max(c0, c1)) + pad;
    const ty0 = Math.floor(Math.min(r0, r1)) - pad, ty1 = Math.floor(Math.max(r0, r1)) + pad;
    const cx = (c0 + c1) / 2, cy = (r0 + r1) / 2;
    const out: Array<{ key: TileKey; d: number }> = [];
    for (let ty = Math.max(0, ty0); ty <= Math.min(rows - 1, ty1); ty++) {
        for (let tx = Math.max(0, tx0); tx <= Math.min(cols - 1, tx1); tx++) {
            out.push({ key: { level, tx, ty }, d: (tx + 0.5 - cx) ** 2 + (ty + 0.5 - cy) ** 2 });
        }
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.key);
}

/** Texel containing a coordinate in a tile, using the same maths as the fragment shader. */
export function tileTexelAt(key: TileKey, g: GridGeometry, lon: number, lat: number, T = MRMS_TILE_SIZE): { i: number; j: number; inside: boolean } {
    const s = 2 ** key.level;
    const tcx = (pixelCol(lon, g) - key.tx * T * s - (s - 1) / 2) / s;
    const tcy = (pixelRow(lat, g) - key.ty * T * s - (s - 1) / 2) / s;
    const i = Math.round(tcx), j = Math.round(tcy);
    const inside = i >= 0 && i < T && j >= 0 && j < T && pixelCol(lon, g) >= -0.5 && pixelCol(lon, g) < g.ni - 0.5 && pixelRow(lat, g) >= -0.5 && pixelRow(lat, g) < g.nj - 0.5;
    return { i, j, inside };
}


/**
 * Choose which texture draws each wanted slot, with no overlaps: the tile itself when ready, else the
 * nearest ready ancestor clipped to the slot (zooming in), else its ready descendants (zooming out).
 */
export function planDraws(wanted: TileKey[], isReady: (key: TileKey) => boolean, g: GridGeometry, T = MRMS_TILE_SIZE): Draw[] {
    const draws: Draw[] = [];
    const top = maxLevel(g);
    const descend = (key: TileKey) => {
        if (key.level === 0) return;
        for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) {
                const child: TileKey = { level: key.level - 1, tx: key.tx * 2 + dx, ty: key.ty * 2 + dy };
                const rect = tilePixelRect(child, g, T);
                if (isEmptyRect(rect)) continue;
                if (isReady(child)) draws.push({ tile: child, rect });
                else descend(child);
            }
        }
    };
    for (const slot of wanted) {
        const rect = tilePixelRect(slot, g, T);
        if (isEmptyRect(rect)) continue;
        if (isReady(slot)) { draws.push({ tile: slot, rect }); continue; }
        let covered = false;
        for (let k = 1; slot.level + k <= top; k++) {
            const ancestor: TileKey = { level: slot.level + k, tx: slot.tx >> k, ty: slot.ty >> k };
            if (isReady(ancestor)) { draws.push({ tile: ancestor, rect }); covered = true; break; }
        }
        if (!covered) descend(slot);
    }
    return draws;
}
