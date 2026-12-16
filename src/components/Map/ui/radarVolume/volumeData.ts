import { METERS_PER_DEGREE_LAT, gridCol, gridRow, type GridRect, type LatLngBounds } from '@edgewarn/web-utils/mrms';
import { verticalValue } from '@edgewarn/web-utils/mrms';
import type { VolumeRegion } from '../../layers/mrmsVolume/VolumeDataClient';
import type { FieldScale } from './volumeColor';

/** The part of a region the 3D view reads. */
type VolumeSource = Pick<VolumeRegion, 'rect' | 'data' | 'missing' | 'levels'>;

/**
 * Height model of the MRMS levels: three evenly spaced stretches (0.25 km, 0.5 km, 1 km). The shader
 * turns a height into a fractional level index with it, so no lookup table is needed.
 */
export interface LevelModel {
    /** Heights (km) where the spacing changes, first and last level included. */
    km: [number, number, number, number];
    /** Level index at each of those heights. */
    index: [number, number, number, number];
    count: number;
}

export function levelModel(heights: readonly number[]): LevelModel | null {
    const n = heights.length;
    if (n < 4) return null;
    const breaks = [0];
    for (let i = 1; i < n - 1; i++) {
        if (Math.abs((heights[i + 1] - heights[i]) - (heights[i] - heights[i - 1])) > 1e-9) breaks.push(i);
    }
    breaks.push(n - 1);
    if (breaks.length !== 4) return null;
    const model: LevelModel = {
        km: [heights[breaks[0]], heights[breaks[1]], heights[breaks[2]], heights[breaks[3]]],
        index: [breaks[0], breaks[1], breaks[2], breaks[3]],
        count: n,
    };
    return model;
}

/** Fractional level index for a height, the same maths the shader runs. */
export function levelIndexAt(model: LevelModel, km: number): number {
    const { km: h, index: i } = model;
    const seg = km <= h[1] ? 0 : km <= h[2] ? 1 : 2;
    return i[seg] + ((km - h[seg]) / (h[seg + 1] - h[seg])) * (i[seg + 1] - i[seg]);
}

export interface PreparedVolume {
    nx: number;
    ny: number;
    nl: number;
    /** Extent of the cropped block in km. */
    sizeKm: { x: number; y: number };
    heights: number[];
    /** RG8, `(k * ny + j) * nx + i` pairs: value code 0..255 over the scale, then 255 where there is data. Row j = 0 is north. */
    field: Uint8Array;
    /** Same layout, reflectivity (the field itself when the field is reflectivity). */
    refl: Uint8Array;
    /** RG8 column maximum of reflectivity, `j * nx + i`. */
    comp: Uint8Array;
    loadedLevels: number;
    hasMask: boolean;
}

function encode(values: Float32Array, scale: FieldScale, out: Uint8Array, offset: number): void {
    const span = scale.max - scale.min;
    for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (Number.isNaN(v)) { out[offset + i * 2] = 0; out[offset + i * 2 + 1] = 0; continue; }
        out[offset + i * 2] = Math.round(Math.min(1, Math.max(0, (v - scale.min) / span)) * 255);
        out[offset + i * 2 + 1] = 255;
    }
}

/** Cell rows and columns whose centres fall inside the box, inside the region (at least 2 x 2). */
export function cropToBox(box: LatLngBounds, rect: GridRect): GridRect {
    let c0 = Math.ceil(gridCol(box.west)), c1 = Math.floor(gridCol(box.east));
    let r0 = Math.ceil(gridRow(box.north)), r1 = Math.floor(gridRow(box.south));
    if (c1 <= c0) { c1 = c0 + 1; }
    if (r1 <= r0) { r1 = r0 + 1; }
    c0 = Math.max(rect.c0, c0); c1 = Math.min(rect.c1, c1);
    r0 = Math.max(rect.r0, r0); r1 = Math.min(rect.r1, r1);
    return { r0, r1: Math.max(r0, r1), c0, c1: Math.max(c0, c1) };
}

