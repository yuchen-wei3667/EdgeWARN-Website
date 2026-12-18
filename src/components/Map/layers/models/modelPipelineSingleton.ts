import { getModelBudgets, type ModelBudgets } from '@/config/models';
import { ModelTilePipeline } from './ModelTilePipeline';
import type { ModelWorkerLike } from './ModelTilePipeline';
import { readDeviceEnv } from '@/utils/helpers/device';

let pipeline: ModelTilePipeline | null = null;
let budgets: ModelBudgets | null = null;

export function isModelPipelineSupported(): boolean {
    return typeof Worker !== 'undefined';
}

function getModelDeviceBudgets(): ModelBudgets {
    budgets ??= getModelBudgets(readDeviceEnv());
    return budgets;
}

/** One shared pipeline per page, created on first use with budgets for this device. */
export function getModelPipeline(): ModelTilePipeline {
    if (pipeline) return pipeline;
    const b = getModelDeviceBudgets();
    pipeline = new ModelTilePipeline({
        createWorker: () => new Worker(new URL('../../../../workers/models.worker.ts', import.meta.url)) as unknown as ModelWorkerLike,
        workerCount: b.workerCount,
        jobsPerWorker: b.fetchConcurrency,
        gpuTileBytes: b.gpuTileBytes,
        readoutTileBytes: b.readoutTileBytes,
        config: {
            idxEntries: b.idxEntries,
            idxBytes: b.idxBytes,
            memoryCacheBytes: b.memoryCacheBytes,
            levelCacheBytes: b.levelCacheBytes,
            messageCacheBytes: b.messageCacheBytes,
            messageCacheMaxAgeMs: b.messageCacheMaxAgeMs,
            fetchConcurrency: b.fetchConcurrency,
        },
    });
    return pipeline;
}
