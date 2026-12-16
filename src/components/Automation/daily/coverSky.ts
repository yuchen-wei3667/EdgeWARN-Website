import { mix, smoothstep, type Rgb } from '@/components/Dashboard/horizon/color';
import {
  DAY_HORIZON, DAY_ZENITH, DAYLIGHT_CLOUD_LOSS, DAYLIGHT_FULL_AT_DEG, GLOOM_DAY_LOW, GLOOM_DAY_TOP, GLOOM_LOW_SHARE,
  GLOOM_NIGHT_LOW, GLOOM_NIGHT_TOP, GLOOM_OPACITY, NIGHT_FULL_AT_DEG, NIGHT_HORIZON, NIGHT_STRENGTH, NIGHT_ZENITH,
  SUNRISE_GLOW, TWILIGHT_PURPLE, WARM_BAND_DEG, WARM_STRENGTH,
} from '@/components/Dashboard/horizon/sky';
import { CARD_LAYOUT, CARD_VARIETY } from './cardLayout';
import { random } from './coverChrome';
import type { CoverHour, CoverSun, Fall } from './copy';
import type { CoverSkyState } from './coverDesign';
import type { CardEnv } from './painter';
import { clamp } from '@edgewarn/web-utils/geo';

/**
 * The adaptive sky every new cover sits on: the dashboard's
 * horizon recipe (`horizon/sky.ts`: sun altitude, cloud, twilight warmth, night, gloom under rain),
 * drawn for the hour the headline is about, with the card's own marks over it: the sun, soft cumulus,
 * stars, rain, snow, sleet, lightning, fog and wind. The ink is light or dark, whichever reads better,
 * and the sky's ends are pulled toward the ink's opposite until both reach `CARD_VARIETY.minContrast`.
 */

const W = CARD_LAYOUT.width;
const H = CARD_LAYOUT.height;
const U = CARD_VARIETY.unit;

/** The dashboard's page navy with its card tint, which a card cannot read, as fixed colours. */
const BASE_TOP: Rgb = [22, 40, 84];
const BASE_HORIZON: Rgb = [58, 86, 140];
/** The dashboard opens the sky by 0.7; the cover by more, so day reads as day. */
const DAYLIGHT_STRENGTH = 0.85;
const SNOW_TOP: Rgb = [118, 134, 158];
const SNOW_LOW: Rgb = [200, 210, 224];
const FOG_TOP: Rgb = [150, 158, 168];
const FOG_LOW: Rgb = [198, 203, 209];
const STORM_TOP: Rgb = [22, 26, 46];
const STORM_LOW: Rgb = [70, 66, 92];
const ICE_TOP: Rgb = [56, 88, 116];
const ICE_LOW: Rgb = [150, 182, 200];
const INK_LIGHT: Rgb = [244, 247, 251];
const INK_DARK: Rgb = [16, 32, 47];
const DARKEN: Rgb = [8, 12, 20];
const WHITE: Rgb = [255, 255, 255];

export const rgb = (c: readonly number[]) => `rgb(${Math.round(c[0])} ${Math.round(c[1])} ${Math.round(c[2])})`;
export const rgba = (c: readonly number[], a: number) => `rgb(${Math.round(c[0])} ${Math.round(c[1])} ${Math.round(c[2])} / ${a})`;

/** Scales a colour's HSL saturation by `k` (capped at 1). */
function saturate(c: readonly number[], k: number): Rgb {
  const [r, g, b] = c.map(v => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [c[0], c[1], c[2]];
  const d = max - min;
  const sat = Math.min(1, (l > 0.5 ? d / (2 - max - min) : d / (max + min)) * k);
  const hue = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const x = (t + 1) % 1;
    return x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
  };
  return [channel(hue + 1 / 3) * 255, channel(hue) * 255, channel(hue - 1 / 3) * 255];
}

const linear = (v: number) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const luminance = (c: readonly number[]) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);

/** WCAG contrast ratio. */
export function contrast(a: readonly number[], b: readonly number[]): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Darkens (light ink) or lightens (dark ink) one end of the sky until the ink reaches `min`, keeping its hue. */
function fitSky(c: Rgb, ink: Rgb, min: number): Rgb {
  const toward = ink === INK_LIGHT ? DARKEN : WHITE;
  let out = c;
  for (let t = 0.05; contrast(out, ink) < min && t <= 1.0001; t += 0.05) out = mix(c, toward, t);
  return out;
}

