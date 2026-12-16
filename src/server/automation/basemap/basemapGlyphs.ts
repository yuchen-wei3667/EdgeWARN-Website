import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { PbfReader } from 'pbf';

/**
 * Text for the basemap, drawn the way MapLibre draws it: from the style's own glyph files (signed distance
 * fields, 24 px, 3 px border), thresholded at the output density for the fill and the halo. Pure JS on
 * `@napi-rs/canvas`, so the card needs no OpenGL.
 */

/** Glyph files are rendered at this size, with this border, and an edge at `SDF_EDGE` (cutoff 0.25, radius 8). */
const GLYPH_PX = 24;
const BORDER = 3;
const SDF_EDGE = 191.25;
const SDF_PER_PX = 255 / 8;
/** A glyph's `top` is measured from this many glyph pixels below its baseline-relative origin (capital E: 26 - 9 = 17 tall). */
const GLYPH_BASELINE = 26;
/** Baseline of a line, as a share of the text size from the middle of its line box (centres capitals). */
const BASELINE_FROM_MIDDLE = 0.35;
const LINE_HEIGHT = 1.2;

interface Glyph { id: number; bitmap: Uint8Array; width: number; height: number; left: number; top: number; advance: number; sdf?: Canvas }
type GlyphMap = Map<number, Glyph>;

export interface RGBA { r: number; g: number; b: number; a: number }

export interface TextStyle {
  size: number;
  color: RGBA;
  haloColor: RGBA;
  haloWidth: number;
  haloBlur: number;
  letterSpacing: number;
  /** In ems, as MapLibre's `text-max-width`. */
  maxWidth: number;
  justify: 'left' | 'center' | 'right';
}

interface PlacedGlyph { glyph: Glyph; x: number }
interface Line { glyphs: PlacedGlyph[]; width: number }
export interface TextBlock { lines: Line[]; width: number; height: number; size: number }

function readGlyph(tag: number, glyph: Glyph, pbf: PbfReader): void {
  if (tag === 1) glyph.id = pbf.readVarint();
  else if (tag === 2) glyph.bitmap = pbf.readBytes();
  else if (tag === 3) glyph.width = pbf.readVarint();
  else if (tag === 4) glyph.height = pbf.readVarint();
  else if (tag === 5) glyph.left = pbf.readSVarint();
  else if (tag === 6) glyph.top = pbf.readSVarint();
  else if (tag === 7) glyph.advance = pbf.readVarint();
}

function readStack(tag: number, out: GlyphMap, pbf: PbfReader): void {
  if (tag !== 3) return;
  const glyph: Glyph = { id: 0, bitmap: new Uint8Array(), width: 0, height: 0, left: 0, top: 0, advance: 0 };
  pbf.readMessage(readGlyph, glyph);
  out.set(glyph.id, glyph);
}

export function decodeGlyphs(bytes: Uint8Array): GlyphMap {
  const out: GlyphMap = new Map();
  new PbfReader(bytes).readFields((tag, map: GlyphMap, pbf) => { if (tag === 1) pbf.readMessage(readStack, map); }, out);
  return out;
}

/** Glyph files never change, so the ranges are kept across requests. */
const RANGES = new Map<string, Promise<GlyphMap>>();

/** The glyph ranges one style's text needs, fetched on demand. A range the server lacks is empty, except Latin. */
export class GlyphSource {
  private readonly glyphs: GlyphMap = new Map();
  private readonly template: string;
  private readonly font: string;
  private readonly fetcher: typeof fetch;
  private readonly signal: AbortSignal;

  constructor(template: string, font: string, fetcher: typeof fetch, signal: AbortSignal) {
    this.template = template;
    this.font = font;
    this.fetcher = fetcher;
    this.signal = signal;
  }

  private range(start: number): Promise<GlyphMap> {
    const url = this.template.replace('{fontstack}', encodeURIComponent(this.font)).replace('{range}', `${start}-${start + 255}`);
    let cached = RANGES.get(url);
    if (!cached) {
      cached = (async () => {
        const response = await this.fetcher(url, { signal: this.signal });
        if (response.status === 404 && start !== 0) return new Map();
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        return decodeGlyphs(new Uint8Array(await response.arrayBuffer()));
      })();
      RANGES.set(url, cached);
      cached.catch(() => RANGES.delete(url));
    }
    return cached;
  }

  /** Fetches every range the given strings use. */
  async load(texts: Iterable<string>): Promise<void> {
    const starts = new Set<number>([0]);
    for (const text of texts) for (const char of text) starts.add(Math.floor((char.codePointAt(0) ?? 0) / 256) * 256);
    await Promise.all([...starts].map(async start => {
      try {
        for (const [id, glyph] of await this.range(start)) this.glyphs.set(id, glyph);
      } catch (error) {
        if (start === 0 || this.signal.aborted) throw error;
      }
    }));
  }

