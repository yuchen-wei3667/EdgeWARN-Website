/**
 * Weather models (HRRR, RRFS, REFS, NBM...) from NOAA's public buckets, decoded in the browser.
 * Independent of the MRMS and GOES configs by design: the model stack shares no modules with those
 * stacks. Which models exist is configured in `src/config/models/`; this file holds what applies to all.
 */
import { isPhoneClass, type DeviceEnv } from '../utils/helpers/device.ts';

/**
 * Three levels of detail everywhere: L0 native, L1 about 6 km, L2 about 9 km. The cells merged per texel
 * at each are derived from the model's grid spacing (`levelTargetsKm` in its config), so they are not here.
 */
export type ModelLevel = 0 | 1 | 2;
export const MODEL_COARSEST_LEVEL: ModelLevel = 2;

/**
 * Use the coarsest level whose texel is at most this many CSS pixels on screen: L2 at CONUS zoom
 * (z3-4), L1 at z5, L0 from z6. CSS rather than device pixels so high-DPI screens do not pay 4x memory.
 */
export const MODEL_LOD_MAX_TEXEL_PX = 3.5;
/** A level change needs the texel size to cross the threshold by this fraction. */
export const MODEL_LOD_HYSTERESIS = 0.15;
/** Viewport padding (fraction of its size per side) when listing tiles. */
export const MODEL_VIEW_PADDING = 0.25;

/** Cycles offered in the run picker. */
export const MODEL_RUN_PICKER_CYCLES = 6;
/** How often an incomplete newest run is re-listed. */
export const MODEL_RELIST_MS = 5 * 60_000;

/**
 * How much longer a forecast step is held than an observed frame during playback, for a model whose
 * forecast steps are an hour apart. A 15-minute product has four times as many steps in the same
 * stretch of forecast time, so each is held a quarter as long to keep the model-time rate the same.
 */
export const MODEL_FORECAST_DWELL_MULTIPLIER = 5;

/**
 * A step that follows its predecessor after longer than the model's usual step (NBM goes from hourly to
 * 3-hourly to 6-hourly) is held longer in proportion, up to this many times the usual hold, so a
 * 6-hourly tail does not stall playback.
 */
export const MODEL_FORECAST_DWELL_MAX_GAP_RATIO = 3;

/**
 * The dwell multiplier for a model whose forecast steps are `stepMinutes` apart. `gapMinutes` is the
 * time since the previous step when that is longer than usual: the hold grows with the ratio of the two,
 * up to MODEL_FORECAST_DWELL_MAX_GAP_RATIO. Left out, or equal to `stepMinutes`, it changes nothing.
 */
export function forecastDwellMultiplier(stepMinutes: number, gapMinutes: number = stepMinutes): number {
    const usual = Math.max(1, MODEL_FORECAST_DWELL_MULTIPLIER * (stepMinutes / 60));
    return usual * Math.min(MODEL_FORECAST_DWELL_MAX_GAP_RATIO, Math.max(1, gapMinutes / stepMinutes));
}

/** Contours read the 6 km level (twelve tiles); the native 3 km grid is four times the cells for noise more than detail. */
export const ISOBAR_LEVEL: ModelLevel = 1;
/** Finished isobar sets kept, so scrubbing and looping never contour twice. */
export const ISOBAR_CACHE_FRAMES = 96;

/** Tiles uploaded to the GPU per animation frame, so uploads never stall a frame. */
export const MODEL_UPLOADS_PER_FRAME = 6;

/** Look-ahead jobs running at once across all workers; the other places stay free for a cursor frame's jobs (overview level, the level on screen, isobars). */
export const MODEL_LOOKAHEAD_JOB_CAP = 4;

/** Preloaded frames, nearest first, that also load the overview level; the rest load the level on screen only and are shown from it. */
export const MODEL_PRELOAD_OVERVIEW_FRAMES = 2;

const MB = 1024 * 1024;

export interface ModelBudgets {
    /** Parsed `.idx` inventories kept per worker. */
    idxEntries: number;
    /** Characters of `.idx` inventory text kept per worker; one ECMWF ensemble inventory is about 2 MB. */
    idxBytes: number;
    /** Compressed GRIB messages kept in the worker heap. */
    memoryCacheBytes: number;
    /**
     * Finished levels (decoded, combined float16 grids) kept in the worker heap, so a pan, a readout, a level switch
     * or a revisit cuts tiles instead of decoding again.
     */
    levelCacheBytes: number;
    /** Compressed messages, inventories and finished L1/L2 levels kept on disk in Cache Storage. */
    messageCacheBytes: number;
    /** The bytes at a published object's offsets never change; this bounds how stale a re-published one can be. */
    messageCacheMaxAgeMs: number;
    /** Decoded tile bytes resident on the GPU (non-pinned tiles are evicted LRU past this). */
    gpuTileBytes: number;
    /**
     * CPU copies of uploaded tiles kept for frames a layer may step onto (its preload), so the readout and wind barbs
     * need no second decode there. Past this the least recently used copies go (the shown frame's never do).
     */
    readoutTileBytes: number;
    workerCount: number;
    /** Range requests in flight per worker. */
    fetchConcurrency: number;
    /** Forecast hours prefetched at the coarse level during playback, beyond the visible set. */
    prefetchHours: number;
}

export const MODEL_BUDGETS_DESKTOP: ModelBudgets = {
    idxEntries: 64,
    idxBytes: 16 * MB,
    memoryCacheBytes: 48 * MB,
    levelCacheBytes: 48 * MB,
    messageCacheBytes: 200 * MB,
    messageCacheMaxAgeMs: 30 * 60_000,
    gpuTileBytes: 64 * MB,
    readoutTileBytes: 32 * MB,
    workerCount: 1,
    fetchConcurrency: 4,
    prefetchHours: 3,
};

const MODEL_BUDGETS_PHONE: ModelBudgets = {
    idxEntries: 24,
    idxBytes: 4 * MB,
    memoryCacheBytes: 16 * MB,
    levelCacheBytes: 12 * MB,
    messageCacheBytes: 60 * MB,
    messageCacheMaxAgeMs: 30 * 60_000,
    gpuTileBytes: 24 * MB,
    readoutTileBytes: 8 * MB,
    workerCount: 1,
    fetchConcurrency: 3,
    prefetchHours: 1,
};

/** Bump to purge every client's model message cache on the next load. */
export const MODEL_MSG_CACHE_VERSION = 'model-msg-v1';

export function getModelBudgets(env: DeviceEnv): ModelBudgets {
    if (isPhoneClass(env)) return MODEL_BUDGETS_PHONE;
    const workers = (env.hardwareConcurrency ?? 0) >= 8 ? 2 : 1;
    return { ...MODEL_BUDGETS_DESKTOP, workerCount: workers };
}

/** Share of the operand colormap's span that the difference colormap covers on each side of zero. */
export const COMPARE_RANGE_FRACTION = 0.1;
/** Frames loaded ahead of the playhead when a derived panel is on screen (one when an operand reads many members). */
export const COMPARE_PRELOAD_FRAMES = 2;
/** Rough size of one operand's read for one deterministic frame, for the playback heads-up. */
export const COMPARE_OPERAND_READ_MB = 1;
