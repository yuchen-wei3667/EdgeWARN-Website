import type { TvsDetection } from '@edgewarn/web-utils/nexrad';
import { fetchWithTimeout } from '@edgewarn/web-utils/net';

/** Every TVS/ETVS detection TGFTP still holds for one NEXRAD station (about the last half day), oldest first. */
export async function fetchStationTvs(siteId: string, signal?: AbortSignal): Promise<TvsDetection[]> {
    const response = await fetchWithTimeout(`/api/nexrad/tvs/${encodeURIComponent(siteId)}`, { signal });
    if (!response.ok) throw new Error(`TVS ${response.status}`);
    return (await response.json() as { detections: TvsDetection[] }).detections;
}
