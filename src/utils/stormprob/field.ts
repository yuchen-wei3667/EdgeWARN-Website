/**
 * The StormProb swept probability field (`EWSPv2U1`) from EdgeWARN Core: parsing, picking the field
 * for a frame, and turning it into an RGBA image MapLibre can drape. Layout, from Core's
 * `src/EdgeWARN/stormprob/field.py` (`encode_field`): a plain 64-byte little-endian header, then a
 * gzip stream of `uint8[rows][cols]` member counts, row 0 the northernmost. The crop origin is the
 * centre of the crop's north-west pixel. Probability is `count / ensembleSize`.
 */
import { findClosestTimestamp } from '@edgewarn/web-utils/time';
import { normalizeLongitude } from '@edgewarn/web-utils/geo';
import { mapValueToRgba } from '@edgewarn/web-utils/colormap';
import type { Colormap } from '@/types';
import { latFromMercatorY, mercatorY } from '@/utils/helpers/geo';

const MAGIC = 'EWSPv2U1';
const HEADER_BYTES = 64;
const FLAG_ACTIVE_CROP = 1;
/** Widest image side handed to MapLibre; 4096 is the texture limit on many phones. */
const MAX_IMAGE_SIDE = 4096;
/** Pixel budget for one image, so building and encoding it stays quick on a large crop. */
const MAX_IMAGE_PIXELS = 8_000_000;
/** Output pixels per grid cell on small crops: enough for bilinear sampling to hide the grid. */
const MAX_UPSAMPLE = 3;
/** Binomial [1 4 6 4 1] taps; two passes per axis give a Gaussian of about 1.4 cells (1.4 km). */
const SMOOTH_TAPS = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
const SMOOTH_PASSES = 2;
/** Probability (0-1) below which the image is clear, and above which it is fully opaque. */
const FADE_FROM = 0.02;
const FADE_TO = 0.05;
/** Colour lookup steps across 0-100%. */
const LUT_STEPS = 256;

interface StormProbField {
    analysisMs: number;
    windowStartMinutes: number;
    windowEndMinutes: number;
    ensembleSize: number;
    cellCount: number;
    /** Grid spacing in degrees. */
    dLat: number;
    dLon: number;
    /** Centre of the crop's north-west pixel, longitude in -180..180. */
    cropLat: number;
    cropLon: number;
    rows: number;
    cols: number;
    /** Member counts, row 0 the northernmost. Empty when no cell contributed. */
    counts: Uint8Array;
}

/**
 * Parse an `EWSPv2U1` header and its already inflated count plane. Throws on a wrong magic or a plane
 * of the wrong size.
 */
