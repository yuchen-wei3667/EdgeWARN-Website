import { decodeGrib2, type GridInfo, type PackedRow, type RowSink, type SinkSignal, packedOf, physicalOf } from '@edgewarn/web-utils/grib2';
import { msToTimestamp, parseTimestampUTC } from '@edgewarn/web-utils/time';
import { ALERT_CARD_LAYOUT } from '@/components/Automation/alerts/cardLayout';
import { viewBounds } from '@/components/Automation/shared/camera';
import { clockAt } from '@/components/Automation/alerts/model';
import { colormapColor } from '@/components/Map/layers/mrms/mrmsColor';
import { geometryFromWire } from '@/components/Map/layers/mrms/mrmsGeometry';
import { fetchMrmsTimeline, fetchMrmsTimelineNear, pickMrmsFrame } from '@/components/Map/layers/mrms/mrmsSource';
import { resolveProductColormap } from '@/components/Map/utils/colormapResolution';
import { getMrmsProduct, type MrmsProduct } from '@edgewarn/web-utils/mrms';
import { mrmsUrl } from '@edgewarn/web-utils/mrms';
import type { Colormap } from '@/types';
import { UpstreamError } from '../http';
import { CARD_COLORMAPS, encodePng, imageSize, paintWindow, type RadarView, type RadarWindowImage } from './radarImage';

/**
 * The card's window for an MRMS layer: the
 * frame, a decode cropped to the window, and the crop painted as the map's MRMS layer paints it. Part of
 * the MRMS stack, so it imports nothing from NEXRAD or GOES.
 */

interface MrmsDeps {
  fetcher?: typeof fetch;
  signal: AbortSignal;
}

/** The rows and columns of one product file under the window, as physical values (NaN for no data). */
interface MrmsCrop {
  /** Centre of the crop's first column and first row (its northern edge). */
  lon0: number;
  lat0: number;
  di: number;
  dj: number;
  cols: number;
  rows: number;
  values: Float32Array;
}

/**
 * The frame the card shows: the newest for an alert in force, else the scan nearest the time it was sent.
 * For an accumulation the frame time is the end of its period.
 */
export async function latestMrmsFrame(product: string, request: { now: number; before?: number }, deps: MrmsDeps): Promise<string> {
  let frames: string[];
  try {
    frames = request.before === undefined
      ? await fetchMrmsTimeline(product, new Date(request.now), deps.fetcher)
      : await fetchMrmsTimelineNear(product, new Date(request.before), { fetcher: deps.fetcher, signal: deps.signal });
  } catch (error) {
    if (deps.signal.aborted) throw error;
    throw new UpstreamError('MRMS listing', error);
  }
  const frame = request.before === undefined ? frames.at(-1) : pickMrmsFrame(msToTimestamp(request.before), frames);
  if (!frame) throw new UpstreamError('MRMS listing');
  return frame;
}

/** Keeps only the rows and columns under `bounds` (plus one cell), and stops the download after the last. */
class CropSink implements RowSink {
  crop: MrmsCrop | null = null;
  private bounds: { west: number; south: number; east: number; north: number };
  private sentinels: readonly number[];
  private missing: number[] = [];
  private grid: GridInfo | null = null;
  private r0 = 0;
  private c0 = 0;

  constructor(bounds: { west: number; south: number; east: number; north: number }, sentinels: readonly number[]) {
    this.bounds = bounds;
    this.sentinels = sentinels;
  }

  begin(grid: GridInfo): SinkSignal {
    if (grid.scanMode !== 0) throw new Error(`Unsupported scan mode ${grid.scanMode}`);
    const g = geometryFromWire(grid);
    const c0 = Math.max(0, Math.floor((this.bounds.west - g.lon1) / g.di) - 1);
    const c1 = Math.min(g.ni - 1, Math.ceil((this.bounds.east - g.lon1) / g.di) + 1);
    const r0 = Math.max(0, Math.floor((g.lat1 - this.bounds.north) / g.dj) - 1);
    const r1 = Math.min(g.nj - 1, Math.ceil((g.lat1 - this.bounds.south) / g.dj) + 1);
    if (c1 < c0 || r1 < r0) return 'stop';
    this.grid = grid;
    this.r0 = r0;
    this.c0 = c0;
    for (const value of this.sentinels) {
      const packed = packedOf(value, grid);
      if (packed !== null && !this.missing.includes(packed)) this.missing.push(packed);
    }
    const cols = c1 - c0 + 1;
    const rows = r1 - r0 + 1;
    this.crop = { lon0: g.lon1 + c0 * g.di, lat0: g.lat1 - r0 * g.dj, di: g.di, dj: g.dj, cols, rows, values: new Float32Array(cols * rows).fill(NaN) };
    return undefined;
  }

