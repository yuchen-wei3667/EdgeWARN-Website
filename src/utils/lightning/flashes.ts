import type { GlmFile } from '@edgewarn/web-utils/goes';
import { physicalOf, type GridInfo, type PackedRow, type RowSink } from '@edgewarn/web-utils/grib2';
import { GLM_EAST_LONGITUDES, LIGHTNING_MIN_OPACITY, LIGHTNING_WINDOW_MS } from '../../config/obsLayers.ts';

export type GlmSlot = 'east' | 'west';

/** One flash on the map, from either source. */
export interface Flash {
    source: 'glm' | 'nldn';
    lat: number;
    lon: number;
    /** GLM: the flash's first optical event. NLDN: the end of the minute that counted it. */
    timeMs: number;
    /** GLM only. */
    satellite?: string;
    energyJ?: number | null;
    areaM2?: number | null;
}

const isEastLongitude = (lon: number): boolean => lon >= GLM_EAST_LONGITUDES.west && lon < GLM_EAST_LONGITUDES.east;

/** A GLM file's good-quality flashes on the side of the split that `slot` supplies. */
export function glmFlashes(file: GlmFile, slot: GlmSlot): Flash[] {
    return file.flashes
        .filter((flash) => flash.quality === 0 && isEastLongitude(flash.lon) === (slot === 'east'))
        .map(({ lat, lon, timeMs, energyJ, areaM2 }) => ({ source: 'glm', lat, lon, timeMs, energyJ, areaM2, satellite: file.satellite }));
}

/**
 * One flash at the centre of every NLDN grid cell with a positive density. The CONUS grid is almost all
 * zeros, so only those cells are kept.
 */
export function nldnSink(timeMs: number): RowSink & { flashes: Flash[] } {
    const flashes: Flash[] = [];
    let grid: GridInfo;
    return {
        flashes,
        begin(next: GridInfo) {
            if (next.scanMode !== 0) throw new Error(`Unsupported scan mode ${next.scanMode}`);
            grid = next;
            return undefined;
        },
        row(y: number, src: PackedRow) {
            // A packed zero is the reference value, which is the file's "no data" (-1).
            for (let x = 0; x < grid.ni; x++) {
                if (src[x] === 0 || !(physicalOf(src[x], grid) > 0)) continue;
                const lon = grid.lon1 + x * grid.di;
                flashes.push({ source: 'nldn', lat: grid.lat1 - y * grid.dj, lon: lon > 180 ? lon - 360 : lon, timeMs });
            }
            return undefined;
        },
    };
}

/**
 * The flashes of the window ending at `timeMs` as map points, oldest first so newer ones draw on top, NLDN
 * over GLM. Opacity falls from one at the map time to the minimum at the window's start.
 */
export function lightningFeatures(flashes: readonly Flash[], timeMs: number): GeoJSON.FeatureCollection<GeoJSON.Point> {
    const features = flashes
        .filter((flash) => flash.timeMs <= timeMs && flash.timeMs > timeMs - LIGHTNING_WINDOW_MS)
        .sort((a, b) => Number(a.source === 'nldn') - Number(b.source === 'nldn') || a.timeMs - b.timeMs)
        .map((flash): GeoJSON.Feature<GeoJSON.Point> => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [flash.lon, flash.lat] },
            properties: {
                ...flash,
                opacity: Number((1 - ((timeMs - flash.timeMs) / LIGHTNING_WINDOW_MS) * (1 - LIGHTNING_MIN_OPACITY)).toFixed(3)),
            },
        }));
    return { type: 'FeatureCollection', features };
}