export interface CoverSkyColors {
  top: Rgb;
  horizon: Rgb;
  ink: Rgb;
  /** Dark ink on a light sky. */
  light: boolean;
  /** The sun disc's centre, or null when it is down, clouded over, or kept off the text. */
  sun: { x: number; y: number } | null;
}

const has = (falls: Fall[], fall: Fall) => falls.includes(fall);

/** The sky's two ends, its ink and the sun. `sun: false` keeps the disc off a sky full of text. */
export function coverSkyColors(state: CoverSkyState, options: { sun?: boolean } = {}): CoverSkyColors {
  const { altitudeDeg: alt, cloud, wet, falls, fog } = state;
  const daylight = smoothstep(0, DAYLIGHT_FULL_AT_DEG, alt) * (1 - cloud * DAYLIGHT_CLOUD_LOSS);
  const warmth = clamp(1 - Math.abs(alt) / WARM_BAND_DEG, 0, 1) * (1 - cloud * 0.7);
  const night = smoothstep(0, NIGHT_FULL_AT_DEG, -alt);
  let top = mix(mix(BASE_TOP, DAY_ZENITH, daylight * DAYLIGHT_STRENGTH), NIGHT_ZENITH, night * NIGHT_STRENGTH);
  let horizon = mix(mix(BASE_HORIZON, DAY_HORIZON, daylight * DAYLIGHT_STRENGTH), NIGHT_HORIZON, night * NIGHT_STRENGTH);
  top = mix(top, TWILIGHT_PURPLE, warmth * 0.35);
  horizon = mix(horizon, SUNRISE_GLOW, warmth * WARM_STRENGTH);
  const gloom = wet ? GLOOM_OPACITY : cloud >= 0.6 ? 0.6 : 0;
  if (gloom) {
    top = mix(top, night > 0.5 ? GLOOM_NIGHT_TOP : GLOOM_DAY_TOP, gloom);
    horizon = mix(horizon, night > 0.5 ? GLOOM_NIGHT_LOW : GLOOM_DAY_LOW, gloom * GLOOM_LOW_SHARE);
  }
  if (has(falls, 'snow')) { top = mix(top, SNOW_TOP, 0.8); horizon = mix(horizon, SNOW_LOW, 0.85); }
  if (has(falls, 'storm')) { top = mix(top, STORM_TOP, 0.45); horizon = mix(horizon, STORM_LOW, 0.3); }
  if (has(falls, 'ice')) { top = mix(top, ICE_TOP, 0.3); horizon = mix(horizon, ICE_LOW, 0.25); }
  if (fog) { top = mix(top, FOG_TOP, 0.85); horizon = mix(horizon, FOG_LOW, 0.9); }
  // The dashboard's fair-weather boost, easing off under cloud; rain and night get a smaller lift so they keep their mood.
  const vivid = fog ? 0.9 : has(falls, 'snow') ? 1.15 : wet ? 1.35 : night > 0.5 ? 1.4 : 1 + 0.8 * (1 - cloud * 0.5);
  top = saturate(top, vivid);
  horizon = saturate(horizon, vivid);
  // The ink that reads better against the weaker end, then both ends pulled to the ratio.
  const worst = (ink: Rgb) => Math.min(contrast(top, ink), contrast(horizon, ink));
  const light = worst(INK_DARK) > worst(INK_LIGHT);
  const ink = light ? INK_DARK : INK_LIGHT;
  top = fitSky(top, ink, CARD_VARIETY.minContrast);
  horizon = fitSky(horizon, ink, CARD_VARIETY.minContrast);
  const showSun = options.sun !== false && alt > -2 && cloud < 0.6 && !wet && !fog;
  const sun = showSun ? { x: W * CARD_VARIETY.sun.x, y: H * (CARD_VARIETY.sun.y - alt * CARD_VARIETY.sun.climb) / 100 } : null;
  return { top, horizon, ink, light, sun };
}

