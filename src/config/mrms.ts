import { isPhoneClass, type DeviceEnv } from '../utils/helpers/device.ts';

/** Interior texels per tile side. Every tile texture is TILE_SIZE + 2 * TILE_HALO wide. */
export const MRMS_TILE_SIZE = 512;
/** Texels copied from each neighbouring tile so bilinear sampling never needs a second texture. */
export const MRMS_TILE_HALO = 1;

const MB = 1024 * 1024;

interface MrmsBudgets {
    /** Compressed .grib2.gz files kept on disk in Cache Storage. */
    gzCacheBytes: number;
    gzCacheMaxAgeMs: number;
    /** Decoded tile bytes resident on the GPU (non-pinned tiles are evicted LRU past this). */
    gpuTileBytes: number;
    /** Decode workers running at once. */
    workerCount: number;
    /** Playback frames prefetched beyond the current one. */
    prefetchFrames: number;
}

export const MRMS_BUDGETS_DESKTOP: MrmsBudgets = {
    gzCacheBytes: 400 * MB,
    gzCacheMaxAgeMs: 6 * 3600_000,
    gpuTileBytes: 192 * MB,
    workerCount: 3,
    prefetchFrames: 3,
};

export const MRMS_BUDGETS_PHONE: MrmsBudgets = {
    gzCacheBytes: 150 * MB,
    gzCacheMaxAgeMs: 6 * 3600_000,
    gpuTileBytes: 64 * MB,
    workerCount: 1,
    prefetchFrames: 1,
};

/** Bump to purge every client's compressed-file cache on the next load. */
export const MRMS_GZ_CACHE_VERSION = 'mrms-gz-v1';

export function getMrmsBudgets(env: DeviceEnv): MrmsBudgets {
    const base = isPhoneClass(env) ? MRMS_BUDGETS_PHONE : MRMS_BUDGETS_DESKTOP;
    if (base.workerCount > 1 && env.hardwareConcurrency !== undefined) {
        return { ...base, workerCount: Math.max(1, Math.min(base.workerCount, env.hardwareConcurrency - 1)) };
    }
    return base;
}

/** Newest files kept per product: the timeline is just these. */
export const MRMS_TIMELINE_FRAMES = 4;
