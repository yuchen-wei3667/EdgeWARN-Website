import { pointInGeometry } from '@edgewarn/web-utils/geo';
import type { DashboardLocation, OutlookHit, OutlookKind } from '../types';
import { interpretOutlook } from './hazardInterpretation';

interface OutlookCollection { kind: OutlookKind; data: GeoJSON.FeatureCollection; day?: number }

/** The feature's geometry when it is a polygon or multipolygon, else null. */
export function polygonGeometry(feature: GeoJSON.Feature): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  return feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon' ? feature.geometry : null;
}

/** The strongest hit per outlook kind at a point, highest priority first. */
export function outlookHitsAtPoint(location: Pick<DashboardLocation, 'lat' | 'lon'>, collections: OutlookCollection[]): OutlookHit[] {
  const hits: OutlookHit[] = [];
  for (const { kind, data, day } of collections) {
    for (const feature of data.features ?? []) {
      const geometry = polygonGeometry(feature);
      if (!geometry || !pointInGeometry(location.lat, location.lon, geometry)) continue;
      const raw = kind === 'spc' ? feature.properties?.LABEL : kind === 'wpc-ero' ? feature.properties?.outlook : feature.properties?.impact;
      const interpreted = interpretOutlook(kind, raw, day);
      if (interpreted) hits.push(interpreted);
    }
  }
  const best = new Map<string, OutlookHit>();
  for (const hit of hits) if (!best.has(hit.kind) || best.get(hit.kind)!.priority < hit.priority) best.set(hit.kind, hit);
  return [...best.values()].sort((a, b) => b.priority - a.priority);
}
