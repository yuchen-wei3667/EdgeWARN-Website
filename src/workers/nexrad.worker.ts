import { nexradBudgets } from '../config/nexrad';
import { runNexradJob } from '../utils/nexrad/jobRunner';
import { CacheStoragePrefixStore } from '../utils/nexrad/prefixCache';
import type { NexradWorkerMessage, NexradWorkerRequest } from '../utils/nexrad/protocol';

const running = new Map<number, AbortController>();

// Phones are told apart by the main thread's budget choice; the worker sizes the cache for the smaller device when unsure.
const isPhone = typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const budgets = nexradBudgets(isPhone);
const prefixes = new CacheStoragePrefixStore({ maxBytes: budgets.prefixCacheBytes, maxAgeMs: budgets.prefixCacheMaxAgeMs });

const post = (message: NexradWorkerMessage, transfer?: ArrayBuffer[]) => (self as unknown as Worker).postMessage(message, transfer ?? []);

self.onmessage = (event: MessageEvent<NexradWorkerRequest>) => {
    const request = event.data;
    if (request.type === 'cancel') {
        running.get(request.jobId)?.abort();
        return;
    }
    const controller = new AbortController();
    running.set(request.job.jobId, controller);
    void runNexradJob(request.job, { signal: controller.signal, post, prefixes }).finally(() => running.delete(request.job.jobId));
};
