/**
 * Cursor sampling for the GIBS sea surface temperature raster. GIBS colours the pixels server-side,
 * so there is no scalar grid in the browser to read: the value comes from the tile image's own pixel
 * at the cursor, mapped back through the colormap the legend draws.
 *
 * Tiles are decoded once each and kept small in number; a miss returns null and starts the decode,
 * so the next mouse move (a fraction of a second later) has it.
 */

import { GIBS_LAYERS, GIBS_SST_COLORMAP, gibsMatrixMaxZoom, gibsTileUrl } from '@/config/gibs';

const TILE_PX = 256;
const MAX_TILES = 24;
/** Squared RGB distance beyond which the pixel is not on the ramp (antialiasing, labels, no data). */
const MAX_DISTANCE_SQ = 45 * 45;
/** GIBS writes land as fully transparent black. */
const MIN_ALPHA = 8;

const tiles = new Map<string, ImageData | null>();
const loading = new Set<string>();

/** The ramp value whose colour is closest to a pixel, or null when the pixel is off the ramp. */
export function sstValueForPixel(r: number, g: number, b: number, alpha = 255): number | null {
    if (alpha < MIN_ALPHA) return null;
    let best: { value: number; distance: number } | null = null;
    for (const stop of GIBS_SST_COLORMAP.thresholds) {
        const [sr, sg, sb] = stop.rgb;
        const distance = (sr - r) ** 2 + (sg - g) ** 2 + (sb - b) ** 2;
        if (!best || distance < best.distance) best = { value: stop.value, distance };
    }
    if (!best || best.distance > MAX_DISTANCE_SQ) return null;
    return best.value;
}

/** Whole tile covering a point at `z`, plus the fraction across it. */
export function lonLatToTile(lat: number, lon: number, z: number): { x: number; y: number; fx: number; fy: number } {
    const n = 2 ** z;
    const xUnit = (lon + 180) / 360;
    const latRad = (lat * Math.PI) / 180;
    const yUnit = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;
    const x = Math.min(n - 1, Math.max(0, Math.floor(xUnit * n)));
    const y = Math.min(n - 1, Math.max(0, Math.floor(yUnit * n)));
    return { x, y, fx: xUnit * n - x, fy: yUnit * n - y };
}

function tileUrl(z: number, x: number, y: number): string {
    return gibsTileUrl(GIBS_LAYERS.sst)
        .replace('{z}', String(z))
        .replace('{y}', String(y))
        .replace('{x}', String(x));
}

function readPixels(bitmap: ImageBitmap): ImageData | null {
    const { width, height } = bitmap;
    if (typeof OffscreenCanvas === 'function') {
        const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
        if (!context) return null;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, width, height);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, width, height);
}

async function loadTile(z: number, x: number, y: number): Promise<void> {
    const key = `${z}/${x}/${y}`;
    if (loading.has(key)) return;
    loading.add(key);
    try {
        const response = await fetch(tileUrl(z, x, y));
        if (!response.ok) return;
        const bitmap = await createImageBitmap(await response.blob());
        const image = readPixels(bitmap);
        bitmap.close();
        tiles.set(key, image);
        while (tiles.size > MAX_TILES) {
            const oldest = tiles.keys().next().value;
            if (oldest === undefined) break;
            tiles.delete(oldest);
        }
    } catch {
        // A failed decode leaves the tile unset; the next hover tries again.
    } finally {
        loading.delete(key);
    }
}

/** Sea surface temperature (°C) under a point, or null until its tile has decoded. */
export function sampleSstAt(lat: number, lon: number): number | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const z = gibsMatrixMaxZoom(GIBS_LAYERS.sst);
    const { x, y, fx, fy } = lonLatToTile(lat, lon, z);
    const key = `${z}/${x}/${y}`;
    const image = tiles.get(key);
    if (!image) {
        void loadTile(z, x, y);
        return null;
    }
    const px = Math.min(TILE_PX - 1, Math.floor(fx * TILE_PX));
    const py = Math.min(TILE_PX - 1, Math.floor(fy * TILE_PX));
    const offset = (py * image.width + px) * 4;
    return sstValueForPixel(
        image.data[offset],
        image.data[offset + 1],
        image.data[offset + 2],
        image.data[offset + 3],
    );
}