/** A level's cropped cell values, or null while it is not loaded (or has no file). */
function cropped(source: VolumeSource, k: number, crop: GridRect): Float32Array | null {
    const data = source.data[k];
    if (!data || source.missing[k]) return null;
    const cols = source.rect.c1 - source.rect.c0 + 1;
    const nx = crop.c1 - crop.c0 + 1, ny = crop.r1 - crop.r0 + 1;
    const out = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
        const from = (crop.r0 - source.rect.r0 + j) * cols + (crop.c0 - source.rect.c0);
        out.set(data.subarray(from, from + nx), j * nx);
    }
    return out;
}

/** Fills levels that are not usable by interpolating between the usable ones above and below. */
function fillGaps(layers: Array<Float32Array | null>, heights: readonly number[], cells: number): Float32Array[] {
    const usable = layers.map((l) => l !== null);
    const column = new Float32Array(layers.length);
    const filled = layers.map((l) => l ?? new Float32Array(cells).fill(NaN));
    if (usable.every(Boolean) || !usable.some(Boolean)) return filled;
    for (let cell = 0; cell < cells; cell++) {
        for (let k = 0; k < layers.length; k++) column[k] = layers[k] ? layers[k]![cell] : NaN;
        for (let k = 0; k < layers.length; k++) if (!usable[k]) filled[k][cell] = verticalValue(column, usable, heights, heights[k]);
    }
    return filled;
}

/** Everything the renderer uploads for a box, from the decoded levels. Null when there is nothing to draw yet. */
export function prepareVolume(opts: {
    box: LatLngBounds;
    region: VolumeSource;
    mask: VolumeSource | null;
    fieldScale: FieldScale;
    reflScale: FieldScale;
}): PreparedVolume | null {
    const { box, region, mask, fieldScale, reflScale } = opts;
    const crop = cropToBox(box, region.rect);
    const nx = crop.c1 - crop.c0 + 1, ny = crop.r1 - crop.r0 + 1;
    const nl = region.levels.length;
    const cells = nx * ny;
    const heights = region.levels.map((l) => l.levelKm);
    const isRefl = fieldScale.field === 'reflectivity';
    const loadedLevels = region.data.filter((d, i) => d && !region.missing[i]).length;
    if (loadedLevels === 0) return null;

    const fieldLayers = fillGaps(region.levels.map((_, k) => cropped(region, k, crop)), heights, cells);
    const reflSource = isRefl ? region : mask;
    const reflLayers = reflSource && reflSource.levels.length === nl
        ? fillGaps(reflSource.levels.map((_, k) => cropped(reflSource, k, crop)), heights, cells)
        : null;

    const field = new Uint8Array(cells * nl * 2);
    const refl = isRefl ? field : new Uint8Array(cells * nl * 2);
    const comp = new Uint8Array(cells * 2);
    const best = new Float32Array(cells).fill(NaN);
    for (let k = 0; k < nl; k++) {
        encode(fieldLayers[k], fieldScale, field, k * cells * 2);
        if (!isRefl && reflLayers) encode(reflLayers[k], reflScale, refl, k * cells * 2);
        const source = reflLayers ? reflLayers[k] : null;
        if (source) for (let c = 0; c < cells; c++) if (!Number.isNaN(source[c]) && !(source[c] <= best[c])) best[c] = source[c];
    }
    encode(best, reflScale, comp, 0);

    const midLat = (box.north + box.south) / 2;
    return {
        nx, ny, nl, heights, field, refl, comp, loadedLevels, hasMask: isRefl || reflLayers !== null,
        sizeKm: {
            x: (nx * 0.01 * METERS_PER_DEGREE_LAT * Math.cos((midLat * Math.PI) / 180)) / 1000,
            y: (ny * 0.01 * METERS_PER_DEGREE_LAT) / 1000,
        },
    };
}
