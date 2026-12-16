import { createCanvas } from '@napi-rs/canvas';
import { boundsOf, fitCamera, markerAt, type Camera } from '@/components/Automation/shared/camera';
import { ALERT_CARD_LAYOUT, ALERT_JPEG_QUALITY } from '@/components/Automation/alerts/cardLayout';
import type { CardFormat } from '@/components/Automation/shared/cardFormat';
import { drawAlertCard, layoutAlertCard } from '@/components/Automation/alerts/drawAlertCard';
import type { AlertCardModel } from '@/components/Automation/alerts/model';
import { HOME_POINT } from '@/config/automation';
import { env, loadLogo } from '../canvasEnv';
import { renderRadarWindow, type RadarFrame } from './radarWindow';
import type { RadarView } from './radarImage';

export interface AlertRenderInput {
  model: AlertCardModel;
  format: CardFormat;
  frame: RadarFrame;
  /** The alert's outline; null centres the window on `point` at a fixed zoom. */
  geometry: GeoJSON.MultiPolygon | null;
  point: { lat: number; lon: number };
}

const M = ALERT_CARD_LAYOUT.map;

/** The camera: framed on the alert, never on the home point, so the window carries no place name of ours. */
function cameraFor(geometry: GeoJSON.MultiPolygon | null, point: { lat: number; lon: number }, size: { width: number; height: number }): Camera {
  const bounds = geometry ? boundsOf(geometry) : null;
  return bounds ? fitCamera(bounds, size, { padding: M.padding, maxZoom: M.maxZoom }) : { center: [point.lon, point.lat], zoom: M.pointZoom };
}

/**
 * The card as a JPEG: measure the text, frame the window on the alert, draw the radar and the basemap
 * into it, then paint the card. The home point is a dot without a name, drawn only when it is in the window.
 */
export async function renderAlertJpeg(input: AlertRenderInput, deps: { fetcher?: typeof fetch; signal: AbortSignal }): Promise<Buffer> {
  const { model, format, frame, geometry, point } = input;
  const canvas = createCanvas(ALERT_CARD_LAYOUT.width, ALERT_CARD_LAYOUT[format].height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const layout = layoutAlertCard(ctx, model, format, env.fontFamily);

  const scale = M.labelScale;
  const size = { width: Math.round(layout.window.w / scale), height: Math.round(layout.window.h / scale) };
  const view: RadarView = { camera: cameraFor(geometry, point, size), size, scale };
  const radar = await frame.draw(view);
  const window = await renderRadarWindow(radar, view, geometry, { field: model.field, edge: model.edge }, deps);
  const home = markerAt(view.camera, size, HOME_POINT);

  drawAlertCard(ctx, layout, model, {
    window: window as unknown as CanvasImageSource,
    marker: home && { x: home.x * scale, y: home.y * scale },
    chip: radar.chip,
    logo: await loadLogo(),
  }, env);
  return canvas.encode('jpeg', ALERT_JPEG_QUALITY);
}
