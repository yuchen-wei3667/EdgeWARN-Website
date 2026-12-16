import { getMrmsBudgets } from '@/config/mrms';
import { MrmsTilePipeline } from './MrmsTilePipeline';
import type { MrmsWorkerLike } from './MrmsTilePipeline';
import { readDeviceEnv, supportsWorkerInflate } from '@/utils/helpers/device';

let pipeline: MrmsTilePipeline | null = null;

/** True when this browser can run the S3 pipeline (workers plus native inflate). */
export const isMrmsPipelineSupported = supportsWorkerInflate;

/** One shared pipeline per page, created on first use with budgets for this device. */
export function getMrmsPipeline(): MrmsTilePipeline {
    if (pipeline) return pipeline;
    const budgets = getMrmsBudgets(readDeviceEnv());
    pipeline = new MrmsTilePipeline({
        createWorker: () => new Worker(new URL('../../../../workers/mrms.worker.ts', import.meta.url)) as unknown as MrmsWorkerLike,
        workerCount: budgets.workerCount,
        gpuTileBytes: budgets.gpuTileBytes,
        gzCacheBytes: budgets.gzCacheBytes,
        gzCacheMaxAgeMs: budgets.gzCacheMaxAgeMs,
    });
    return pipeline;
}
