import { getGoesBudgets } from '@/config/goes';
import { GoesTilePipeline } from './GoesTilePipeline';
import type { GoesWorkerLike } from './GoesTilePipeline';
import { readDeviceEnv } from '@/utils/helpers/device';
import { GoesTileCache } from '@/utils/goes/tileCache';
import { goesTileStore } from '@/utils/helpers/sourceStores';

let pipeline: GoesTilePipeline | null = null;
let tileCache: GoesTileCache | null = null;

/** True when this browser can run the GOES pipeline. The decoder brings its own inflate. */
export function isGoesPipelineSupported(): boolean {
    return typeof Worker !== 'undefined';
}

/** One shared pipeline per page, created on first use with budgets for this device. */
export function getGoesPipeline(): GoesTilePipeline {
    if (pipeline) return pipeline;
    const budgets = getGoesBudgets(readDeviceEnv());
    pipeline = new GoesTilePipeline({
        createWorker: () => new Worker(new URL('../../../../workers/goes.worker.ts', import.meta.url)) as unknown as GoesWorkerLike,
        workerCount: budgets.workerCount,
        jobsPerWorker: budgets.fetchConcurrency,
        gpuTileBytes: budgets.gpuTileBytes,
        config: {
            tileCacheBytes: budgets.tileCacheBytes,
            tileCacheMaxAgeMs: budgets.tileCacheMaxAgeMs,
            memoryCacheBytes: budgets.memoryCacheBytes,
            metaCacheFiles: budgets.metaCacheFiles,
            fetchConcurrency: budgets.fetchConcurrency,
        },
    });
    return pipeline;
}

/** The page's read handle on the GOES tile cache, where composites find their fused tiles (the worker writes them). */
export function getGoesTileCache(): GoesTileCache {
    if (tileCache) return tileCache;
    const budgets = getGoesBudgets(readDeviceEnv());
    tileCache = new GoesTileCache(goesTileStore({ maxBytes: budgets.tileCacheBytes, maxAgeMs: budgets.tileCacheMaxAgeMs }));
    return tileCache;
}
