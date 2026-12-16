import { seededRandom } from '@/components/Forecast/weatherTints';
import { mix, rgbString, type Rgb } from './color';
import { isGloomy, type HorizonScene } from './scene';
import { skyColors } from './sky';
import type { CardTheme } from './theme';
import { clamp } from '@edgewarn/web-utils/geo';

/**
 * Clouds in the dashboard's own style: flat, rounded and soft, like the weather icons. Each is one smooth
 * silhouette (a pill base with round tops) in a gentle top-to-bottom tint, with a little blur so the glass
 * cards over them read cleanly. Overcast is stacked soft bands, a thunderstorm is a taller tiered stack.
 */
const FAIR_CLOUD: Rgb = [181, 194, 205];
const WHITE: Rgb = [255, 255, 255];
const MOONLIT: Rgb = [170, 185, 230];
const STORM_SHADE: Rgb = [10, 14, 28];
const RAIN_GREY: Rgb = [20, 30, 45];
const SUNSET_TINT: Rgb = [255, 190, 140];
const OPACITY_FROM_CARD = 2.8;
const MIN_OPACITY = 0.38;
const MAX_OPACITY = 0.92;
const CLEAR_SKY_OPACITY = 0.45;
const FOG_BAND_OPACITY = 0.5;
const SOFT_EDGE = 0.035;
/** A thunderstorm sky holds this many clouds per screen width, from far to near. */
const STORM_CLOUDS_PER_SCREEN = 12;
const NIGHT_CLOUD_DIM = 0.55;
const MASSES_PER_SCREEN = 7;
const MASS_MIN_WIDTH = 0.35;
const MASS_WIDTH_RANGE = 0.3;
const MASS_OPACITY = 0.5;
const MASS_BLUR = 0.16;

interface Brush {
  ctx: CanvasRenderingContext2D;
  /** Device pixels per CSS pixel; offscreen sprites are made at this scale so they stay sharp. */
  dpr: number;
  /** Width of the canvas being drawn on (wider than the screen so the layer can drift). */
  width: number;
  /** Width of the screen, which the sun and moon positions are measured against. */
  viewportWidth: number;
  height: number;
  createCanvas: CreateCanvas;
}

/** Makes an offscreen canvas for a cloud sprite. The DOM one by default; a server passes its own. */
type CreateCanvas = (width: number, height: number) => { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D | null };

const createDomCanvas: CreateCanvas = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d') };
};

interface Palette {
  /** The lit top of a cloud. */
  top: Rgb;
  /** The lower, shaded side. */
  bottom: Rgb;
  opacity: number;
}

function sprite(brush: Brush, width: number, height: number) {
  const made = brush.createCanvas(Math.ceil(width * brush.dpr), Math.ceil(height * brush.dpr));
  made.ctx?.scale(brush.dpr, brush.dpr);
  return made;
}

function palette(scene: HorizonScene, theme: CardTheme): Palette {
  const sky = skyColors(scene, theme);
  const base: Rgb = theme.cloud[3] > 0 ? [theme.cloud[0], theme.cloud[1], theme.cloud[2]] : FAIR_CLOUD;
  const night = scene.body.kind === 'moon';
  const stormy = scene.precipitation === 'storm';
  const wet = scene.precipitation !== 'none';
  let top = night ? mix(base, MOONLIT, 0.35) : mix(base, WHITE, 0.65);
  top = mix(top, SUNSET_TINT, sky.warmth * 0.6);
  if (wet) top = mix(top, base, 0.5);
  let bottom = stormy ? mix(base, STORM_SHADE, 0.55) : wet ? mix(base, RAIN_GREY, 0.4) : mix(base, sky.top, 0.35);
  if (night) {
    // Moonlit cloud is a dim silhouette against the sky, not a bright shape.
    top = mix(top, sky.horizon, NIGHT_CLOUD_DIM);
    bottom = mix(bottom, sky.top, NIGHT_CLOUD_DIM);
  }
  return {
    top,
    bottom,
    opacity: theme.cloud[3] > 0 ? clamp(theme.cloud[3] * OPACITY_FROM_CARD, MIN_OPACITY, MAX_OPACITY) : CLEAR_SKY_OPACITY,
  };
}

