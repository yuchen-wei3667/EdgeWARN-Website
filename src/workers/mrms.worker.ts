import { MRMS_BUDGETS_DESKTOP } from '../config/mrms';
import { GzCache } from '@edgewarn/web-utils/mrms';
import { MrmsJobRunner } from '../utils/mrms/jobRunner';
import { uncachedFetch } from '../utils/helpers/http';
import { mrmsGzStore } from '../utils/helpers/sourceStores';
import type { MrmsRequest, MrmsResponse } from '../utils/mrms/protocol';

const cache = new GzCache({ store: mrmsGzStore({ maxBytes: MRMS_BUDGETS_DESKTOP.gzCacheBytes, maxAgeMs: MRMS_BUDGETS_DESKTOP.gzCacheMaxAgeMs }) });

const runner = new MrmsJobRunner({
    post: (message: MrmsResponse, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(message, transfer ?? []),
    open: (url, options) => cache.open(url, { ...options, fetcher: uncachedFetch }),
    configure: (bytes, maxAge) => cache.configure(bytes, maxAge),
});

self.onmessage = (event: MessageEvent<MrmsRequest>) => {
    void runner.handle(event.data);
};
