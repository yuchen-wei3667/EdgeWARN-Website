import { createCanvas } from '@napi-rs/canvas';
import { boundsOf, fitCamera, type MapView } from '@/components/Automation/shared/camera';
import type { CardFormat } from '@/components/Automation/shared/cardFormat';
import { MD_CARD_LAYOUT, POSTER_JPEG_QUALITY, POSTER_LAYOUT } from '@/components/Automation/outlooks/cardLayout';
import { drawMdCard, layoutMdCard } from '@/components/Automation/mds/drawMdCard';
import type { MdCardModel } from '@/components/Automation/mds/model';
import { env, loadLogo } from '../canvasEnv';
import { renderMapWindow } from '../basemap/mapWindow';

export interface MdRenderInput {
  model: MdCardModel;
  format: CardFormat;
}

const asMulti = (polygon: GeoJSON.Polygon): GeoJSON.MultiPolygon => ({ type: 'MultiPolygon', coordinates: [polygon.coordinates] });

/** The window framed on the MD's outline, a quarter of each side kept clear so the towns round it show. */
function mdView(polygon: GeoJSON.Polygon, window: { w: number; h: number }): MapView {
  const scale = POSTER_LAYOUT.window.labelScale;
  const size = { width: Math.round(window.w / scale), height: Math.round(window.h / scale) };
  const bounds = boundsOf(asMulti(polygon))!;
  return { camera: fitCamera(bounds, size, { padding: MD_CARD_LAYOUT.map.padding, maxZoom: MD_CARD_LAYOUT.map.maxZoom }), size, scale };
}

/** The card as a JPEG: measure, draw the basemap with the dashed outline, then paint the card. */
export async function renderMdJpeg(input: MdRenderInput, deps: { fetcher?: typeof fetch; signal: AbortSignal }): Promise<Buffer> {
  const { model, format } = input;
  const canvas = createCanvas(POSTER_LAYOUT.width, POSTER_LAYOUT[format].height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const layout = layoutMdCard(ctx, model, format, env.fontFamily);
  const view = mdView(model.polygon, layout.window);
  const map = MD_CARD_LAYOUT.map;
  const window = await renderMapWindow(view, {
    overlays: [{ geometry: asMulti(model.polygon), fill: model.accent, fillOpacity: map.fillOpacity, line: model.accent, lineWidth: map.line, halo: map.halo, dash: map.dash }],
  }, deps);
  drawMdCard(ctx, layout, model, { window: window as unknown as CanvasImageSource, logo: await loadLogo() }, env);
  return canvas.encode('jpeg', POSTER_JPEG_QUALITY);
}
