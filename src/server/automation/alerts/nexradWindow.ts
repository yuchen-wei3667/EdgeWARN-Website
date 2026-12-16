import type { CutField } from '@edgewarn/web-utils/nexrad';
import { clockAt } from '@/components/Automation/alerts/model';
import { ALERT_CARD_LAYOUT } from '@/components/Automation/alerts/cardLayout';
import { NEXRAD_CARD_CANDIDATES, NEXRAD_CARD_MAX_AGE_MS, NEXRAD_VOLUME_RANGE_M } from '@/config/nexrad';
import { locateGate, NEXRAD_SITES, NEXRAD_SITE_BY_ID, NEXRAD_FOLD_COLOR, NEXRAD_MOMENT_OF, codeToValue, formatAngle } from '@edgewarn/web-utils/nexrad';
import { createFallbackNexradColormap, getNexradValueRange, resolveNexradColormap } from '@/components/Map/layers/nexrad/nexradProducts';
import { mapValueToRgba } from '@edgewarn/web-utils/colormap';
import type { NexradProduct, NexradSite } from '@/types';
import { measureArea, rankNexradStations } from './nexradStation';
import { NexradListingError, type LowSweep, type SweepDeps } from './nexradSweep';
import { CARD_COLORMAPS, encodePng, imageSize, paintWindow, type RadarView, type RadarWindowImage } from './radarImage';

/**
 * The card's window for a NEXRAD layer: the station, its
 * newest low sweep, and that sweep painted as the map's NEXRAD layer paints it. Part of the NEXRAD stack, so
 * it imports nothing from MRMS or GOES.
 */

export type ReadSweep = (site: string, moment: string, deps: SweepDeps) => Promise<LowSweep | null>;

interface NexradRequest {
  area: GeoJSON.MultiPolygon;
  product: NexradProduct;
  /** A named station (`station=`), or null to choose one. */
  station: string | null;
  now: number;
  /** For an alert that has ended: the sweep scanned at this time (epoch ms) instead of the newest. */
  before?: number;
}

type NexradChoice =
  | { kind: 'sweep'; site: NexradSite; sweep: LowSweep }
  | { kind: 'out_of_range'; station: string; rangeKm: number }
  /** No station passed the ranking, or none of the candidates had a usable sweep: the card falls back to composite reflectivity. */
  | { kind: 'none' };

/** A live alert needs a sweep that ended recently; an ended alert takes the one scanned at the time. */
function usable(sweep: LowSweep | null, request: NexradRequest): sweep is LowSweep {
  if (!sweep) return false;
  return request.before !== undefined || request.now - Date.parse(sweep.endedAt) <= NEXRAD_CARD_MAX_AGE_MS;
}

/**
 * The station and sweep for the card. A named station is used as given if it reaches the whole area; it
 * never falls back. Otherwise the ranked stations are tried in order, and the first with a usable sweep
 * wins: the read is the live check, so a station down for maintenance is passed over.
 */
export async function chooseNexradSweep(request: NexradRequest, readSweep: ReadSweep, deps: Omit<SweepDeps, 'before'>): Promise<NexradChoice> {
  const moment = NEXRAD_MOMENT_OF[request.product];
  const sweepDeps: SweepDeps = { ...deps, before: request.before };
  if (request.station) {
    const site = NEXRAD_SITE_BY_ID.get(request.station);
    if (!site) throw new Error(`Unknown station ${request.station}`);
    const rangeM = NEXRAD_VOLUME_RANGE_M[moment];
    if (measureArea(site, request.area).farthestM > rangeM) return { kind: 'out_of_range', station: site.id, rangeKm: rangeM / 1000 };
    const sweep = await readSweep(site.id, moment, sweepDeps);
    if (!usable(sweep, request)) throw new NexradListingError(`${site.id} has no recent ${moment} sweep`);
    return { kind: 'sweep', site, sweep };
  }
  for (const { site } of rankNexradStations(request.area, NEXRAD_SITES).slice(0, NEXRAD_CARD_CANDIDATES)) {
    const sweep = await readSweep(site.id, moment, sweepDeps);
    if (usable(sweep, request)) return { kind: 'sweep', site, sweep };
  }
  return { kind: 'none' };
}

const FOLDED = 1;

/**
 * The sweep as the map's NEXRAD shader draws it: transparent where it has no data, past its range, at or
 * under the colormap's floor, and on range-folded gates, except velocity, which paints them in its fold colour.
 */
export function paintNexrad(field: CutField, site: NexradSite, product: NexradProduct, view: RadarView): Uint8ClampedArray {
  const colormap = resolveNexradColormap(product, CARD_COLORMAPS) ?? createFallbackNexradColormap(product);
  const range = getNexradValueRange(product, colormap);
  const fold = NEXRAD_FOLD_COLOR[product];
  const alpha = ALERT_CARD_LAYOUT.map.radarOpacity;
  return paintWindow(view, (lon, lat, out, offset) => {
    const at = locateGate(field, site, lat, lon);
    if (!at) return;
    const code = field.data[at.row * field.gates + at.gate];
    if (code === FOLDED) {
      if (!fold) return;
      out[offset] = fold[0] * 255;
      out[offset + 1] = fold[1] * 255;
      out[offset + 2] = fold[2] * 255;
      out[offset + 3] = alpha * 255;
      return;
    }
    const value = codeToValue(code, field.scale, field.offset);
    if (value === null || value <= range[0]) return;
    const [r, g, b, a] = mapValueToRgba(value, colormap, range);
    if (a <= 0) return;
    out[offset] = r;
    out[offset + 1] = g;
    out[offset + 2] = b;
    out[offset + 3] = a * alpha;
  });
}

/** The chip leads with the station and the angle of the sweep used: "KOKX 0.5° velocity, 4:13 PM". */
export async function nexradWindowImage(
  site: NexradSite, sweep: LowSweep, product: NexradProduct, layerChip: string, view: RadarView, offsetMinutes: number,
): Promise<RadarWindowImage> {
  const rgba = paintNexrad(sweep.field, site, product, view);
  const { width, height } = imageSize(view);
  const time = clockAt(Date.parse(sweep.endedAt), offsetMinutes).time;
  return { png: await encodePng(rgba, width, height), frame: sweep.endedAt, chip: `${site.id} ${formatAngle(sweep.angle)} ${layerChip}, ${time}` };
}