  row(y: number, src: PackedRow): SinkSignal {
    const crop = this.crop;
    if (!crop || !this.grid) return 'stop';
    if (y < this.r0) return undefined;
    const r = y - this.r0;
    if (r >= crop.rows) return 'stop';
    for (let c = 0; c < crop.cols; c++) {
      const packed = src[this.c0 + c];
      crop.values[r * crop.cols + c] = this.missing.includes(packed) ? NaN : physicalOf(packed, this.grid);
    }
    return r === crop.rows - 1 ? 'stop' : undefined;
  }
}

async function decodeCrop(product: MrmsProduct, frame: string, view: RadarView, deps: MrmsDeps): Promise<MrmsCrop | null> {
  const fetcher = deps.fetcher ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetcher(mrmsUrl(product.id, frame), { signal: deps.signal });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    if (deps.signal.aborted) throw error;
    throw new UpstreamError('MRMS listing', error);
  }
  const sink = new CropSink(viewBounds(view.camera, view.size), product.sentinels);
  try {
    await decodeGrib2(response.body!.pipeThrough(new DecompressionStream('gzip')), { mode: 'mrms', sink, signal: deps.signal });
  } catch (error) {
    if (deps.signal.aborted) throw error;
    throw new UpstreamError('MRMS decode', error);
  }
  return sink.crop;
}

/** Snaps float noise so a value on a colour break lands on it, as the map's shader does. */
const snap = (value: number) => Math.floor(value * 10000 + 0.5) / 10000;

/**
 * The crop as the map's MRMS shader draws it: values under `hideBelow` or in `hideValues` (in display units)
 * and no-data cells are left out; a continuous product is sampled bilinearly over the cells that are shown,
 * a categorical one at the nearest cell; colours from the product's colormap at the card's radar opacity.
 */
export function paintMrms(crop: MrmsCrop | null, product: MrmsProduct, colormap: Colormap | null, view: RadarView): Uint8ClampedArray {
  const scale = product.displayScale ?? 1;
  const hidden = product.hideValues ?? [];
  const opacity = ALERT_CARD_LAYOUT.map.radarOpacity;
  const shownValue = (row: number, col: number): number => {
    if (!crop || row < 0 || col < 0 || row >= crop.rows || col >= crop.cols) return NaN;
    const raw = crop.values[row * crop.cols + col];
    if (Number.isNaN(raw)) return NaN;
    const value = snap(raw * scale);
    if (product.hideBelow !== undefined && value < product.hideBelow) return NaN;
    return hidden.some(hide => Math.abs(hide - value) < 1e-6) ? NaN : value;
  };
  return paintWindow(view, (lon, lat, out, offset) => {
    if (!crop) return;
    const fc = (lon - crop.lon0) / crop.di;
    const fr = (crop.lat0 - lat) / crop.dj;
    let value: number;
    let coverage = 1;
    if (product.interpolate) {
      const c = Math.floor(fc);
      const r = Math.floor(fr);
      const fx = fc - c;
      const fy = fr - r;
      const taps = [[r, c, (1 - fx) * (1 - fy)], [r, c + 1, fx * (1 - fy)], [r + 1, c, (1 - fx) * fy], [r + 1, c + 1, fx * fy]] as const;
      let sum = 0;
      coverage = 0;
      for (const [tr, tc, weight] of taps) {
        const tap = shownValue(tr, tc);
        if (Number.isNaN(tap)) continue;
        sum += tap * weight;
        coverage += weight;
      }
      if (coverage <= 0) return;
      value = snap(sum / coverage);
    } else {
      value = shownValue(Math.round(fr), Math.round(fc));
      if (Number.isNaN(value)) return;
    }
    const [r, g, b, a] = colormapColor(colormap, value);
    const alpha = a * coverage * opacity;
    if (alpha <= 0) return;
    out[offset] = r;
    out[offset + 1] = g;
    out[offset + 2] = b;
    out[offset + 3] = alpha;
  });
}

/** The MRMS window: "Radar 4:14 PM" for composite reflectivity, otherwise the layer's name ("Rotation 60 min, 4:14 PM"). */
export async function mrmsWindowImage(
  productId: string, frame: string, layerChip: string, view: RadarView, offsetMinutes: number, deps: MrmsDeps,
): Promise<RadarWindowImage> {
  const product = getMrmsProduct(productId);
  if (!product) throw new Error(`Unknown MRMS product ${productId}`);
  const crop = await decodeCrop(product, frame, view, deps);
  const rgba = paintMrms(crop, product, resolveProductColormap(product.id, CARD_COLORMAPS), view);
  const { width, height } = imageSize(view);
  const time = clockAt(parseTimestampUTC(frame)?.getTime() ?? 0, offsetMinutes).time;
  const chip = layerChip === 'Radar' ? `Radar ${time}` : `${layerChip}, ${time}`;
  return { png: await encodePng(rgba, width, height), frame, chip };
}
