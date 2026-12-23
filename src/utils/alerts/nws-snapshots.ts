import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { NWSAlertFeature } from '@/types';

/**
 * The alerts of the newest official snapshot, or null when there are no snapshots. The API lists snapshots newest
 * first, but the order is not relied on: `YYYYMMDD-HHMMSS` stamps sort by time.
 */
export async function fetchNewestNWSAlerts(
    api: Pick<EdgeWARNAPI, 'fetchNWSTimestamps' | 'downloadNWS'>,
): Promise<NWSAlertFeature[] | null> {
    const timestamps = await api.fetchNWSTimestamps();
    const newest = [...(timestamps ?? [])].sort().at(-1);
    if (!newest) return null;
    const snapshot = await api.downloadNWS(newest);
    return snapshot?.data?.features ?? [];
}

/** What the map says when the newest alert load failed. Alerts from an earlier load stay on the map. */
export function nwsAlertsFailureText(shownAlerts: number): string {
    return shownAlerts > 0
        ? "Can't update NWS alerts. Showing the last ones loaded."
        : "Can't load NWS alerts. Trying again.";
}
