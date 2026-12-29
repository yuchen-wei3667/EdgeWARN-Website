/**
 * GOES ABI imagery from NOAA's public buckets, decoded in the browser. Independent of the MRMS config by
 * design: GOES shares no modules with the MRMS stack.
 */
import { isPhoneClass, type DeviceEnv } from '../utils/helpers/device.ts';

/**
 * The two operational GOES positions: East over 75°W, West over 137°W. Which satellite holds one changes over time;
 * `goesSatelliteFor` in web-utils says which it is, and with it the bucket.
 */
export type GoesSatellite = 'east' | 'west';
export const DEFAULT_GOES_SATELLITE: GoesSatellite = 'east';
export const GOES_SATELLITE_NAMES: Readonly<Record<GoesSatellite, string>> = { east: 'GOES-East', west: 'GOES-West' };
export const isGoesSatellite = (value: unknown): value is GoesSatellite => value === 'east' || value === 'west';

/** Scan mode in file names. If a listing comes back empty, the listing reads the live mode from the keys. */
export const GOES_SCAN_MODE = '6';

/** Interior texels per tile side. Every texture is GOES_TILE_SIZE + 2 * GOES_TILE_HALO wide. */
export const GOES_TILE_SIZE = 512;
/** Texels copied from each neighbouring tile so bilinear sampling never needs a second texture. */
export const GOES_TILE_HALO = 1;

/** Tiles waiting in the worker for an idle moment to be written to disk; past this the oldest are not kept. */
export const GOES_TILE_WRITE_QUEUE_BYTES = 32 * 1024 * 1024;

/** Files at most this size are read whole (one request, one cache entry). */
export const GOES_WHOLE_FILE_BYTES = 8 * 1024 * 1024;
/** Chunk ranges at most this far apart in a file are read in one request (index blocks of a few KB sit between them). */
export const GOES_MERGE_GAP_BYTES = 32 * 1024;
/** Merged requests stop growing here, so a large tile row still arrives over several connections. */
export const GOES_MERGE_RUN_BYTES = 4 * 1024 * 1024;
/** First metadata read per product family. MCMIP headers run to ~2.6 MB. */
export const GOES_HEAD_BYTES = { cmip: 256 * 1024, mcmip: 3 * 1024 * 1024 } as const;

/**
 * Reads past the head are single chunk-index nodes (2.6 KB each, one every 4 MB of a 0.5 km file), so each fetches a
 * small block: in blocks of 512 KB, the index of one C02 scan cost 9 MB.
 */
export const GOES_BLOCK_BYTES = 32 * 1024;

/** Scans retained per sector in each cursor-centered timeline window. */
export const GOES_TIMELINE_FRAMES = { C: 4, F: 4, M1: 4, M2: 4 } as const;

/** A mesoscale sector whose newest scan is older than this is shown as paused. */
export const GOES_MESO_STALE_MS = 10 * 60_000;

const MB = 1024 * 1024;

interface GoesBudgets {
    /**
     * Drawn tiles kept on disk in Cache Storage, deflated: a band layer's decoded tiles (by the worker) and a
     * composite's fused RGBA tiles (by the page). Raw file bytes are never kept on disk.
     */
    tileCacheBytes: number;
    tileCacheMaxAgeMs: number;
    /** Compressed file bytes kept in the worker heap between jobs. */
    memoryCacheBytes: number;
    /** Decoded tile bytes resident on the GPU (non-pinned tiles are evicted LRU past this). */
    gpuTileBytes: number;
    workerCount: number;
    /** Band fetches in flight per worker. S3 allows 6 connections per host and listings need one. */
    fetchConcurrency: number;
    /** Playback frames prefetched beyond the current one. */
    prefetchFrames: number;
    /** Parsed file metadata kept per worker. */
    metaCacheFiles: number;
}

export const GOES_BUDGETS_DESKTOP: GoesBudgets = {
    tileCacheBytes: 1024 * MB,
    tileCacheMaxAgeMs: 6 * 3600_000,
    memoryCacheBytes: 16 * MB,
    gpuTileBytes: 96 * MB,
    workerCount: 1,
    fetchConcurrency: 4,
    prefetchFrames: 3,
    metaCacheFiles: 8,
};

const GOES_BUDGETS_PHONE: GoesBudgets = {
    tileCacheBytes: 512 * MB,
    tileCacheMaxAgeMs: 6 * 3600_000,
    memoryCacheBytes: 16 * MB,
    gpuTileBytes: 32 * MB,
    workerCount: 1,
    fetchConcurrency: 4,
    prefetchFrames: 1,
    metaCacheFiles: 8,
};

/**
 * Bump to purge every client's GOES tile cache on the next load (also after changing a fusion recipe).
 * Opening it deletes every other `goes-` cache, which removes the old raw-bytes cache `goes-bands-v1`.
 */
export const GOES_TILE_CACHE_VERSION = 'goes-tiles-v1';

export function getGoesBudgets(env: DeviceEnv): GoesBudgets {
    return isPhoneClass(env) ? GOES_BUDGETS_PHONE : GOES_BUDGETS_DESKTOP;
}
