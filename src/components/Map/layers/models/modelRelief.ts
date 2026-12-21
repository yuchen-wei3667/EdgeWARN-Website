import { isPackedTypeField, levelLayout, tileTexels, type GridProjection, type ModelFieldDef } from '@edgewarn/web-utils/models';
import type { ModelGrid } from '@edgewarn/web-utils/grib2';
import type { Colormap } from '@/types';
import { clamp } from '@edgewarn/web-utils/geo';
import { mercatorX, mercatorY } from '@/utils/helpers/geo';
import type { ModelTileKey } from '@/utils/models/protocol';
import type { ReliefView } from '@/types/layers';

export type { ReliefView };

/**
 * The 3D height view of a model field: the field drawn as a surface whose height is its value, coloured by its own
 * scale. The height scale multiplies a base height that keeps the tallest value at about the same share of the map's
 * height at any zoom, so the relief reads the same over CONUS and over a county.
 */

export const RELIEF_MIN_SCALE = 0.25;
export const RELIEF_MAX_SCALE = 3;
export const RELIEF_SCALE_STEP = 0.25;
export const RELIEF_DEFAULT_SCALE = 1;
/** Share of the map's height the top of the colour scale stands at, at a height scale of 1. */
export const RELIEF_SCREEN_SHARE = 0.16;
/** The camera the 3D view tilts to: steep enough to read heights, shallow enough to keep the field in view. */
export const RELIEF_CAMERA = { pitch: 55, bearing: -15 } as const;
/** How long the camera takes to tilt in or out. */
export const RELIEF_CAMERA_MS = 900;
/** MapLibre's world size at zoom 0, in CSS pixels. */
const WORLD_TILE_PX = 512;
/** Most mesh cells along one side of a tile: one vertex per texel of a full-detail tile (256 texels, plus the one past each side), and no more than 65,536 vertices for 16-bit indices. */
const RELIEF_MAX_CELLS = 255;

export const clampReliefScale = (scale: number): number =>
    Number.isFinite(scale) ? clamp(Math.round(scale / RELIEF_SCALE_STEP) * RELIEF_SCALE_STEP, RELIEF_MIN_SCALE, RELIEF_MAX_SCALE) : RELIEF_DEFAULT_SCALE;

/** The field families the 3D view is limited to, by label: geopotential height, snowfall, 1-h precipitation and precipitation rate, wind. */
const GEOPOTENTIAL_HEIGHT = /^\d+ mb (Geopotential )?Height$/i;
const SNOWFALL = /snowfall/i;
/** Snow on the ground, matched on its own so it does not ride on the snowfall pattern. */
const SNOW_COVER = /^Snow (Depth|Water Equivalent|Cover)$/i;
const PRECIPITATION = /^1-h Precipitation|Precipitation Rate|^Rain Rate/i;
const WIND = /\bwind\b/i;

/**
 * Whether a field stands as heights in the 3D view. Every field tilts the map, but only geopotential height, snowfall,
 * snow depth, SWE, snow cover, 1-h precipitation, precipitation rate
 * and wind do. Within those, categories and a type packed with its rate have no order to rise by, and a colour scale
 * made of segments packs several ramps into one range, so their heights would mean nothing.
 */
export function supportsRelief(field: ModelFieldDef | null, colormap: Colormap | null = null): boolean {
    if (!field || field.kind === 'categorical' || isPackedTypeField(field)) return false;
    const label = field.label;
    const inFamily = GEOPOTENTIAL_HEIGHT.test(label) || SNOWFALL.test(label) || SNOW_COVER.test(label) || PRECIPITATION.test(label)
        || (field.quantity === 'speed' && WIND.test(label));
    return inFamily && !/probability/i.test(label) && !(colormap?.segments?.length);
}

/** The height, in web-mercator units (a world is 1 wide), that the top of the colour scale reaches. */
export function reliefHeight(zoom: number, mapHeightCss: number, scale: number): number {
    if (!(scale > 0) || !(mapHeightCss > 0)) return 0;
    return (mapHeightCss * RELIEF_SCREEN_SHARE * scale) / (WORLD_TILE_PX * 2 ** zoom);
}

/** The `relief` link value: `1`, `1.5`; null when absent or not a height scale. */
export function parseReliefParam(text: string | null): number | null {
    if (text === null) return null;
    const value = text === '' || text === 'on' ? RELIEF_DEFAULT_SCALE : Number(text);
    return Number.isFinite(value) && value > 0 ? clampReliefScale(value) : null;
}