/** A radial fade filling the unit circle, lit from the upper left: one cloud puff. */
function softFill(ctx: CanvasRenderingContext2D, color: readonly number[], core: number, middle: number) {
  const gradient = ctx.createRadialGradient(-0.16, -0.28, 0, 0, 0, 1);
  gradient.addColorStop(0, rgba(color, core));
  gradient.addColorStop(0.55, rgba(color, middle));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
}

/** One soft ellipse: a radial fade from its upper left, with no hard edge. */
function softEllipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: readonly [readonly number[], number, number]) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  softFill(ctx, ...fill);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const PUFFS = {
  fog: [[255, 255, 255], 0.6, 0.35],
  fairLit: [[255, 255, 255], 0.95, 0.7],
  fairShade: [[196, 208, 222], 0.9, 0.6],
  stormLit: [[174, 185, 198], 0.92, 0.66],
  stormShade: [[95, 107, 123], 0.9, 0.6],
} as const;

/**
 * One cumulus, built the way soft clouds are painted: a dozen or more puffs, each a radial fade,
 * scattered under a dome (tallest in the middle) over a flat, shaded belly. Puffs high in the dome take
 * the lit colour, lower ones the shade, so the cloud is bright on top and grey-blue underneath. It is
 * drawn on its own canvas and laid down at `opacity`, so overlaps build density inside the cloud only.
 */
export function drawCumulus(ctx: CanvasRenderingContext2D, env: CardEnv, r: () => number, cx: number, base: number, w: number, storm: boolean, opacity: number) {
  const h = w * 0.38;
  const n = Math.min(28, Math.round(12 + w / 25));
  const left = Math.floor(cx - w / 2 - h);
  const top = Math.floor(base - h * 1.8);
  const { canvas, ctx: own } = env.createCanvas(Math.ceil(w + h * 2), Math.ceil(h * 2.2));
  own.translate(-left, -top);
  const lit: [number, number, number][] = [];
  const shade: [number, number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    const t = 0.06 + r() * 0.88;
    const dome = Math.sin(Math.PI * t);
    const rad = h * (0.24 + 0.34 * dome) * (0.85 + r() * 0.3);
    const x = cx - w / 2 + t * w;
    const y = base - rad * 0.6 - r() * dome * h * 0.5;
    (y < base - h * 0.5 ? lit : shade).push([x, y, rad]);
  }
  const [litFill, shadeFill] = storm ? [PUFFS.stormLit, PUFFS.stormShade] : [PUFFS.fairLit, PUFFS.fairShade];
  softEllipse(own, cx, base - h * 0.2, w * 0.44, h * 0.22, shadeFill);
  for (const [x, y, rad] of shade) softEllipse(own, x, y, rad, rad, shadeFill);
  for (const [x, y, rad] of lit) softEllipse(own, x, y, rad, rad, litFill);
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.drawImage(canvas, left, top);
  ctx.restore();
}

/** A soft fog bank. */
export function drawFogBank(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, opacity: number) {
  ctx.save();
  ctx.globalAlpha *= opacity;
  softEllipse(ctx, x, y, rx, ry, PUFFS.fog);
  ctx.restore();
}

const BOLT = 'M820 140 L770 330 L812 330 L752 560 L870 300 L824 300 L866 140 Z';

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * The full-card sky: its gradient, the sun disc and glow, and the marks, seeded by the date and hour so
 * a day always draws the same. `marks` scales the marks' opacity (the sentence layout keeps them faint).
 */
