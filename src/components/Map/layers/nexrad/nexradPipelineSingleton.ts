import { NEXRAD_WORKER_IDLE_MS, nexradBudgets } from '@/config/nexrad';
import type { NexradBudgets } from '@/config/nexrad';
import { NexradFramePipeline } from './NexradFramePipeline';
import type { NexradWorkerLike } from './NexradFramePipeline';

let pipeline: NexradFramePipeline | null = null;
let holders = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

export const isNexradSupported = () => typeof Worker !== 'undefined' && typeof WebGL2RenderingContext !== 'undefined';

export function nexradBudgetsForDevice(): NexradBudgets {
    const phone = typeof window !== 'undefined' && (window.innerWidth < 768 || !!window.matchMedia?.('(pointer: coarse)').matches);
    return nexradBudgets(phone, typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4);
}

/** One shared pipeline per page. Created on first use; ended 60 s after the last holder releases it. */
export function acquireNexradPipeline(): NexradFramePipeline {
    holders++;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (!pipeline) {
        const budgets = nexradBudgetsForDevice();
        pipeline = new NexradFramePipeline({
            workerCount: budgets.workers,
            createWorker: () => new Worker(new URL('../../../../workers/nexrad.worker.ts', import.meta.url)) as unknown as NexradWorkerLike,
        });
    }
    return pipeline;
}

export function releaseNexradPipeline(): void {
    holders = Math.max(0, holders - 1);
    if (holders > 0 || idleTimer) return;
    idleTimer = setTimeout(() => {
        idleTimer = null;
        if (holders === 0) { pipeline?.dispose(); pipeline = null; }
    }, NEXRAD_WORKER_IDLE_MS);
}
