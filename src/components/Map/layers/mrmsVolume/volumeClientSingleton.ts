import { ScanResolver } from '@/utils/mrms/volume/scan';
import { VolumeDataClient, type VolumeWorkerLike } from './VolumeDataClient';
import { supportsWorkerInflate } from '@/utils/helpers/device';

let resolver: ScanResolver | null = null;
let client: VolumeDataClient | null = null;

/** True when this browser can run the volume tools (workers plus native inflate, WebGL is checked by the 3D view). */
export const isVolumeSupported = supportsWorkerInflate;

/** One scan resolver per page, so listings are shared by both tabs. */
export function getScanResolver(): ScanResolver {
    resolver ??= new ScanResolver();
    return resolver;
}

/** One client per page. Its workers are created on first request and shut down after the window closes. */
export function getVolumeClient(): VolumeDataClient {
    client ??= new VolumeDataClient({
        createWorker: () => new Worker(new URL('../../../../workers/mrmsVolume.worker.ts', import.meta.url)) as unknown as VolumeWorkerLike,
        resolveLevelStamp: (productId, anchorStamp) => getScanResolver().levelStamp(productId, anchorStamp),
    });
    return client;
}
