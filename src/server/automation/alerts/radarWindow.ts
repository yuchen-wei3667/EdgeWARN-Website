import { loadImage, type Canvas } from '@napi-rs/canvas';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { ALERT_CARD_LAYOUT } from '@/components/Automation/alerts/cardLayout';
import { ALERT_RADAR_LAYERS, DEFAULT_ALERT_LAYER, type AlertLayerToken } from '@/config/automationAlertLayers';
import { UpstreamError } from '../http';
import { latestMrmsFrame, mrmsWindowImage } from './mrmsWindow';
import { NexradDecodeError, NexradListingError, readLatestLowSweep } from './nexradSweep';
import { chooseNexradSweep, nexradWindowImage, type ReadSweep } from './nexradWindow';
import { renderMapWindow } from '../basemap/mapWindow';
import type { RadarView, RadarWindowImage } from './radarImage';

/**
 * The card's window: which radar frame it shows, then the basemap with that radar and the alert's outline
 * drawn in pure JS on `@napi-rs/canvas`. Names neither radar stack: it picks `mrmsWindow` or
 * `nexradWindow` by the layer's `source`, and both hand back the same `RadarWindowImage`.
 */

interface RadarRequest {
  /** The warned area (or the disc round the point for an alert without geometry). */
  area: GeoJSON.MultiPolygon;
  station: string | null;
  now: number;
  /** For an alert that has ended: show the radar at this time (epoch ms, when it was sent). */
  before?: number;
  /** Minutes east of UTC the alert was written in, for the chip's time. */
  offsetMinutes: number;
}

/** Where the frames come from; the tests replace both. */
export interface RadarSources {
  readSweep: ReadSweep;
  listMrmsFrame: typeof latestMrmsFrame;
}

export const RADAR_SOURCES: RadarSources = { readSweep: readLatestLowSweep, listMrmsFrame: latestMrmsFrame };

interface RadarDeps extends RadarSources {
  fetcher?: typeof fetch;
  signal: AbortSignal;
}

/** The frame the card will show, chosen before anything is drawn so it can key the cache. */
export interface RadarFrame {
  kind: 'frame';
  /** The layer drawn: the one asked for, or `comprefqc` when a NEXRAD layer had no station. */
  layer: AlertLayerToken;
  fallback: boolean;
  station: string | null;
  /** Epoch ms of the frame (an MRMS scan, the end of a NEXRAD sweep). */
  frameMs: number;
  draw(view: RadarView): Promise<RadarWindowImage>;
}

type RadarChoice = RadarFrame | { kind: 'out_of_range'; station: string; rangeKm: number };

function nexradFailure(error: unknown): unknown {
  if (error instanceof NexradListingError) return new UpstreamError('NEXRAD listing', error);
  if (error instanceof NexradDecodeError) return new UpstreamError('NEXRAD decode', error);
  return error;
}

async function mrmsFrame(layer: AlertLayerToken, request: RadarRequest, deps: RadarDeps, fallback: boolean): Promise<RadarFrame> {
  const spec = ALERT_RADAR_LAYERS[layer];
  const frame = await deps.listMrmsFrame(spec.product, { now: request.now, before: request.before }, { fetcher: deps.fetcher, signal: deps.signal });
  return {
    kind: 'frame', layer, fallback, station: null, frameMs: parseTimestampUTC(frame)?.getTime() ?? request.now,
    draw: view => mrmsWindowImage(spec.product, frame, spec.chip, view, request.offsetMinutes, { fetcher: deps.fetcher, signal: deps.signal }),
  };
}

/**
 * The frame for `layer`. A NEXRAD layer chooses its station and sweep here; with no station named and none
 * usable, the card falls back to composite reflectivity. A named station out of reach is the 422.
 */
export async function prepareRadar(layer: AlertLayerToken, request: RadarRequest, deps: RadarDeps): Promise<RadarChoice> {
  const spec = ALERT_RADAR_LAYERS[layer];
  if (spec.source === 'mrms') return mrmsFrame(layer, request, deps, false);
  let choice;
  try {
    choice = await chooseNexradSweep(
      { area: request.area, product: spec.product, station: request.station, now: request.now, before: request.before },
      deps.readSweep,
      { fetcher: deps.fetcher, signal: deps.signal },
    );
  } catch (error) {
    throw deps.signal.aborted ? error : nexradFailure(error);
  }
  if (choice.kind === 'out_of_range') return choice;
  if (choice.kind === 'none') return mrmsFrame(DEFAULT_ALERT_LAYER, request, deps, true);
  const { site, sweep } = choice;
  return {
    kind: 'frame', layer, fallback: false, station: site.id, frameMs: Date.parse(sweep.endedAt),
    draw: view => nexradWindowImage(site, sweep, spec.product, spec.chip, view, request.offsetMinutes),
  };
}

/**
 * The window as an image: the basemap (`basemap/mapWindow.ts`) with the radar between the map and its
 * borders, and the alert's fill, dark halo and colour line above them, under the labels.
 */
export async function renderRadarWindow(
  radar: RadarWindowImage, view: RadarView, area: GeoJSON.MultiPolygon | null, colors: { field: string; edge: string }, deps: Pick<RadarDeps, 'fetcher' | 'signal'>,
): Promise<Canvas> {
  const M = ALERT_CARD_LAYOUT.map;
  return renderMapWindow(view, {
    base: async ctx => { ctx.drawImage(await loadImage(Buffer.from(radar.png)), 0, 0, view.size.width, view.size.height); },
    overlays: area ? [{ geometry: area, fill: colors.field, fillOpacity: M.polygon.fillOpacity, line: colors.edge, lineWidth: M.polygon.line, halo: M.polygon.halo }] : [],
  }, deps);
}
