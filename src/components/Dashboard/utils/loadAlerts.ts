import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { NWSAlertFeature } from '@/types';
import { createEdgeWARNAlertSource, createNWSAlertSource, createWWAAlertSource } from '@edgewarn/web-utils/alerts/nws';
import { mergeLocationAlerts, sortDashboardAlerts } from '@edgewarn/web-utils/alerts';
import { nwsClient, wwaClient } from '@/utils/api/clients';
import type { DashboardLocation } from '../types';

/**
 * NWS point alerts merged with the WWA layer and, when EdgeWARN Core is reachable, its snapshot, in dashboard order.
 * Throws when every source fails. `complete` is false when the NWS point source failed: the other sources can add
 * alerts but cannot confirm there are none, so an empty result is then not an all-clear.
 */
export async function loadLocationAlerts(location: DashboardLocation, api: EdgeWARNAPI | null): Promise<{ alerts: NWSAlertFeature[]; complete: boolean }> {
  // The package's loadLocationAlerts is first-wins with a fixed edgewarn-first
  // order, so the snapshot copy wins over the full NWS point copy (old code was
  // mergeLocationAlerts(snapshot, point), last-wins). Passing `source` order
  // does not help: selectedSources re-sorts. Merge here in ascending priority
  // (edgewarn < wwa < nws) with last-wins so the NWS point feature wins, even
  // when the snapshot hydration missed in downloadNWSAlert and left a bare item.
  const nws = createNWSAlertSource(nwsClient);
  const sources = [
    ...(api ? [createEdgeWARNAlertSource(api)] : []),
    createWWAAlertSource(wwaClient, nwsClient),
    nws,
  ];
  const results = await Promise.allSettled(sources.map((source) => source.forPoint({ lat: location.lat, lon: location.lon })));
  if (results.every((result) => result.status === 'rejected')) throw new Error('No alert source is available');
  let merged: NWSAlertFeature[] = [];
  for (const result of results) {
    if (result.status === 'fulfilled') merged = mergeLocationAlerts(merged, result.value) as unknown as NWSAlertFeature[];
  }
  const complete = results[sources.indexOf(nws)].status === 'fulfilled';
  return { alerts: sortDashboardAlerts(merged) as unknown as NWSAlertFeature[], complete };
}