function parseStormProbField(header: Uint8Array, counts: Uint8Array): StormProbField {
    if (header.byteLength < HEADER_BYTES) throw new Error('StormProb field is shorter than its header');
    const magic = String.fromCharCode(...header.subarray(0, 8));
    if (magic !== MAGIC) throw new Error(`Unexpected StormProb field magic "${magic}"`);
    const view = new DataView(header.buffer, header.byteOffset, HEADER_BYTES);
    const flags = view.getUint32(28, true);
    const rows = view.getUint32(56, true);
    const cols = view.getUint32(60, true);
    const active = (flags & FLAG_ACTIVE_CROP) !== 0 && rows > 0 && cols > 0;
    if (active && counts.byteLength !== rows * cols) {
        throw new Error(`StormProb field body has ${counts.byteLength} counts; expected ${rows * cols}`);
    }
    return {
        analysisMs: Number(view.getBigUint64(8, true)),
        windowStartMinutes: view.getUint16(16, true),
        windowEndMinutes: view.getUint16(18, true),
        ensembleSize: view.getUint16(20, true),
        cellCount: view.getUint32(24, true),
        dLat: view.getFloat32(40, true),
        dLon: view.getFloat32(44, true),
        cropLat: view.getFloat32(48, true),
        cropLon: normalizeLongitude(view.getFloat32(52, true)),
        rows: active ? rows : 0,
        cols: active ? cols : 0,
        counts: active ? counts : new Uint8Array(0),
    };
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decode a whole artifact as served: the plain header, then the gzip count plane (absent on a quiet scan). */
export async function decodeStormProbField(payload: Uint8Array): Promise<StormProbField> {
    const header = payload.subarray(0, HEADER_BYTES);
    const body = payload.subarray(HEADER_BYTES);
    return parseStormProbField(header, body.byteLength > 0 ? await gunzip(body) : new Uint8Array(0));
}

/**
 * Published field timestamps, newest first, or null when this Core has no StormProb route (older
 * releases answer 404, a Core without the edgewarn service 503).
 */
export async function fetchStormProbTimestamps(baseUrl: string, route: string, signal?: AbortSignal): Promise<string[] | null> {
    const out: string[] = [];
    let cursor: string | null = null;
    do {
        const url = new URL(`${baseUrl}${route}`, globalThis.location?.href);
        if (cursor) url.searchParams.set('cursor', cursor);
        const response = await fetch(url, { signal });
        if (!response.ok) return null;
        const body = await response.json() as { data?: unknown; meta?: { nextCursor?: string | null } };
        if (!Array.isArray(body.data)) return null;
        out.push(...body.data.filter((ts): ts is string => typeof ts === 'string'));
        cursor = body.meta?.nextCursor ?? null;
    } while (cursor);
    return out;
}

export async function fetchStormProbField(baseUrl: string, route: string, timestamp: string, signal?: AbortSignal): Promise<StormProbField> {
    const response = await fetch(new URL(`${baseUrl}${route}/${encodeURIComponent(timestamp)}`, globalThis.location?.href), { signal });
    if (!response.ok) throw new Error(`StormProb field ${timestamp}: HTTP ${response.status}`);
    return decodeStormProbField(new Uint8Array(await response.arrayBuffer()));
}

/** The field for a map frame: the published one closest to it, within the tolerance. */
export function pickStormProbTimestamp(frame: string | null, published: readonly string[], toleranceMs: number): string | null {
    if (!frame || published.length === 0) return null;
    return findClosestTimestamp(frame, [...published], toleranceMs);
}

export interface StormProbImage {
    width: number;
    height: number;
    rgba: Uint8ClampedArray<ArrayBuffer>;
    /** MapLibre image corners: top-left, top-right, bottom-right, bottom-left as [lon, lat]. */
    coordinates: [[number, number], [number, number], [number, number], [number, number]];
    /** The drawn (smoothed) probability, 0-1, at a point; null outside the crop or where the image is clear. */
    probabilityAt: (lat: number, lon: number) => number | null;
}

/** Bilinear sample of a row-major plane at fractional cell indices, clamped to its edges. */
function bilinear(plane: Float32Array, rows: number, cols: number, rowF: number, colF: number): number {
    const r = Math.min(rows - 1, Math.max(0, rowF));
    const c = Math.min(cols - 1, Math.max(0, colF));
    const r0 = Math.floor(r);
    const c0 = Math.floor(c);
    const r1 = Math.min(rows - 1, r0 + 1);
    const c1 = Math.min(cols - 1, c0 + 1);
    const fy = r - r0;
    const fx = c - c0;
    const upper = plane[r0 * cols + c0] * (1 - fx) + plane[r0 * cols + c1] * fx;
    const lower = plane[r1 * cols + c0] * (1 - fx) + plane[r1 * cols + c1] * fx;
    return upper * (1 - fy) + lower * fy;
}

/** Separable binomial blur of a probability plane, in place. Edges clamp, so mass is not lost there. */
function smooth(plane: Float32Array, rows: number, cols: number): void {
    const radius = (SMOOTH_TAPS.length - 1) / 2;
    const line = new Float32Array(Math.max(rows, cols));
    for (let pass = 0; pass < SMOOTH_PASSES; pass += 1) {
        for (let r = 0; r < rows; r += 1) {
            const base = r * cols;
            line.set(plane.subarray(base, base + cols));
            for (let c = 0; c < cols; c += 1) {
                let sum = 0;
                for (let k = -radius; k <= radius; k += 1) sum += SMOOTH_TAPS[k + radius] * line[Math.min(cols - 1, Math.max(0, c + k))];
                plane[base + c] = sum;
            }
        }
        for (let c = 0; c < cols; c += 1) {
            for (let r = 0; r < rows; r += 1) line[r] = plane[r * cols + c];
            for (let r = 0; r < rows; r += 1) {
                let sum = 0;
                for (let k = -radius; k <= radius; k += 1) sum += SMOOTH_TAPS[k + radius] * line[Math.min(rows - 1, Math.max(0, r + k))];
                plane[r * cols + c] = sum;
            }
        }
    }
}

/**
 * Colour the field as a smooth surface: the probability plane is blurred by about a kilometre and a
 * half, sampled bilinearly at up to three pixels per cell on even web-mercator rows (MapLibre stretches
 * an image linearly in mercator, the grid is even in latitude), coloured along the colormap's ramp, and
 * faded in at its low edge. Returns null when nothing is covered.
 */
export function stormProbImage(field: StormProbField, colormap: Colormap): StormProbImage | null {
    const { rows, cols, counts, ensembleSize } = field;
    if (rows === 0 || cols === 0 || ensembleSize === 0) return null;

    const plane = new Float32Array(rows * cols);
    for (let i = 0; i < plane.length; i += 1) plane[i] = Math.min(counts[i], ensembleSize) / ensembleSize;
    smooth(plane, rows, cols);

    const ramp: Colormap = { ...colormap, interpolate: true };
    const lut = new Uint8ClampedArray(LUT_STEPS * 4);
    for (let i = 0; i < LUT_STEPS; i += 1) {
        const p = i / (LUT_STEPS - 1);
        const [r, g, b, a] = mapValueToRgba(Math.max(p * 100, colormap.thresholds[0].value), ramp, colormap.range);
        const fade = Math.min(1, Math.max(0, (p - FADE_FROM) / (FADE_TO - FADE_FROM)));
        lut.set([r, g, b, Math.round(fade * a)], i * 4);
    }

    const north = field.cropLat + field.dLat / 2;
    const south = north - rows * field.dLat;
    const west = field.cropLon - field.dLon / 2;
    const east = west + cols * field.dLon;
    const top = mercatorY(north);
    const span = mercatorY(south) - top;
    const scale = Math.min(MAX_UPSAMPLE, MAX_IMAGE_SIDE / Math.max(rows, cols), Math.sqrt(MAX_IMAGE_PIXELS / (rows * cols)));
    const width = Math.max(1, Math.round(cols * scale));
    const height = Math.max(1, Math.round(rows * scale));

    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        const lat = latFromMercatorY(top + ((y + 0.5) / height) * span);
        const rowF = (north - lat) / field.dLat - 0.5;
        for (let x = 0; x < width; x += 1) {
            // Cell centres sit at whole fractional indices.
            const p = bilinear(plane, rows, cols, rowF, ((x + 0.5) / width) * cols - 0.5);
            if (p <= FADE_FROM) continue;
            const i = Math.round(Math.min(1, p) * (LUT_STEPS - 1)) * 4;
            rgba.set(lut.subarray(i, i + 4), (y * width + x) * 4);
        }
    }
    const probabilityAt = (lat: number, lon: number): number | null => {
        const wrapped = normalizeLongitude(lon);
        if (!(lat <= north && lat >= south && wrapped >= west && wrapped <= east)) return null;
        const p = bilinear(plane, rows, cols, (north - lat) / field.dLat - 0.5, (wrapped - west) / field.dLon - 0.5);
        return p > FADE_FROM ? Math.min(1, p) : null;
    };
    return { width, height, rgba, coordinates: [[west, north], [east, north], [east, south], [west, south]], probabilityAt };
}
