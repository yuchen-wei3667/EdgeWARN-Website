import { OmPointRunner } from '../utils/models/om/pointRunner';
import type { PointSeriesMessage, PointWorkerResponse } from '../utils/models/pointSeriesProtocol';

/** The meteogram's point reads from Open-Meteo's copy: its own worker, so the GPL reader and WASM load only when one is asked for. */
const runner = new OmPointRunner({
    post: (message: PointWorkerResponse) => (self as unknown as Worker).postMessage(message),
});

self.onmessage = (event: MessageEvent<PointSeriesMessage>) => {
    void runner.handle(event.data);
};