export const formatReliefParam = (scale: number): string => String(clampReliefScale(scale));

/** "1.5×": a height scale as the control reads it out. */
export const reliefScaleLabel = (scale: number): string => `${Number(clampReliefScale(scale).toFixed(2))}×`;

/** A tile's relief mesh: per vertex mercator x, mercator y, latitude, grid i and grid j; triangles as 16-bit indices. */
interface ReliefMeshData { vertices: Float32Array; indices: Uint16Array }
export const RELIEF_VERTEX_FLOATS = 5;

/** `n + 1` evenly spaced positions from `a` to `b`, with cells at most `step` wide. */
function evenLines(a: number, b: number, step: number): number[] {
    const n = Math.max(1, Math.ceil((b - a) / step - 1e-9));
    return Array.from({ length: n + 1 }, (_, k) => a + ((b - a) * k) / n);
}

/**
 * The surface of one tile: a lattice of constant grid i and j over the tile's interior and one texel past it on every
 * side (the fragment shader's owner test keeps each pixel to one tile, as in the flat view), each vertex carrying its
 * grid position so the vertex shader reads its height straight from the tile's texture. About one vertex per texel,
 * so the height follows the field's own resolution. Longitudes are unwrapped across the tile, so a tile over the
 * antimeridian lies in one piece. Null where the projection has no inverse for part of the tile (a pole).
 */
export function reliefMeshData(grid: Pick<ModelGrid, 'nx' | 'ny'>, proj: Pick<GridProjection, 'inverse'>, factors: readonly number[], key: ModelTileKey): ReliefMeshData | null {
    const f = factors[key.level];
    const layout = levelLayout(key.level, grid.nx, grid.ny, factors);
    const { c0, r0, c1, r1 } = tileTexels(layout, key.tx, key.ty);
    const i0 = c0 * f - 0.5 - f, i1 = Math.min(c1 * f, grid.nx) - 0.5 + f;
    const j0 = r0 * f - 0.5 - f, j1 = Math.min(r1 * f, grid.ny) - 0.5 + f;
    const texels = Math.max(i1 - i0, j1 - j0) / f;
    // Not rounded up to whole texels: a 258-texel tile with a 255-cell cap would otherwise take every second texel.
    const step = f * Math.max(1, texels / RELIEF_MAX_CELLS);
    const is = evenLines(i0, i1, step);
    const js = evenLines(j0, j1, step);
    const cols = is.length, rows = js.length;
    const vertices = new Float32Array(cols * rows * RELIEF_VERTEX_FLOATS);
    let reference: number | null = null;
    for (let b = 0; b < rows; b++) {
        for (let a = 0; a < cols; a++) {
            const [lat, lngRaw] = proj.inverse(is[a], js[b]);
            if (!Number.isFinite(lat) || !Number.isFinite(lngRaw)) return null;
            reference ??= lngRaw;
            const lng = lngRaw + 360 * Math.round((reference - lngRaw) / 360);
            const y = clamp(lat, -90, 90);
            const at = (b * cols + a) * RELIEF_VERTEX_FLOATS;
            vertices[at] = mercatorX(lng);
            vertices[at + 1] = mercatorY(clamp(y, -85.0511, 85.0511));
            vertices[at + 2] = y;
            vertices[at + 3] = is[a];
            vertices[at + 4] = js[b];
        }
    }
    const indices = new Uint16Array((cols - 1) * (rows - 1) * 6);
    let k = 0;
    for (let b = 0; b + 1 < rows; b++) {
        for (let a = 0; a + 1 < cols; a++) {
            const v00 = b * cols + a, v10 = v00 + 1, v01 = v00 + cols, v11 = v01 + 1;
            indices[k++] = v00; indices[k++] = v10; indices[k++] = v01;
            indices[k++] = v10; indices[k++] = v11; indices[k++] = v01;
        }
    }
    return { vertices, indices };
}

export const RELIEF_OFF: ReliefView = { on: false, scale: RELIEF_DEFAULT_SCALE };

/** The height scale a field layer draws with: null while the view is flat. */
export const reliefScaleOf = (view: ReliefView): number | null => (view.on ? clampReliefScale(view.scale) : null);

/** A change from the control, applied to the view: the scale is clamped to its steps. */
export function nextReliefView(view: ReliefView, patch: Partial<ReliefView>): ReliefView {
    const next = { on: patch.on ?? view.on, scale: patch.scale === undefined ? view.scale : clampReliefScale(patch.scale) };
    return next.on === view.on && next.scale === view.scale ? view : next;
}
