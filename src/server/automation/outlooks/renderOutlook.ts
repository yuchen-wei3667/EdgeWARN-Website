import { createCanvas } from '@napi-rs/canvas';
import { fitCamera, markerAt, type MapView } from '@/components/Automation/shared/camera';
import type { CardFormat } from '@/components/Automation/shared/cardFormat';
import { OUTLOOK_MAP, POSTER_JPEG_QUALITY, POSTER_LAYOUT } from '@/components/Automation/outlooks/cardLayout';
import { drawOutlookCard, layoutOutlookCard } from '@/components/Automation/outlooks/drawOutlookCard';
import type { OutlookCardModel } from '@/components/Automation/outlooks/model';
import { HOME_POINT, OUTLOOK_LOCAL_SPAN } from '@/config/automation';
import { env, loadLogo } from '../canvasEnv';
import { renderMapWindow } from '../basemap/mapWindow';

export interface OutlookRenderInput {
  model: OutlookCardModel;
  format: CardFormat;
}

/** The lon/lat box the window must show whole: the lower 48, or the home point ± `OUTLOOK_LOCAL_SPAN`. */
function outlookBounds(focus: OutlookCardModel['focus']) {
  if (focus === 'conus') return OUTLOOK_MAP.conus;
  const { lon, lat } = HOME_POINT;
  return { west: lon - OUTLOOK_LOCAL_SPAN.lon, south: lat - OUTLOOK_LOCAL_SPAN.lat, east: lon + OUTLOOK_LOCAL_SPAN.lon, north: lat + OUTLOOK_LOCAL_SPAN.lat };
}

/** The window's view: the box fitted inside it (contain), so it is never cropped. */
export function outlookView(focus: OutlookCardModel['focus'], window: { w: number; h: number }): MapView {
  const scale = POSTER_LAYOUT.window.labelScale;
  const size = { width: Math.round(window.w / scale), height: Math.round(window.h / scale) };
  return { camera: fitCamera(outlookBounds(focus), size, { padding: 0, maxZoom: OUTLOOK_MAP.maxZoom }), size, scale };
}

/** The card as a JPEG: measure the text, draw the basemap with the risk areas, then paint the card. */
export async function renderOutlookJpeg(input: OutlookRenderInput, deps: { fetcher?: typeof fetch; signal: AbortSignal }): Promise<Buffer> {
  const { model, format } = input;
  const canvas = createCanvas(POSTER_LAYOUT.width, POSTER_LAYOUT[format].height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const layout = layoutOutlookCard(ctx, model, format, env.fontFamily);
  const view = outlookView(model.focus, layout.window);
  const window = await renderMapWindow(view, {
    fills: model.fills.map(fill => ({ geometry: fill.geometry, fill: fill.color, fillOpacity: OUTLOOK_MAP.fillOpacity, line: fill.color, lineWidth: OUTLOOK_MAP.line })),
  }, deps);
  const home = markerAt(view.camera, view.size, HOME_POINT);
  drawOutlookCard(ctx, layout, model, {
    window: window as unknown as CanvasImageSource,
    marker: home && { x: home.x * view.scale, y: home.y * view.scale },
    logo: await loadLogo(),
  }, env);
  return canvas.encode('jpeg', POSTER_JPEG_QUALITY);
}