function capsule(ctx: CanvasRenderingContext2D, left: number, top: number, width: number, height: number) {
  const radius = Math.min(height, width) / 2;
  ctx.beginPath();
  ctx.moveTo(left + radius, top);
  ctx.lineTo(left + width - radius, top);
  ctx.arc(left + width - radius, top + radius, radius, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(left + radius, top + height);
  ctx.arc(left + radius, top + radius, radius, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.fill();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** One cloud outline: a pill base with two or three round tops of different sizes. Drawn in the current fill. */
function silhouette(ctx: CanvasRenderingContext2D, centerX: number, baseY: number, width: number, height: number, random: () => number) {
  const baseHeight = height * 0.42;
  capsule(ctx, centerX - width / 2, baseY - baseHeight, width, baseHeight);
  circle(ctx, centerX + (random() - 0.5) * width * 0.16, baseY - height * 0.4, height * (0.58 + random() * 0.1));
  circle(ctx, centerX - width * (0.24 + random() * 0.06), baseY - height * 0.3, height * (0.36 + random() * 0.08));
  if (random() > 0.35) circle(ctx, centerX + width * (0.24 + random() * 0.06), baseY - height * 0.32, height * (0.42 + random() * 0.08));
}

function tint(ctx: CanvasRenderingContext2D, top: number, bottom: number, pal: Palette) {
  const gradient = ctx.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, rgbString(pal.top));
  gradient.addColorStop(1, rgbString(pal.bottom));
  ctx.fillStyle = gradient;
}

function place(brush: Brush, art: CanvasImageSource,x: number, y: number, width: number, height: number, alpha: number, softness: number) {
  const { ctx } = brush;
  ctx.save();
  ctx.globalAlpha = alpha;
  if ('filter' in ctx) ctx.filter = `blur(${softness}px)`;
  ctx.drawImage(art, x, y, width, height);
  ctx.restore();
}

function drawCloud(brush: Brush, centerX: number, baseY: number, width: number, height: number, pal: Palette, random: () => number) {
  const pad = height * 0.3;
  const sheetW = width + pad * 2;
  const sheetH = height * 1.3;
  const { canvas, ctx } = sprite(brush, sheetW, sheetH);
  if (!ctx) return;
  tint(ctx, 0, sheetH, pal);
  silhouette(ctx, sheetW / 2, sheetH - pad * 0.4, width, height, random);
  place(brush, canvas, centerX - sheetW / 2, baseY - (sheetH - pad * 0.4), sheetW, sheetH, pal.opacity, Math.max(0.5, height * SOFT_EDGE));
}

/** Overcast: wide soft bands stacked down the sky, lighter on top and darker below. */
function drawBands(brush: Brush, scene: HorizonScene, pal: Palette, cover: number, opacity: number, random: () => number) {
  const { ctx, width, height } = brush;
  const count = 4 + Math.round(cover * 3);
  const depth = height * (0.28 + cover * 0.3);
  ctx.save();
  if ('filter' in ctx) ctx.filter = `blur(${Math.max(2, height * 0.022)}px)`;
  for (let band = 0; band < count; band += 1) {
    const level = band / (count - 1);
    const bandHeight = height * (0.05 + random() * 0.05);
    const bandWidth = width * (0.55 + random() * 0.6);
    const left = random() * (width - bandWidth * 0.6) - bandWidth * 0.2;
    const top = level * depth * 0.9 + (random() - 0.5) * bandHeight * 0.5;
    ctx.globalAlpha = opacity * (0.55 - level * 0.2);
    ctx.fillStyle = rgbString(mix(pal.top, pal.bottom, level * (scene.precipitation === 'none' ? 0.6 : 0.9)));
    capsule(ctx, left, top, bandWidth, bandHeight);
  }
  ctx.restore();
}

/** Overcast cloud: big, heavily blurred cloud shapes at low contrast, so they read as depth in the gloom and not as objects. */
function drawMasses(brush: Brush, pal: Palette, scene: HorizonScene, random: () => number) {
  const count = Math.round(MASSES_PER_SCREEN * (brush.width / brush.viewportWidth));
  for (let mass = 0; mass < count; mass += 1) {
    const depth = random();
    const massWidth = brush.viewportWidth * (MASS_MIN_WIDTH + random() * MASS_WIDTH_RANGE);
    const massHeight = massWidth * (0.3 + random() * 0.12);
    const pad = massHeight * 0.4;
    const sheetW = massWidth + pad * 2;
    const sheetH = massHeight * 1.4;
    const { canvas, ctx } = sprite(brush, sheetW, sheetH);
    if (!ctx) continue;
    tint(ctx, 0, sheetH, pal);
    silhouette(ctx, sheetW / 2, sheetH - pad * 0.4, massWidth, massHeight, random);
    const alpha = pal.opacity * MASS_OPACITY * (1 - depth * 0.45) * (0.7 + scene.cloudCover * 0.3);
    place(brush, canvas, random() * brush.width - sheetW / 2, brush.height * (0.08 + depth * 0.55), sheetW, sheetH, alpha, massHeight * MASS_BLUR);
  }
}

/** The cloud layer. `width` may exceed `viewportWidth`; the extra is what drifts into view. */
export function drawCloudLayer(ctx: CanvasRenderingContext2D, width: number, viewportWidth: number, height: number, dpr: number, scene: HorizonScene, theme: CardTheme, createCanvas: CreateCanvas = createDomCanvas) {
  const brush: Brush = { ctx, dpr, width, viewportWidth, height, createCanvas };
  const random = seededRandom(`${scene.seed}-clouds`);
  const pal = palette(scene, theme);
  const category = scene.category;

  if (scene.fog) {
    drawBands(brush, scene, pal, 0.5, pal.opacity * FOG_BAND_OPACITY, random);
    return;
  }
  // Overcast, rain and snow are a sky wash (see drawGloom) with soft, edgeless cloud masses drifting in it.
  if (isGloomy(scene)) {
    drawMasses(brush, pal, scene, random);
    return;
  }
  const perScreen = category === 'partly-cloudy-day' || category === 'partly-cloudy-night'
    ? scene.cloudCover * 10
    : scene.precipitation === 'storm' ? STORM_CLOUDS_PER_SCREEN : 0;
  const count = Math.round(perScreen * (width / viewportWidth));
  const clouds = Array.from({ length: count }, () => ({ depth: random() * 0.62, x: random() * width, size: random(), flat: random() }))
    .sort((a, b) => b.depth - a.depth);
  for (const cloud of clouds) {
    const near = 1.1 - cloud.depth * 0.8;
    const cloudWidth = viewportWidth * (0.13 + 0.12 * cloud.size) * near * (1 + (scene.cloudCover - 0.45) * 0.6);
    const cloudHeight = cloudWidth * (0.36 + 0.1 * cloud.flat) * (1 - cloud.depth * 0.3);
    drawCloud(brush, cloud.x, height * (0.12 + cloud.depth * 0.8) + cloudHeight * 0.9, cloudWidth, cloudHeight, pal, random);
  }
}
