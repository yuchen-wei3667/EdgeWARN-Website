import { BytesSource, readGlmFlashes } from '@edgewarn/web-utils/goes';
import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import { glmFlashes, nldnSink, type Flash } from '../utils/lightning/flashes';
import type { LightningRequest, LightningResponse } from '../utils/lightning/protocol';

const TIMEOUT_MS = 20_000;

async function read(request: LightningRequest): Promise<Flash[]> {
    const response = await fetch(request.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} for ${request.url}`);
    if (request.kind === 'glm') {
        // A GLM file is about 200 KB and its variables are spread through it, so it is read whole.
        const file = await readGlmFlashes(new BytesSource(new Uint8Array(await response.arrayBuffer())));
        return glmFlashes(file, request.slot);
    }
    const sink = nldnSink(request.timeMs);
    await decodeGrib2(response.body, { mode: 'mrms', sink });
    return sink.flashes;
}

self.onmessage = async (event: MessageEvent<LightningRequest>) => {
    const { jobId } = event.data;
    let reply: LightningResponse;
    try {
        reply = { jobId, flashes: await read(event.data) };
    } catch (error) {
        reply = { jobId, error: String(error) };
    }
    (self as unknown as Worker).postMessage(reply);
};
