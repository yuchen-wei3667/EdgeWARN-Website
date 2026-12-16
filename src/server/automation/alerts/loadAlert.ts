import { normalizeAlertGeometry } from '@edgewarn/web-utils/alerts';
import type { NWSAlertFeature } from '@/types';
import { loadLocationAlerts } from '@/components/Dashboard/utils/loadAlerts';
import { createEdgeWARNClient, nwsClient } from '@/utils/api/clients';
import { upstreamBase } from '@/server/upstreamProxy';
import { abortable, UpstreamError } from '../http';
import { nwsZoneUrls } from './zoneUrls';

interface AlertForCard {
  feature: NWSAlertFeature;
  /** The warned area: the alert's polygon, or its zones merged. Null when neither could be had. */
  geometry: GeoJSON.MultiPolygon | null;
}

interface AlertRequest {
  id: string | null;
  point: { lat: number; lon: number };
}

/** The NWS answers 404 (and 400 for a malformed id) for an alert it does not know. */
export class AlertNotFoundError extends Error {}

function polygonsOf(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.Position[][][] {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

/**
 * The zones a watch or a winter alert is issued for, merged into one outline. Fetched in parallel; a
 * zone that fails only leaves a gap. Only NWS zone URLs are fetched (`zoneUrls.ts`).
 */
async function zoneGeometry(feature: NWSAlertFeature, signal: AbortSignal): Promise<GeoJSON.MultiPolygon | null> {
  const zones = nwsZoneUrls(feature.properties.affectedZones);
  const results = await Promise.allSettled(zones.map(url => nwsClient.getResource<{ geometry: GeoJSON.Geometry | null }>(url, signal)));
  const coordinates = results.flatMap(result => (result.status === 'fulfilled' ? polygonsOf(result.value?.geometry) : []));
  return coordinates.length ? { type: 'MultiPolygon', coordinates } : null;
}

async function alertById(id: string, signal: AbortSignal): Promise<NWSAlertFeature> {
  try {
    return await nwsClient.getAlertById<NWSAlertFeature>(id, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof Error && /\((?:400|404)\)/.test(error.message)) throw new AlertNotFoundError(id);
    throw new UpstreamError('NWS', error);
  }
}

/** The most important alert in force at the point, in the dashboard's order, or null when there is none. */
async function topAlertAt(point: { lat: number; lon: number }, signal: AbortSignal): Promise<NWSAlertFeature | null> {
  const location = { lat: point.lat, lon: point.lon, name: `${point.lat},${point.lon}`, source: 'manual' as const };
  try {
    const { alerts } = await abortable(loadLocationAlerts(location, createEdgeWARNClient(upstreamBase('EDGEWARN_API_UPSTREAM'))), signal);
    return alerts[0] ?? null;
  } catch (error) {
    if (signal.aborted) throw error;
    throw new UpstreamError('NWS', error);
  }
}

/**
 * The alert the card is for, with its outline. Null means nothing is in force at the point. An `id` the
 * NWS does not know throws `AlertNotFoundError`; any other NWS failure throws `UpstreamError`.
 */
export async function loadAlertForCard(request: AlertRequest, signal: AbortSignal): Promise<AlertForCard | null> {
  const feature = request.id ? await alertById(request.id, signal) : await topAlertAt(request.point, signal);
  if (!feature) return null;
  const geometry = normalizeAlertGeometry(feature) ?? await zoneGeometry(feature, signal);
  return { feature, geometry };
}
