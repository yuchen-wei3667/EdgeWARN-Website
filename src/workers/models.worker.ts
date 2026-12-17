import { MODEL_BUDGETS_DESKTOP } from '../config/models';
import { ModelJobRunner } from '../utils/models/jobRunner';
import { ModelMessageCache } from '../utils/models/messageCache';
import type { ModelRequest, ModelResponse } from '../utils/models/protocol';

const cache = new ModelMessageCache({
    memoryBytes: MODEL_BUDGETS_DESKTOP.memoryCacheBytes,
    maxBytes: MODEL_BUDGETS_DESKTOP.messageCacheBytes,
    maxAgeMs: MODEL_BUDGETS_DESKTOP.messageCacheMaxAgeMs,
});

const runner = new ModelJobRunner({
    post: (message: ModelResponse, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(message, transfer ?? []),
    cache,
    idxEntries: MODEL_BUDGETS_DESKTOP.idxEntries,
    idxBytes: MODEL_BUDGETS_DESKTOP.idxBytes,
    levelCacheBytes: MODEL_BUDGETS_DESKTOP.levelCacheBytes,
    fetchConcurrency: MODEL_BUDGETS_DESKTOP.fetchConcurrency,
});

self.onmessage = (event: MessageEvent<ModelRequest>) => {
    void runner.handle(event.data);
};
