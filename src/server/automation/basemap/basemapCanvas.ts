import { createCanvas, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { featureFilter, latest, normalizePropertyExpression } from '@maplibre/maplibre-gl-style-spec';
import { VectorTile, type VectorTileFeature, type VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { MapView } from '@/components/Automation/shared/camera';
import { MAP_WINDOW_COLORS } from '@/components/Automation/shared/mapWindowStyle';
import { GEOGRAPHIC_BOUNDARY_STYLE } from '@/config/geographicBoundaries';
import { GlyphSource, layoutText, rasterizeText, type RGBA, type TextBlock, type TextStyle } from './basemapGlyphs';
import { mercatorX, mercatorY } from '@/utils/helpers/geo';

/**
 * Draws a MapLibre style onto a canvas without OpenGL: it reads the style's own layers, filters and
 * paint/layout expressions (evaluated by the style spec, as the map does), decodes the vector tiles that
 * cover the window, and paints background, fill and line layers in order. A callback then adds the radar
 * and the outline before the symbol layers, so place labels stay on top.
 *
 * Not drawn: sprite icons that follow a line (road one-way arrows, which only show past zoom 15), and
 * `line-blur`, `fill-antialias` and `*-translate`, which the dark style leaves at their defaults.
 */

const TILE_SIZE = 512;
const MAX_TILES = 36;
const SYMBOL_MARGIN = 24;
const SPRITE_ICON_FALLBACK_SIZE = 1;

interface StyleLayer {
  id: string;
  type: string;
  source?: string;
  'source-layer'?: string;
  minzoom?: number;
  maxzoom?: number;
  filter?: unknown;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

export interface BasemapStyle {
  sources: Record<string, { type: string; url?: string; tiles?: string[]; maxzoom?: number }>;
  layers: StyleLayer[];
  glyphs: string;
  sprite?: string;
}

interface BasemapDeps { fetcher: typeof fetch; signal: AbortSignal }

interface Evaluable { evaluate(globals: { zoom: number }, feature?: unknown): unknown }
interface Point { x: number; y: number }
interface SpriteEntry { x: number; y: number; width: number; height: number; pixelRatio: number }
interface Sprite { image: Image; entries: Record<string, SpriteEntry> }
interface Tile { layers: Record<string, VectorTileLayer>; ox: number; oy: number; k: number; box: { x: number; y: number; size: number } }
interface Box { x0: number; y0: number; x1: number; y1: number }
type Spec = Record<string, { default?: unknown } | undefined>;

async function fetchBytes(url: string, deps: BasemapDeps, emptyOn404 = false): Promise<Uint8Array | null> {
  const response = await deps.fetcher(url, { signal: deps.signal });
  if (response.status === 204 || (emptyOn404 && response.status === 404)) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function fetchJson<T>(url: string, deps: BasemapDeps): Promise<T> {
  const bytes = await fetchBytes(url, deps);
  return JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as T;
}

/** Evaluates a layer's paint and layout properties at the card's zoom, caching each compiled expression. */
class Properties {
  private readonly cache = new Map<string, Evaluable>();
  private readonly layers: StyleLayer[];
  private readonly zoom: number;

  constructor(layers: StyleLayer[], zoom: number) {
    this.layers = layers;
    this.zoom = zoom;
  }

  get<T>(layer: StyleLayer, kind: 'paint' | 'layout', name: string, feature?: unknown): T {
    const key = `${layer.id}/${kind}/${name}`;
    let expression = this.cache.get(key);
    if (!expression) {
      const spec = (latest as unknown as Record<string, Spec>)[`${kind}_${layer.type}`]?.[name];
      const value = (layer[kind] as Record<string, unknown> | undefined)?.[name] ?? spec?.default;
      const root = `layers[${this.layers.indexOf(layer)}].${kind}.${name}`;
      expression = normalizePropertyExpression(value as never, root, spec as never) as unknown as Evaluable;
      this.cache.set(key, expression);
    }
    return expression.evaluate({ zoom: this.zoom }, feature) as T;
  }
}

const rgba = (color: { r: number; g: number; b: number; a: number }): RGBA => (
  color.a > 0 ? { r: (color.r / color.a) * 255, g: (color.g / color.a) * 255, b: (color.b / color.a) * 255, a: color.a } : { r: 0, g: 0, b: 0, a: 0 }
);
const css = (color: { toString(): string }) => color.toString();

async function loadSprite(style: BasemapStyle, deps: BasemapDeps): Promise<Sprite | null> {
  if (!style.sprite) return null;
  try {
    const [entries, png] = await Promise.all([
      fetchJson<Record<string, SpriteEntry>>(`${style.sprite}.json`, deps),
      fetchBytes(`${style.sprite}.png`, deps),
    ]);
    return png ? { image: await loadImage(Buffer.from(png)), entries } : null;
  } catch (error) {
    if (deps.signal.aborted) throw error;
    return null;
  }
}

function spriteCanvas(sprite: Sprite, name: string): { canvas: Canvas; pixelRatio: number } | null {
  const entry = sprite.entries[name];
  if (!entry) return null;
  const canvas = createCanvas(entry.width, entry.height);
  canvas.getContext('2d').drawImage(sprite.image, entry.x, entry.y, entry.width, entry.height, 0, 0, entry.width, entry.height);
  return { canvas, pixelRatio: entry.pixelRatio || 1 };
}

async function loadTiles(style: BasemapStyle, view: MapView, deps: BasemapDeps): Promise<Tile[]> {
  const source = Object.values(style.sources).find(candidate => candidate.type === 'vector');
  if (!source) throw new Error('Style has no vector source');
  const tilejson = source.url ? await fetchJson<{ tiles: string[]; maxzoom?: number }>(source.url, deps) : { tiles: source.tiles ?? [], maxzoom: source.maxzoom };
  const template = tilejson.tiles[0];
  if (!template) throw new Error('Vector source lists no tiles');
  const zoom = view.camera.zoom;
  const z = Math.max(0, Math.min(Math.floor(zoom), tilejson.maxzoom ?? 14));
  const tileSize = TILE_SIZE * 2 ** (zoom - z);
  const world = TILE_SIZE * 2 ** zoom;
  const mercX = mercatorX(view.camera.center[0]);
  const mercY = mercatorY(view.camera.center[1]);
  const left = mercX * world - view.size.width / 2, top = mercY * world - view.size.height / 2;
  const x0 = Math.floor(left / tileSize), x1 = Math.floor((left + view.size.width) / tileSize);
  const y0 = Math.max(0, Math.floor(top / tileSize)), y1 = Math.min(2 ** z - 1, Math.floor((top + view.size.height) / tileSize));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_TILES) throw new Error('Window needs too many tiles');
  const wanted: { x: number; y: number }[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) wanted.push({ x, y });
  return Promise.all(wanted.map(async ({ x, y }) => {
    const wrapped = ((x % 2 ** z) + 2 ** z) % 2 ** z;
    const url = template.replace('{z}', String(z)).replace('{x}', String(wrapped)).replace('{y}', String(y));
    const bytes = await fetchBytes(url, deps, true);
    const layers = bytes ? new VectorTile(new PbfReader(bytes)).layers : {};
    const ox = x * tileSize - left, oy = y * tileSize - top;
    const extent = Object.values(layers)[0]?.extent ?? 4096;
    return { layers, ox, oy, k: tileSize / extent, box: { x: ox, y: oy, size: tileSize } };
  }));
}

function tracePath(ctx: SKRSContext2D, rings: Point[][], tile: Tile, closed: boolean): void {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach((p, i) => {
      const x = tile.ox + p.x * tile.k, y = tile.oy + p.y * tile.k;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    if (closed) ctx.closePath();
  }
}

/** How the reference pass restyles a line layer it redraws over the radar. */
interface LineOverride { color: string; width(styleWidth: number): number }

/** The main road layers the card redraws over the radar, where the style's near-black roads would vanish. */
const ROAD_REFERENCE_LAYERS = new Set(['highway_motorway_inner', 'highway_major_subtle', 'highway_major_inner', 'highway_minor']);
const ROAD_OVER_RADAR: LineOverride = { color: MAP_WINDOW_COLORS.roadOverRadar, width: styleWidth => Math.min(2, Math.max(0.75, styleWidth * 0.4)) };

function drawGeometryLayer(ctx: SKRSContext2D, layer: StyleLayer, tiles: Tile[], props: Properties, sprite: Sprite | null, zoom: number, pass: ReturnType<typeof featureFilter>, override?: LineOverride): void {
  const sourceLayer = layer['source-layer'] ?? '';
  const isLine = layer.type === 'line';
  const cap = isLine ? props.get<string>(layer, 'layout', 'line-cap') : 'butt';
  const join = isLine ? props.get<string>(layer, 'layout', 'line-join') : 'miter';
  for (const tile of tiles) {
    const data = tile.layers[sourceLayer];
    if (!data) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tile.box.x, tile.box.y, tile.box.size, tile.box.size);
    ctx.clip();
    for (let i = 0; i < data.length; i++) {
      const feature = data.feature(i);
      if (!pass.filter({ zoom }, feature as never)) continue;
      if (layer.type === 'fill') {
        if (feature.type !== 3) continue;
        const opacity = props.get<number>(layer, 'paint', 'fill-opacity', feature);
        const pattern = props.get<unknown>(layer, 'paint', 'fill-pattern', feature);
        const name = typeof pattern === 'string' ? pattern : (pattern as { toString(): string } | null)?.toString();
        const icon = name && sprite ? spriteCanvas(sprite, name) : null;
        ctx.globalAlpha = opacity;
        ctx.fillStyle = icon ? (ctx.createPattern(icon.canvas, 'repeat') ?? css(props.get(layer, 'paint', 'fill-color', feature))) : css(props.get(layer, 'paint', 'fill-color', feature));
        tracePath(ctx, feature.loadGeometry(), tile, true);
        ctx.fill('evenodd');
        const outline = props.get<{ toString(): string } | null>(layer, 'paint', 'fill-outline-color', feature);
        if (outline) { ctx.strokeStyle = css(outline); ctx.lineWidth = 1; ctx.stroke(); }
      } else if (layer.type === 'line') {
        if (feature.type === 1) continue;
        const width = props.get<number>(layer, 'paint', 'line-width', feature);
        if (!(width > 0)) continue;
        ctx.globalAlpha = override ? 1 : props.get<number>(layer, 'paint', 'line-opacity', feature);
        ctx.strokeStyle = override ? override.color : css(props.get(layer, 'paint', 'line-color', feature));
        ctx.lineWidth = override ? override.width(width) : width;
        ctx.lineCap = cap as CanvasLineCap;
        ctx.lineJoin = join as CanvasLineJoin;
        const dash = props.get<number[] | undefined>(layer, 'paint', 'line-dasharray', feature);
        ctx.setLineDash(dash ? dash.map(part => part * ctx.lineWidth) : []);
        tracePath(ctx, feature.loadGeometry(), tile, feature.type === 3);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/** The map's shoreline stroke: `GEOGRAPHIC_BOUNDARY_STYLE.width` is a linear ramp from zoom 3 to 8, clamped at both ends. */
function shorelineWidth(zoom: number): number {
  const [, , , z0, w0, z1, w1] = GEOGRAPHIC_BOUNDARY_STYLE.width as unknown as [string, unknown, unknown, number, number, number, number];
  return w0 + (w1 - w0) * Math.min(1, Math.max(0, (zoom - z0) / (z1 - z0)));
}

/** Outlines land along the style's water polygons, as the map does above its imagery. */
function drawShoreline(ctx: SKRSContext2D, layer: StyleLayer, tiles: Tile[], zoom: number, pass: ReturnType<typeof featureFilter>): void {
  const sourceLayer = layer['source-layer'] ?? '';
  ctx.strokeStyle = GEOGRAPHIC_BOUNDARY_STYLE.color;
  ctx.globalAlpha = GEOGRAPHIC_BOUNDARY_STYLE.opacity;
  ctx.lineWidth = shorelineWidth(zoom);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const tile of tiles) {
    const data = tile.layers[sourceLayer];
    if (!data) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tile.box.x, tile.box.y, tile.box.size, tile.box.size);
    ctx.clip();
    for (let i = 0; i < data.length; i++) {
      const feature = data.feature(i);
      if (feature.type !== 3 || !pass.filter({ zoom }, feature as never)) continue;
      tracePath(ctx, feature.loadGeometry(), tile, true);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

interface Candidate {
  layer: StyleLayer;
  feature: VectorTileFeature;
  tile: Tile;
  text: string;
  style: TextStyle;
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

const ANCHORS: Record<string, [number, number]> = {
  center: [0.5, 0.5], left: [0, 0.5], right: [1, 0.5], top: [0.5, 0], bottom: [0.5, 1],
  'top-left': [0, 0], 'top-right': [1, 0], 'bottom-left': [0, 1], 'bottom-right': [1, 1],
};

/** Positions along a line (map pixels) where a label of `width` fits, `spacing` apart, centred on the line. */
function lineStops(points: Point[], width: number, spacing: number): { x: number; y: number; angle: number }[] {
  const lengths: number[] = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = lengths[lengths.length - 1];
  if (total < width) return [];
  const at = (distance: number) => {
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < distance) i++;
    const span = lengths[i] - lengths[i - 1] || 1;
    const t = (distance - lengths[i - 1]) / span;
    const a = points[i - 1], b = points[i];
    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (angle > Math.PI / 2 || angle < -Math.PI / 2) angle += Math.PI;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) };
  };
  const stops = [at(total / 2)];
  for (let d = spacing; total / 2 - d >= width / 2; d += spacing) stops.push(at(total / 2 - d), at(total / 2 + d));
  return stops;
}

function drawSymbols(ctx: SKRSContext2D, view: MapView, props: Properties, sprite: Sprite | null, glyphs: GlyphSource, candidates: Candidate[]): void {
  const placed: Box[] = [];
  const { width: W, height: H } = view.size;
  const inside = (x: number, y: number) => x > -SYMBOL_MARGIN && y > -SYMBOL_MARGIN && x < W + SYMBOL_MARGIN && y < H + SYMBOL_MARGIN;

  const layouts = new Map<Candidate, TextBlock | null>();
  for (const candidate of candidates) layouts.set(candidate, layoutText(candidate.text, glyphs, candidate.style));

  for (const candidate of candidates) {
    const { layer, feature, tile, style: text } = candidate;
    const block = layouts.get(candidate);
    const icon = (() => {
      const name = props.get<{ toString(): string } | string>(layer, 'layout', 'icon-image', feature)?.toString();
      return name && sprite ? spriteCanvas(sprite, name) : null;
    })();
    if (!block && !icon) continue;
    const line = props.get<string>(layer, 'layout', 'symbol-placement', feature) === 'line';
    const padding = props.get<number>(layer, 'layout', 'text-padding', feature);
    const geometry = feature.loadGeometry();
    const toMap = (p: Point): Point => ({ x: tile.ox + p.x * tile.k, y: tile.oy + p.y * tile.k });

    if (line && block) {
      const spacing = props.get<number>(layer, 'layout', 'symbol-spacing', feature);
      for (const part of geometry) {
        for (const stop of lineStops(part.map(toMap), block.width, spacing)) {
          if (!inside(stop.x, stop.y)) continue;
          const cos = Math.abs(Math.cos(stop.angle)), sin = Math.abs(Math.sin(stop.angle));
          const halfW = (block.width * cos + block.height * sin) / 2 + padding, halfH = (block.width * sin + block.height * cos) / 2 + padding;
          const box = { x0: stop.x - halfW, y0: stop.y - halfH, x1: stop.x + halfW, y1: stop.y + halfH };
          if (placed.some(other => overlaps(box, other))) continue;
          placed.push(box);
          const raster = rasterizeText(block, text, view.scale);
          ctx.save();
          ctx.translate(stop.x, stop.y);
          ctx.rotate(stop.angle);
          ctx.drawImage(raster.canvas, -block.width / 2 - raster.pad, -block.height / 2 - raster.pad, raster.canvas.width / view.scale, raster.canvas.height / view.scale);
          ctx.restore();
        }
      }
      continue;
    }

    const anchor = ANCHORS[props.get<string>(layer, 'layout', 'text-anchor', feature)] ?? ANCHORS.center;
    const offset = props.get<[number, number]>(layer, 'layout', 'text-offset', feature);
    const iconScale = props.get<number>(layer, 'layout', 'icon-size', feature) || SPRITE_ICON_FALLBACK_SIZE;
    for (const part of geometry) {
      const at = part[0];
      if (!at) continue;
      const p = toMap(at);
      if (!inside(p.x, p.y)) continue;
      const boxes: Box[] = [];
      let textBox: { x0: number; y0: number } | null = null;
      if (block) {
        const x0 = p.x + offset[0] * text.size - block.width * anchor[0];
        const y0 = p.y + offset[1] * text.size - block.height * anchor[1];
        textBox = { x0, y0 };
        boxes.push({ x0: x0 - padding, y0: y0 - padding, x1: x0 + block.width + padding, y1: y0 + block.height + padding });
      }
      let iconSize = 0;
      if (icon) {
        iconSize = (icon.canvas.width / icon.pixelRatio) * iconScale;
        const pad = props.get<number>(layer, 'layout', 'icon-padding', feature);
        boxes.push({ x0: p.x - iconSize / 2 - pad, y0: p.y - iconSize / 2 - pad, x1: p.x + iconSize / 2 + pad, y1: p.y + iconSize / 2 + pad });
      }
      if (boxes.some(box => placed.some(other => overlaps(box, other)))) continue;
      placed.push(...boxes);
      if (icon) {
        ctx.save();
        ctx.globalAlpha = props.get<number>(layer, 'paint', 'icon-opacity', feature);
        ctx.drawImage(icon.canvas, p.x - iconSize / 2, p.y - iconSize / 2, iconSize, (icon.canvas.height / icon.pixelRatio) * iconScale);
        ctx.restore();
      }
      if (block && textBox) {
        const raster = rasterizeText(block, text, view.scale);
        ctx.drawImage(raster.canvas, textBox.x0 - raster.pad, textBox.y0 - raster.pad, raster.canvas.width / view.scale, raster.canvas.height / view.scale);
      }
    }
  }
}

/** What the caller paints into the basemap, in map pixels (the canvas is scaled by `view.scale`). */
interface BasemapHooks {
  /** Once every fill and line layer is down: the radar goes here. */
  radar?: (ctx: SKRSContext2D) => void | Promise<void>;
  /** After the radar and the reference lines, before the labels: the alert's outline goes here. */
  outline?: (ctx: SKRSContext2D) => void | Promise<void>;
}

/**
 * The window's basemap: every background, fill and line layer in style order, then the radar hook, then
 * the lines the map keeps above its imagery (borders, shoreline, main roads), then the outline hook, then
 * every symbol layer so labels sit on top.
 */
export async function renderBasemap(style: BasemapStyle, view: MapView, deps: BasemapDeps, hooks: BasemapHooks = {}): Promise<Canvas> {
  const zoom = view.camera.zoom;
  const props = new Properties(style.layers, zoom);
  const [tiles, sprite] = await Promise.all([loadTiles(style, view, deps), loadSprite(style, deps)]);
  const canvas = createCanvas(Math.round(view.size.width * view.scale), Math.round(view.size.height * view.scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(view.scale, view.scale);

  const visible = style.layers.filter(layer => (layer.layout?.visibility ?? 'visible') !== 'none' && zoom >= (layer.minzoom ?? 0) && zoom < (layer.maxzoom ?? 24));
  const filters = new Map(visible.map(layer => [layer, featureFilter(layer.filter as never, `layers[${style.layers.indexOf(layer)}].filter`)]));
  // The style interleaves symbol layers with road and border layers, so geometry is every non-symbol layer.
  const geometry = visible.filter(layer => layer.type !== 'symbol');

  for (const layer of geometry) {
    if (layer.type === 'background') {
      ctx.globalAlpha = props.get<number>(layer, 'paint', 'background-opacity');
      ctx.fillStyle = css(props.get(layer, 'paint', 'background-color'));
      ctx.fillRect(0, 0, view.size.width, view.size.height);
      ctx.globalAlpha = 1;
    } else if (layer.type === 'fill' || layer.type === 'line') {
      drawGeometryLayer(ctx, layer, tiles, props, sprite, zoom, filters.get(layer)!);
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    }
  }
  await hooks.radar?.(ctx);

  for (const layer of geometry) {
    const sourceLayer = layer['source-layer'];
    const pass = filters.get(layer)!;
    if (layer.type === 'line' && sourceLayer === 'boundary') drawGeometryLayer(ctx, layer, tiles, props, sprite, zoom, pass);
    else if (layer.type === 'line' && ROAD_REFERENCE_LAYERS.has(layer.id)) drawGeometryLayer(ctx, layer, tiles, props, sprite, zoom, pass, ROAD_OVER_RADAR);
    else if (layer.type === 'fill' && sourceLayer === 'water') drawShoreline(ctx, layer, tiles, zoom, pass);
    else continue;
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  }
  await hooks.outline?.(ctx);

  const glyphs = new GlyphSource(style.glyphs, 'Noto Sans Regular', deps.fetcher, deps.signal);
  const symbolLayers = visible.filter(layer => layer.type === 'symbol').reverse();
  const candidates: Candidate[] = [];
  for (const layer of symbolLayers) {
    const pass = filters.get(layer)!;
    for (const tile of tiles) {
      const data = tile.layers[layer['source-layer'] ?? ''];
      if (!data) continue;
      for (let i = 0; i < data.length; i++) {
        const feature = data.feature(i);
        if (!pass.filter({ zoom }, feature as never)) continue;
        const field = props.get<{ toString(): string } | string | null>(layer, 'layout', 'text-field', feature);
        let text = field == null ? '' : String(field.toString());
        if (props.get<string>(layer, 'layout', 'text-transform', feature) === 'uppercase') text = text.toUpperCase();
        const size = props.get<number>(layer, 'layout', 'text-size', feature);
        const justify = props.get<string>(layer, 'layout', 'text-justify', feature);
        const textStyle: TextStyle = {
          size,
          color: rgba(props.get(layer, 'paint', 'text-color', feature)),
          haloColor: rgba(props.get(layer, 'paint', 'text-halo-color', feature)),
          haloWidth: props.get<number>(layer, 'paint', 'text-halo-width', feature),
          haloBlur: props.get<number>(layer, 'paint', 'text-halo-blur', feature),
          letterSpacing: props.get<number>(layer, 'layout', 'text-letter-spacing', feature),
          maxWidth: props.get<number>(layer, 'layout', 'text-max-width', feature),
          justify: justify === 'left' || justify === 'right' ? justify : 'center',
        };
        candidates.push({ layer, feature, tile, text, style: textStyle });
      }
    }
  }
  await glyphs.load(candidates.map(candidate => candidate.text));
  drawSymbols(ctx, view, props, sprite, glyphs, candidates);
  return canvas;
}
