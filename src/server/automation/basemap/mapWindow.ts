import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { project, type MapView } from '@/components/Automation/shared/camera';
import { MAP_WINDOW_COLORS } from '@/components/Automation/shared/mapWindowStyle';
import { OPENFREEMAP_DARK_STYLE } from '@/config/basemap';
import { UpstreamError } from '../http';
import { renderBasemap, type BasemapStyle } from './basemapCanvas';

/**
 * A card's map window as an image: the OpenFreeMap dark basemap, drawn from its own style
 * (`basemapCanvas.ts`), with what the card lays over it. Shared by the alert, outlook and MD cards, so it
 * names none of their data: the alert hands in its radar as `base` and its warned area as an overlay, the
 * outlook its risk areas as `fills`, the MD its dashed outline as an overlay.
 */

/** One outlined area, in card pixels (divided by the view's scale when drawn). */
interface MapOverlay {
  geometry: GeoJSON.MultiPolygon;
  fill: string;
  /** 0 leaves the area unfilled. */
  fillOpacity: number;
  /** The outline's colour; left out, the area is not outlined. */
  line?: string;
  lineWidth?: number;
  /** A dark line this wide under the outline. */
  halo?: number;
  /** Dash and gap lengths of the outline. */
  dash?: readonly number[];
}

interface MapWindowLayers {
  /** Drawn once every fill and line layer is down (the radar). */
  base?: (ctx: SKRSContext2D) => void | Promise<void>;
  /**
   * Areas laid flat over the land, under the map's borders and labels. Drawn in order into one layer and
   * shown at their (shared) opacity, so nested areas show the top one's colour, not a mix.
   */
  fills?: MapOverlay[];
  /** Outlines above the borders and roads, under the labels. */
  overlays?: MapOverlay[];
}

interface WindowDeps { fetcher?: typeof fetch; signal: AbortSignal }

function tracePolygon(ctx: SKRSContext2D, area: GeoJSON.MultiPolygon, view: MapView): void {
  ctx.beginPath();
  for (const polygon of area.coordinates) for (const ring of polygon) {
    ring.forEach(([lon, lat], i) => {
      const { x, y } = project(view.camera, view.size, lon, lat);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
}

/** The area's fill, dark halo and colour line, as the alert card has always drawn its warned area. */
function drawOverlay(ctx: SKRSContext2D, view: MapView, overlay: MapOverlay): void {
  tracePolygon(ctx, overlay.geometry, view);
  if (overlay.fillOpacity > 0) {
    ctx.globalAlpha = overlay.fillOpacity;
    ctx.fillStyle = overlay.fill;
    ctx.fill('evenodd');
    ctx.globalAlpha = 1;
  }
  if (!overlay.line) return;
  ctx.lineJoin = 'round';
  if (overlay.halo) {
    ctx.strokeStyle = MAP_WINDOW_COLORS.polygonHalo;
    ctx.lineWidth = overlay.halo / view.scale;
    ctx.stroke();
  }
  if (overlay.dash) ctx.setLineDash(overlay.dash.map(part => part / view.scale));
  ctx.strokeStyle = overlay.line;
  ctx.lineWidth = (overlay.lineWidth ?? 1) / view.scale;
  ctx.stroke();
  ctx.setLineDash([]);
}

/** The fills on a layer of their own, composited at their opacity, then their outlines at full strength. */
function drawFills(ctx: SKRSContext2D, view: MapView, fills: MapOverlay[]): void {
  if (!fills.length) return;
  const layer: Canvas = createCanvas(Math.round(view.size.width * view.scale), Math.round(view.size.height * view.scale));
  const lctx = layer.getContext('2d');
  lctx.scale(view.scale, view.scale);
  for (const fill of fills) {
    tracePolygon(lctx, fill.geometry, view);
    lctx.fillStyle = fill.fill;
    lctx.fill('evenodd');
  }
  ctx.globalAlpha = fills[0].fillOpacity;
  ctx.drawImage(layer, 0, 0, view.size.width, view.size.height);
  ctx.globalAlpha = 1;
  for (const fill of fills) if (fill.line) drawOverlay(ctx, view, { ...fill, fillOpacity: 0 });
}

/**
 * The window as an image at `view.scale`, so labels read on a phone. Any failure is the 502 "basemap": a
 * card never goes out with an empty window.
 */
export async function renderMapWindow(view: MapView, layers: MapWindowLayers, deps: WindowDeps): Promise<Canvas> {
  const basemapDeps = { fetcher: deps.fetcher ?? globalThis.fetch, signal: deps.signal };
  try {
    const response = await basemapDeps.fetcher(OPENFREEMAP_DARK_STYLE, { signal: deps.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${OPENFREEMAP_DARK_STYLE}`);
    const style = (await response.json()) as BasemapStyle;
    return await renderBasemap(style, view, basemapDeps, {
      radar: async ctx => {
        await layers.base?.(ctx);
        drawFills(ctx, view, layers.fills ?? []);
      },
      outline: ctx => { for (const overlay of layers.overlays ?? []) drawOverlay(ctx, view, overlay); },
    });
  } catch (error) {
    if (deps.signal.aborted) throw error;
    throw new UpstreamError('basemap', error);
  }
}