export function drawCoverSky(ctx: CanvasRenderingContext2D, env: CardEnv, state: CoverSkyState, colors: CoverSkyColors, marks = 1) {
  const fill = ctx.createLinearGradient(0, 0, 0, H);
  fill.addColorStop(0, rgb(colors.top));
  fill.addColorStop(1, rgb(colors.horizon));
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, W, H);

  const s = CARD_VARIETY.sun;
  if (colors.sun) {
    const { x, y } = colors.sun;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, s.glow * U);
    const disc = s.disc / s.glow;
    glow.addColorStop(0, 'rgb(255 240 214 / 0.95)');
    glow.addColorStop(disc, 'rgb(255 240 214 / 0.95)');
    glow.addColorStop((s.disc + s.edge) / s.glow, 'rgb(255 226 170 / 0.35)');
    glow.addColorStop(1, 'rgb(255 226 170 / 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  const { falls, cloud, wet, fog } = state;
  const r = random(state.seed);
  const night = smoothstep(0, NIGHT_FULL_AT_DEG, -state.altitudeDeg);
  ctx.save();
  ctx.globalAlpha = marks;
  ctx.lineCap = 'round';
  if (night > 0.3) {
    for (let i = 0; i < 80; i += 1) {
      const x = r() * W;
      const y = r() * 820;
      const radius = 1.4 + r() * 2.4;
      ctx.fillStyle = rgba(WHITE, (0.25 + r() * 0.65) * (1 - cloud));
      dot(ctx, x, y, radius);
    }
  }
  // Kept soft: the clouds sit behind the card's text.
  if (cloud >= 0.3) {
    for (let i = 0, n = Math.round(3 + cloud * 3); i < n; i += 1) {
      const cx = r() * 1180 - 50;
      const base = 260 + r() * 520;
      const w = 380 + r() * 320;
      drawCumulus(ctx, env, r, cx, base, w, wet, (wet ? 0.5 : 0.32) + r() * 0.18);
    }
  }
  if (has(falls, 'snow')) {
    for (let i = 0; i < 170; i += 1) {
      const x = r() * W;
      const y = r() * H;
      const radius = 1.6 + r() * r() * 6;
      ctx.fillStyle = 'rgb(75 93 120 / 0.18)';
      dot(ctx, x + 1.5, y + 1.5, radius);
      ctx.fillStyle = rgba(WHITE, 0.55 + r() * 0.4);
      dot(ctx, x, y, radius);
    }
  }
  if (has(falls, 'mix')) {
    ctx.lineWidth = 3;
    for (let i = 0; i < 60; i += 1) {
      const x = r() * W;
      const y = r() * H;
      if (i % 2) {
        ctx.fillStyle = 'rgb(242 246 255 / 0.7)';
        dot(ctx, x, y, 2.6);
      } else {
        ctx.strokeStyle = 'rgb(242 246 255 / 0.6)';
        line(ctx, x, y, x - 4, y + 14);
      }
    }
  }
  // Rain, storms and freezing rain all streak; freezing rain is paler and leaves a bead where it lands.
  if (has(falls, 'rain') || has(falls, 'storm') || has(falls, 'ice')) {
    const ice = has(falls, 'ice') && !has(falls, 'rain');
    ctx.lineWidth = 3;
    for (let i = 0; i < 110; i += 1) {
      const x = r() * 1180;
      const y = r() * H;
      const l = 30 + r() * 50;
      ctx.strokeStyle = ice ? `rgb(212 244 255 / ${0.1 + r() * 0.22})` : `rgb(159 220 255 / ${0.1 + r() * 0.22})`;
      line(ctx, x, y, x - l * 0.3, y + l);
      if (ice && i % 4 === 0) {
        ctx.fillStyle = 'rgb(232 251 255 / 0.6)';
        dot(ctx, x - l * 0.3, y + l, 3);
      }
    }
  }
  // A lightning bolt on a storm day, off to the right of the text block, with its glow.
  if (has(falls, 'storm')) {
    const bolt = new env.Path2D(BOLT);
    ctx.save();
    ctx.translate(-6, -4);
    ctx.scale(1.02, 1.02);
    ctx.fillStyle = 'rgb(255 243 176 / 0.22)';
    ctx.fill(bolt);
    ctx.restore();
    ctx.fillStyle = 'rgb(255 246 200 / 0.55)';
    ctx.fill(bolt);
  }
  // Fog: wide soft banks drifting across the card.
  if (fog) {
    for (let i = 0; i < 7; i += 1) {
      const x = r() * W;
      const y = 260 + r() * 900;
      const rx = 520 + r() * 300;
      const ry = 50 + r() * 40;
      drawFogBank(ctx, x, y, rx, ry, 0.45 + r() * 0.3);
    }
  }
  if (state.windy) {
    ctx.lineWidth = 4;
    for (let i = 0; i < 10; i += 1) {
      const x = r() * 900 - 80;
      const y = 120 + r() * 700;
      const l = 220 + r() * 260;
      const lift = 14 + r() * 20;
      ctx.strokeStyle = rgba(WHITE, 0.14 + r() * 0.2);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + l / 2, y - lift, x + l, y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* ---------- the ribbon's colours: the day's sky hour by hour ---------- */

const RIBBON_NIGHT: Rgb = [18, 28, 54];
const RIBBON_DAWN: Rgb = [236, 170, 128];
const RIBBON_CLEAR: Rgb = [104, 164, 222];
const RIBBON_GREY: Rgb = [128, 140, 154];
const RIBBON_FOG: Rgb = [184, 190, 198];
/** The ribbon's colour under each kind of precipitation. */
const PRECIP_SKY: Record<Fall, Rgb> = { rain: [46, 66, 82], snow: [124, 140, 168], mix: [96, 96, 130], ice: [70, 84, 106], storm: [30, 36, 58] };
/** Sunrise and sunset for a day the forecast gives none (polar day or night): mid-November's. */
export const FALLBACK_SUN: CoverSun = { rise: 6.72, set: 16.55, riseLabel: '6:43 AM', setLabel: '4:33 PM' };

/** A field of the hours at `h`, between whole hours; a missing value takes its neighbour's. */
function hourValue(hours: CoverHour[], key: 'temp' | 'chance' | 'gust', h: number): number {
  const index = clamp(h - hours[0].hour, 0, hours.length - 1);
  const a = Math.floor(index);
  const b = Math.min(hours.length - 1, a + 1);
  const va = hours[a][key] ?? hours[b][key] ?? 0;
  const vb = hours[b][key] ?? va;
  return va + (vb - va) * (index - a);
}

const hourAt = (hours: CoverHour[], h: number) => hours[clamp(Math.floor(h) - hours[0].hour, 0, hours.length - 1)];

/** What falls at `h`: the hour's type, from the forecast or the air temperature. */
const fallAt = (hours: CoverHour[], h: number): Fall => hourAt(hours, h).fall;
const fogAt = (hours: CoverHour[], h: number) => hourAt(hours, h).fog;

/** The ribbon's colour at a local hour: night, dawn and the clear day, greyed by cloud, rain and fog. */
export function ribbonColor(hours: CoverHour[], sun: CoverSun, cloud: number, h: number): Rgb {
  const dawn = mix(RIBBON_DAWN, RIBBON_CLEAR, cloud * 0.7);
  const p = (h - sun.rise) / (sun.set - sun.rise);
  let c: Rgb;
  if (h < sun.rise - 0.6 || h > sun.set + 0.7) c = RIBBON_NIGHT;
  else if (p < 0) c = mix(RIBBON_NIGHT, dawn, (h - sun.rise + 0.6) / 0.6);
  else if (p > 1) c = mix(dawn, RIBBON_NIGHT, (h - sun.set) / 0.7);
  else c = mix(dawn, RIBBON_CLEAR, Math.min(1, Math.sin(Math.PI * p) * 2.2));
  c = mix(c, RIBBON_GREY, cloud * 0.75);
  const chance = hourValue(hours, 'chance', h);
  if (chance >= 30) c = mix(c, PRECIP_SKY[fallAt(hours, h)], clamp((chance - 30) / 60, 0, 1));
  if (fogAt(hours, h)) return mix(c, RIBBON_FOG, 0.8);
  return saturate(c, 1.35);
}

const TEMP_STOPS: [number, Rgb][] = [[10, [36, 52, 128]], [30, [48, 104, 176]], [42, [44, 140, 160]], [55, [74, 150, 110]], [68, [222, 168, 64]], [82, [226, 112, 52]], [95, [190, 46, 46]]];

/** A temperature's colour (°F): blue through teal and green to orange and red. */
export function tempRgb(t: number): Rgb {
  for (let i = 1; i < TEMP_STOPS.length; i += 1) {
    if (t <= TEMP_STOPS[i][0]) {
      const [t0, c0] = TEMP_STOPS[i - 1];
      const [t1, c1] = TEMP_STOPS[i];
      return mix(c0, c1, clamp((t - t0) / (t1 - t0), 0, 1));
    }
  }
  return TEMP_STOPS[TEMP_STOPS.length - 1][1];
}

/** The dial's colour for each kind of precipitation: rain blue, snow white, sleet pink, freezing rain violet, storms gold. */
export const PRECIP_COLORS: Record<Fall, Rgb> = { rain: [92, 200, 255], snow: [255, 255, 255], mix: [255, 154, 213], ice: [196, 139, 255], storm: [255, 207, 61] };
