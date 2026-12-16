import { MrmsHttpError } from '@edgewarn/web-utils/mrms';
import { MrmsJobRunner } from '../utils/mrms/jobRunner';
import type { MrmsRequest, MrmsResponse } from '../utils/mrms/protocol';

/**
 * The radar volume tools' own decoder. It streams straight from the network with no compressed-file
 * cache: a window job stops reading at its last row, and a cache would keep downloading the rest.
 * It also never opens Cache Storage, so it cannot disturb the map workers' `mrms-gz-*` index.
 */
const runner = new MrmsJobRunner({
    post: (message: MrmsResponse, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(message, transfer ?? []),
    open: async (url, { signal }) => {
        const response = await fetch(url, { signal });
        if (!response.ok || !response.body) throw new MrmsHttpError(response.status, url);
        return { body: response.body, fromCache: false };
    },
});

self.onmessage = (event: MessageEvent<MrmsRequest>) => {
    void runner.handle(event.data);
};