  get(char: string): Glyph | undefined {
    return this.glyphs.get(char.codePointAt(0) ?? 0);
  }
}

/** Lays text out in map pixels: lines wrapped at `maxWidth` ems, each justified in the block. */
export function layoutText(text: string, source: GlyphSource, style: TextStyle): TextBlock | null {
  const k = style.size / GLYPH_PX;
  const spacing = style.letterSpacing * style.size;
  const wordWidth = (word: string) => [...word].reduce((sum, char) => sum + (source.get(char)?.advance ?? 0) * k + spacing, 0);
  const limit = style.maxWidth * style.size;
  const wrapped: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && wordWidth(candidate) > limit) { wrapped.push(line); line = word; } else line = candidate;
    }
    wrapped.push(line);
  }
  const lines: Line[] = wrapped.map(content => {
    const glyphs: PlacedGlyph[] = [];
    let x = 0;
    for (const char of content) {
      const glyph = source.get(char);
      if (!glyph) { x += 0.3 * style.size; continue; }
      glyphs.push({ glyph, x });
      x += glyph.advance * k + spacing;
    }
    return { glyphs, width: Math.max(0, x - spacing) };
  });
  if (lines.every(line => line.glyphs.length === 0)) return null;
  const width = Math.max(...lines.map(line => line.width));
  return { lines, width, height: lines.length * LINE_HEIGHT * style.size, size: style.size };
}

/** The glyph's distance field as a grey image, built once. */
function sdfImage(glyph: Glyph): Canvas {
  if (glyph.sdf) return glyph.sdf;
  const width = glyph.width + 2 * BORDER, height = glyph.height + 2 * BORDER;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const v = glyph.bitmap[i] ?? 0;
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  glyph.sdf = canvas;
  return canvas;
}

interface TextRaster {
  canvas: Canvas;
  /** Map pixels from the canvas's top-left corner to the block's top-left corner. */
  pad: number;
}

/**
 * The block as an RGBA image at `scale` times map pixels: halo under fill, both thresholded from the
 * distance field at the output density so edges stay sharp at any text size.
 */
export function rasterizeText(block: TextBlock, style: TextStyle, scale: number): TextRaster {
  const k = block.size / GLYPH_PX;
  const kOut = k * scale;
  const pad = Math.ceil(style.haloWidth + BORDER * k + 1);
  const width = Math.ceil((block.width + 2 * pad) * scale);
  const height = Math.ceil((block.height + 2 * pad) * scale);
  const field = createCanvas(width, height);
  const fctx = field.getContext('2d');
  fctx.fillStyle = '#000';
  fctx.fillRect(0, 0, width, height);
  fctx.globalCompositeOperation = 'lighten';
  fctx.imageSmoothingEnabled = true;
  block.lines.forEach((line, row) => {
    const offset = style.justify === 'left' ? 0 : style.justify === 'right' ? block.width - line.width : (block.width - line.width) / 2;
    const baseline = row * LINE_HEIGHT * block.size + (LINE_HEIGHT * block.size) / 2 + BASELINE_FROM_MIDDLE * block.size;
    for (const { glyph, x } of line.glyphs) {
      if (glyph.width === 0 || glyph.height === 0) continue;
      const image = sdfImage(glyph);
      fctx.drawImage(
        image,
        (pad + offset + x + (glyph.left - BORDER) * k) * scale,
        (pad + baseline - (GLYPH_BASELINE + glyph.top + BORDER) * k) * scale,
        image.width * kOut,
        image.height * kOut,
      );
    }
  });
  const src = fctx.getImageData(0, 0, width, height).data;
  const out = createCanvas(width, height);
  const octx = out.getContext('2d');
  const result = octx.createImageData(width, height);
  const haloOut = style.haloWidth * scale;
  const soft = Math.max(1, style.haloBlur * scale);
  const { color: fill, haloColor: halo } = style;
  for (let i = 0; i < width * height; i++) {
    const dist = ((src[i * 4] - SDF_EDGE) / SDF_PER_PX) * kOut;
    const fa = Math.min(1, Math.max(0, dist + 0.5)) * fill.a;
    const ha = haloOut > 0 ? Math.min(1, Math.max(0, (dist + haloOut) / soft + 0.5)) * halo.a : 0;
    const alpha = fa + ha * (1 - fa);
    if (alpha <= 0) continue;
    result.data[i * 4] = (fill.r * fa + halo.r * ha * (1 - fa)) / alpha;
    result.data[i * 4 + 1] = (fill.g * fa + halo.g * ha * (1 - fa)) / alpha;
    result.data[i * 4 + 2] = (fill.b * fa + halo.b * ha * (1 - fa)) / alpha;
    result.data[i * 4 + 3] = alpha * 255;
  }
  octx.putImageData(result, 0, 0);
  return { canvas: out, pad };
}
