/**
 * Precip-rate / MESH override for current conditions.
 *
 * NWS station observations and hourly forecasts can miss small-scale or
 * fast-moving convection. When MRMS has fresher radar-derived data at the
 * requested point, it takes precedence for the *current* conditions label:
 *
 * - `PrecipRate_00.00` (inches/hour) decides Light Rain / Rain / Heavy Rain /
 *   Downpour.
 * - `MESH_00.50` (Maximum Expected Size of Hail, inches) decides Small Hail / Hail /
 *   Severe Hail / Large Hail and takes precedence over the rain categories,
 *   since hail implies severe convection.
 *
 * The override is detection-only and best-effort: a sampled zero (clear at
 * the radar pixel) never clears an NWS-reported condition, and any MRMS
 * failure silently falls back to the NWS conditions.
 */

import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import type { GridInfo, PackedRow } from '@edgewarn/web-utils/grib2';
import { listDay, mrmsUrl, timestampToDate, utcDay } from '@edgewarn/web-utils/mrms';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { geometryFromWire, pixelCol, pixelRow } from '@/components/Map/layers/mrms/mrmsGeometry';
import type { Coordinates, CurrentConditions, WeatherCategory } from './types';

/** S3 directories sampled for the override. Both report millimetres. */
const S3_PRECIP_RATE_PRODUCT = 'PrecipRate_00.00';
const S3_MESH_PRODUCT = 'MESH_00.50';

/**
 * The MRMS PrecipRate and MESH files hold native millimetres — see the
 * `units: "mm"` declarations on the PrecipitationRate and MESH colormaps in
 * public/colormaps.json, which is also what the map legend renders.
 * Thresholds below are defined in inches/hour and inches, so sampled values must be converted here. Without this, every category is
 * overstated ~25x (e.g. 2.5 mm/hr of light rain reads as 2.5 "in/hr" →
 * Downpour, while the map correctly shows very light rain).
 */
const MM_PER_INCH = 25.4;

/** Precip-rate thresholds in inches/hour. Lower bounds are inclusive. */
const PRECIP_RATE_THRESHOLDS_IN_HR = {
  LIGHT_RAIN_MAX: 0.1,
  RAIN_MAX: 0.3,
  HEAVY_RAIN_MAX: 1.0,
} as const;

/** MESH thresholds in inches. Lower bounds are inclusive. */
const MESH_THRESHOLDS_IN = {
  SMALL_HAIL_MAX: 0.5,
  HAIL_MAX: 1.0,
  SEVERE_HAIL_MAX: 2.5,
} as const;

/** Radar snapshots older than this are ignored so stale data can't override NWS. */
const RADAR_SNAPSHOT_MAX_AGE_MINUTES = 60;

type RadarConditionLabel =
  | 'Light Rain'
  | 'Rain'
  | 'Heavy Rain'
  | 'Downpour'
  | 'Small Hail'
  | 'Hail'
  | 'Severe Hail'
  | 'Large Hail';

interface RadarOverrideResult {
  /** Sampled precip-rate in inches/hour (null when unavailable). */
  precipRateInHr: number | null;
  /** Sampled MESH in inches (null when unavailable). */
  meshInches: number | null;
  /** Override label, or null when radar shows nothing worth reporting. */
  shortForecast: RadarConditionLabel | null;
  /** Icon category for the override label (null when no override). */
  category: WeatherCategory | null;
}

interface SampledPoint {
  value: number;
  product: string;
  timestamp: string;
}

export function classifyPrecipRate(rateInHr: number | null | undefined): RadarConditionLabel | null {
  if (rateInHr == null || !Number.isFinite(rateInHr) || rateInHr <= 0) return null;
  if (rateInHr < PRECIP_RATE_THRESHOLDS_IN_HR.LIGHT_RAIN_MAX) return 'Light Rain';
  if (rateInHr < PRECIP_RATE_THRESHOLDS_IN_HR.RAIN_MAX) return 'Rain';
  if (rateInHr <= PRECIP_RATE_THRESHOLDS_IN_HR.HEAVY_RAIN_MAX) return 'Heavy Rain';
  return 'Downpour';
}

export function classifyMesh(sizeIn: number | null | undefined): RadarConditionLabel | null {
  if (sizeIn == null || !Number.isFinite(sizeIn) || sizeIn <= 0) return null;
  if (sizeIn < MESH_THRESHOLDS_IN.SMALL_HAIL_MAX) return 'Small Hail';
  if (sizeIn < MESH_THRESHOLDS_IN.HAIL_MAX) return 'Hail';
  if (sizeIn <= MESH_THRESHOLDS_IN.SEVERE_HAIL_MAX) return 'Severe Hail';
  return 'Large Hail';
}

/**
 * Hail takes precedence over rain: when MESH detects hail, the condition is
 * hail regardless of the precip-rate value.
 */
