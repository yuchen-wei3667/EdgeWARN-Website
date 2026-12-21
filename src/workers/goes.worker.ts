import { GOES_BUDGETS_DESKTOP } from '../config/goes';
import { GoesBandCache } from '@edgewarn/web-utils/goes/feed';
import { GoesJobRunner } from '../utils/goes/jobRunner';
import { GoesTileCache } from '../utils/goes/tileCache';
import { uncachedFetch } from '../utils/helpers/http';
import { goesTileStore } from '../utils/helpers/sourceStores';
import type { GoesRequest, GoesResponse } from '../utils/goes/protocol';

// File bytes stay in memory; only decoded tiles go to disk.
const cache = new GoesBandCache({ store: null, memoryBytes: GOES_BUDGETS_DESKTOP.memoryCacheBytes });
const tiles = new GoesTileCache(goesTileStore({ maxBytes: GOES_BUDGETS_DESKTOP.tileCacheBytes, maxAgeMs: GOES_BUDGETS_DESKTOP.tileCacheMaxAgeMs }));

const runner = new GoesJobRunner({
    post: (message: GoesResponse, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(message, transfer ?? []),
    cache,
    tiles,
    fetcher: uncachedFetch,
    metaCacheFiles: GOES_BUDGETS_DESKTOP.metaCacheFiles,
    fetchConcurrency: GOES_BUDGETS_DESKTOP.fetchConcurrency,
});

self.onmessage = (event: MessageEvent<GoesRequest>) => {
    void runner.handle(event.data);
};
