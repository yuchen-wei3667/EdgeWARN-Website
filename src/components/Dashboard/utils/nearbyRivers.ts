import { compassPoint, destination, greatCircleMeters } from '@/utils/helpers/geo';
import type { RiverArea } from '@/utils/api/nwps';
import { riverHeadline, riverRank, worstCategory, type RiverGauge } from '@/utils/rivers/riverStage';
import { calculateBearing } from '@edgewarn/web-utils/geo';
import type { DashboardLocation, SourceState } from '../types';

const METERS_PER_MILE = 1609.344;
/** How far a river gauge can be and still say something about the location. */
export const RIVER_RADIUS_MILES = 25;
/** Rivers in the card at once. */
const RIVERS_SHOWN = 4;

export interface NearbyRiver {
  gauge: RiverGauge;
  distanceMiles: number;
  /** Compass point from the location. */
  direction: string;
}

type Point = Pick<DashboardLocation, 'lat' | 'lon'>;

/** The box around the location that holds the whole radius. */
export function riverArea({ lat, lon }: Point): RiverArea {
  const from = { lat, lng: lon };
  const reach = RIVER_RADIUS_MILES * METERS_PER_MILE;
  return {
    west: destination(from, reach, 270).lng,
    south: destination(from, reach, 180).lat,
    east: destination(from, reach, 90).lng,
    north: destination(from, reach, 0).lat,
  };
}

/** Gauges inside the radius: the worst flooding first, now or forecast, then the nearest. */
export function nearbyRivers({ lat, lon }: Point, gauges: readonly RiverGauge[]): NearbyRiver[] {
  return gauges.map(gauge => ({
    gauge,
    distanceMiles: greatCircleMeters(lat, lon, gauge.lat, gauge.lon) / METERS_PER_MILE,
    direction: compassPoint(calculateBearing(lat, lon, gauge.lat, gauge.lon)),
  }))
    .filter(river => river.distanceMiles <= RIVER_RADIUS_MILES)
    .sort((a, b) => riverRank(worstCategory(b.gauge)) - riverRank(worstCategory(a.gauge)) || a.distanceMiles - b.distanceMiles);
}

/** The rivers worth a card: at action stage or more, now or in the forecast. */
export const notableRivers = (rivers: readonly NearbyRiver[]): NearbyRiver[] =>
  rivers.filter(river => worstCategory(river.gauge) !== 'none').slice(0, RIVERS_SHOWN);

export const riverStatus = (gauge: RiverGauge): string => riverHeadline(gauge.observed?.category ?? 'none', gauge.peak?.category ?? 'none');

export function riverDistance({ distanceMiles, direction }: NearbyRiver): string {
  return distanceMiles < 1 ? 'Under 1 mi away' : `${Math.round(distanceMiles)} mi ${direction}`;
}

/** The Details row. Null where no gauge is near, so the row is left out. */
export function riversValue(rivers: SourceState<NearbyRiver[]>): string | null {
  if (rivers.data.length > 0) {
    const worst = rivers.data[0].gauge;
    return worstCategory(worst) === 'none' ? 'No flooding nearby' : riverStatus(worst);
  }
  if (rivers.error) return 'Unavailable';
  return rivers.updatedAt ? null : 'Checking';
}