export function resolveRadarOverride(
  precipRateInHr: number | null | undefined,
  meshInches: number | null | undefined,
): { shortForecast: RadarConditionLabel; category: WeatherCategory } | null {
  const hail = classifyMesh(meshInches);
  if (hail) return { shortForecast: hail, category: 'thunder' };
  const rain = classifyPrecipRate(precipRateInHr);
  if (rain) {
    const category: WeatherCategory =
      rain === 'Light Rain' ? 'light-rain' : rain === 'Rain' ? 'rain' : 'heavy-rain';
    return { shortForecast: rain, category };
  }
  return null;
}

interface S3SampleOptions {
  fetcher?: typeof fetch;
  now?: Date;
  signal?: AbortSignal;
}

/**
 * Sample one MRMS product at a point straight from the NOAA bucket: list today (or yesterday just
 * after midnight UTC) for the newest file, stream it through the GRIB2 decoder, and stop at the row
 * holding the point. Returns null when the point is outside the grid, the file is stale, the pixel is
 * a no-data sentinel, or anything fails. A sampled zero is returned as 0.
 */
export async function sampleMrmsPoint(
  product: string,
  lat: number,
  lon: number,
  { fetcher = globalThis.fetch.bind(globalThis), now = new Date(), signal }: S3SampleOptions = {},
): Promise<SampledPoint | null> {
  try {
    const sentinels = getMrmsProduct(product)?.sentinels ?? [];
    let latest: string | undefined;
    for (const day of [utcDay(now), utcDay(new Date(now.getTime() - 86_400_000))]) {
      latest = (await listDay(product, day, { fetcher, signal })).sort().at(-1);
      if (latest) break;
    }
    if (!latest) return null;
    const ageMinutes = (now.getTime() - timestampToDate(latest).getTime()) / 60_000;
    if (ageMinutes > RADAR_SNAPSHOT_MAX_AGE_MINUTES) return null;

    const response = await fetcher(mrmsUrl(product, latest), { signal });
    if (!response.ok || !response.body) return null;
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'));

    let value: number | null = null;
    let targetRow = -1;
    let column = -1;
    let toValue = (x: number): number => x;
    await decodeGrib2(stream, {
      mode: 'mrms',
      signal,
      sink: {
        begin(grid: GridInfo) {
          const geometry = geometryFromWire(grid);
          column = Math.round(pixelCol(lon, geometry));
          targetRow = Math.round(pixelRow(lat, geometry));
          if (column < 0 || column >= grid.ni || targetRow < 0 || targetRow >= grid.nj) return 'stop';
          const scale = 10 ** -grid.D;
          toValue = (x) => grid.R * scale + 2 ** grid.E * scale * x;
        },
        row(y: number, src: PackedRow) {
          if (y < targetRow) return;
          const rounded = Math.round(toValue(src[column]) * 1e4) / 1e4;
          value = sentinels.includes(rounded) ? null : rounded;
          return 'stop';
        },
      },
    });
    return value === null || !Number.isFinite(value) ? null : { value, product, timestamp: latest };
  } catch {
    return null;
  }
}

/**
 * Sample precip rate and MESH at a point from NOAA's bucket and resolve the override label.
 * Returns null when no radar data could be sampled (caller keeps NWS). Never throws.
 */
export async function fetchRadarOverride(coords: Coordinates, signal?: AbortSignal, options: S3SampleOptions = {}): Promise<RadarOverrideResult | null> {
  const [precip, mesh] = await Promise.all([
    sampleMrmsPoint(S3_PRECIP_RATE_PRODUCT, coords.lat, coords.lon, { ...options, signal }),
    sampleMrmsPoint(S3_MESH_PRODUCT, coords.lat, coords.lon, { ...options, signal }),
  ]);
  if (!precip && !mesh) return null;
  const precipRateInHr = precip ? precip.value / MM_PER_INCH : null;
  const meshInches = mesh ? mesh.value / MM_PER_INCH : null;
  const override = resolveRadarOverride(precipRateInHr, meshInches);
  return { precipRateInHr, meshInches, shortForecast: override?.shortForecast ?? null, category: override?.category ?? null };
}

/**
 * Apply a sampled radar result to NWS-built current conditions. Only a
 * concrete detection (rain or hail) replaces the text/icon; sampled values
 * are always recorded when available.
 */
export function applyRadarOverride(current: CurrentConditions, radar: RadarOverrideResult): CurrentConditions {
  const next: CurrentConditions = { ...current };
  if (radar.precipRateInHr != null) next.precipRateInHr = radar.precipRateInHr;
  if (radar.meshInches != null) next.meshInches = radar.meshInches;
  if (radar.shortForecast && radar.category) {
    next.shortForecast = radar.shortForecast;
    next.category = radar.category;
    next.conditionSource = 'radar';
  }
  return next;
}
