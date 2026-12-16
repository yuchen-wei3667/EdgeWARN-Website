import { STAR_SIZE_SCALE, seededRandom } from '@/components/Forecast/weatherTints';
import { mix, rgbString, saturate, smoothstep, type Rgb } from './color';
import { bodyPoint, HORIZON_LINE, isGloomy, type HorizonScene } from './scene';
import type { CardTheme } from './theme';
import { clamp } from '@edgewarn/web-utils/geo';

/** The dashboard page's own navy, which the card tints are laid over. */
export const PAGE_BASE: Rgb = [7, 13, 26];
export const SUNRISE_GLOW: Rgb = [226, 150, 108];
export const TWILIGHT_PURPLE: Rgb = [96, 64, 110];
const MOON_LIGHT: Rgb = [225, 237, 255];
const SUN_DISC = 'rgba(255,240,214,0.92)';
/** The card tint is laid over the page navy at this multiple of its own opacity, so the sky keeps more of the card's colour. */
const BASE_STRENGTH = 1.6;
export const DAY_ZENITH: Rgb = [30, 112, 214];
export const DAY_HORIZON: Rgb = [140, 206, 250];
export const NIGHT_ZENITH: Rgb = [4, 8, 30];
export const NIGHT_HORIZON: Rgb = [20, 34, 88];
/** The sun has opened the sky fully by this altitude; the night has deepened fully by this far below the horizon. */
export const DAYLIGHT_FULL_AT_DEG = 30;
export const NIGHT_FULL_AT_DEG = 14;
const DAYLIGHT_STRENGTH = 0.7;
export const DAYLIGHT_CLOUD_LOSS = 0.75;
export const NIGHT_STRENGTH = 0.92;
export const WARM_STRENGTH = 0.85;
/** Extra saturation on top of the card colours; under cloud it eases off so storms still look moody. */
const VIVIDNESS = 0.6;
/** Only the fair-weather days get the extra saturation; night and wet skies keep the card colours as they are. */
const VIVID_CATEGORIES: ReadonlySet<string> = new Set(['clear-day', 'partly-cloudy-day']);
/** The sky warms while the sun is within this many degrees of the horizon. */
export const WARM_BAND_DEG = 18;
/** The night cards' own star recipe, scaled up because the sky is far larger than a card. */
const STAR_FIELDS: Partial<Record<string, { count: number; opacity: number }>> = {
  'clear-night': { count: 260, opacity: 0.78 },
  'partly-cloudy-night': { count: 160, opacity: 0.3 },
};
export const GLOOM_DAY_TOP: Rgb = [64, 74, 90];
export const GLOOM_DAY_LOW: Rgb = [128, 140, 154];
export const GLOOM_NIGHT_TOP: Rgb = [10, 14, 26];
export const GLOOM_NIGHT_LOW: Rgb = [26, 34, 52];
const SUN_DISC_RGB: Rgb = [255, 240, 214];
const SMEAR_RADIUS = 0.34;
const SMEAR_OPACITY = 0.26;
export const GLOOM_OPACITY = 0.82;
export const GLOOM_LOW_SHARE = 0.8;
const STAR_CARD_OPACITY = 0.78;
const STARS_FULL_AT_DEG = -10;
const STARS_START_AT_DEG = -1;
const STAR_SKY_FRACTION = 0.82;
const FALLBACK_ACCENT: [number, number, number, number] = [60, 90, 150, 0.3];

interface SkyColors {
  top: Rgb;
  horizon: Rgb;
  /** 0 to 1: how much sunrise or sunset colour is in the sky. */
  warmth: number;
}

export function skyColors(scene: HorizonScene, theme: CardTheme): SkyColors {
  const top = mix(PAGE_BASE, theme.base, clamp(theme.base[3] * BASE_STRENGTH, 0, 1));
  const accent = theme.glow[3] > 0 ? theme.glow : theme.cloud[3] > 0 ? theme.cloud : FALLBACK_ACCENT;
  const lifted = mix(top, accent, clamp(accent[3] * 1.5 + 0.2, 0, 1));
  // Daylight opens the sky toward a clear blue, less so under cloud; night deepens toward indigo.
  const daylight = smoothstep(0, DAYLIGHT_FULL_AT_DEG, scene.sunAltitudeDeg) * (1 - scene.cloudCover * DAYLIGHT_CLOUD_LOSS);
  const warmth = clamp(1 - Math.abs(scene.sunAltitudeDeg) / WARM_BAND_DEG, 0, 1) * (1 - scene.cloudCover * 0.7);
  const nightness = smoothstep(0, -NIGHT_FULL_AT_DEG, scene.sunAltitudeDeg);
  let skyTop = mix(mix(top, DAY_ZENITH, daylight * DAYLIGHT_STRENGTH), NIGHT_ZENITH, nightness * NIGHT_STRENGTH);
  let horizon = mix(mix(lifted, DAY_HORIZON, daylight * DAYLIGHT_STRENGTH), NIGHT_HORIZON, nightness * NIGHT_STRENGTH);
  skyTop = mix(skyTop, TWILIGHT_PURPLE, warmth * 0.35);
  horizon = mix(horizon, SUNRISE_GLOW, warmth * WARM_STRENGTH);
  const vividness = VIVID_CATEGORIES.has(scene.category) ? 1 + VIVIDNESS * (1 - scene.cloudCover * 0.5) : 1;
  return { top: saturate(skyTop, vividness), horizon: saturate(horizon, vividness), warmth };
}

function glow(ctx: CanvasRenderingContext2D, width: number, height: number, x: number, y: number, radius: number, color: readonly number[], alpha: number) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgbString(color, alpha));
  gradient.addColorStop(1, rgbString(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

/** The partly cloudy night card hides stars along a diagonal band; this is that mask. */
function starMask(category: string, x: number, y: number, width: number, height: number): number {
  if (category !== 'partly-cloudy-night') return 1;
  const angle = (125 * Math.PI) / 180;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const length = Math.abs(width * dx) + Math.abs(height * dy);
  const t = ((x - width / 2) * dx + (y - height / 2) * dy) / length + 0.5;
  return t < 0.1 ? 1 : t < 0.42 ? 1 - (t - 0.1) / 0.32 : t < 0.72 ? (t - 0.42) / 0.3 : 1;
}

function drawStars(ctx: CanvasRenderingContext2D, width: number, height: number, scene: HorizonScene) {
  const field = STAR_FIELDS[scene.category];
  if (!field) return;
  const ramp = clamp((scene.sunAltitudeDeg - STARS_START_AT_DEG) / (STARS_FULL_AT_DEG - STARS_START_AT_DEG), 0, 1);
  if (ramp <= 0) return;
  const random = seededRandom(`${scene.seed}-stars`);
  const skyHeight = height * STAR_SKY_FRACTION;
  for (let index = 0; index < field.count; index += 1) {
    const x = ((3 + random() * 94) / 100) * width;
    const y = ((5 + random() * 90) / 100) * skyHeight;
    const bright = index % 6 === 0;
    const medium = !bright && index % 3 === 0;
    const radius = ((bright ? 0.95 : medium ? 0.65 : 0.3) + random() * 0.35) * STAR_SIZE_SCALE * 0.8;
    const base = (bright ? 0.82 : medium ? 0.55 : 0.28) + random() * 0.16;
    const nearHorizon = 1 - smoothstep(0.35, 0.8, y / skyHeight) * 0.8;
    const opacity = base * (field.opacity / STAR_CARD_OPACITY) * ramp * starMask(scene.category, x, y, width, height) * nearHorizon;
    const color: Rgb = index % 4 === 0 ? [255, 242, 220] : [225, 237, 255];
    if (bright) {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, radius * 3.5);
      halo.addColorStop(0, rgbString(color, 0.16 * ramp));
      halo.addColorStop(1, rgbString(color, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(x - radius * 4, y - radius * 4, radius * 8, radius * 8);
    }
    ctx.fillStyle = rgbString(color, opacity);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Overcast, rain and snow: the whole sky goes flat grey and heavy, darker overhead and paler toward the horizon. */
function drawGloom(ctx: CanvasRenderingContext2D, width: number, height: number, scene: HorizonScene) {
  if (!isGloomy(scene)) return;
  const night = scene.body.kind === 'moon';
  const [overhead, low] = night ? [GLOOM_NIGHT_TOP, GLOOM_NIGHT_LOW] : [GLOOM_DAY_TOP, GLOOM_DAY_LOW];
  const wash = ctx.createLinearGradient(0, 0, 0, height * (HORIZON_LINE + 0.08));
  wash.addColorStop(0, rgbString(overhead, GLOOM_OPACITY));
  wash.addColorStop(1, rgbString(low, GLOOM_OPACITY * GLOOM_LOW_SHARE));
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, height);
}

/** Gradient sky, the card glow, stars and the sun or moon. Clouds, rain and land are separate layers. */
export function drawSkyLayer(ctx: CanvasRenderingContext2D, width: number, height: number, scene: HorizonScene, theme: CardTheme, band = false) {
  const colors = skyColors(scene, theme);
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, rgbString(colors.top));
  gradient.addColorStop(HORIZON_LINE + 0.08, rgbString(colors.horizon));
  gradient.addColorStop(1, rgbString(mix(colors.horizon, PAGE_BASE, 0.6)));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const point = bodyPoint(scene.body, width, height, band);
  const wet = scene.precipitation === 'rain';
  const storm = scene.precipitation === 'storm';
  // The cards put rain glow low in the card and storm glow high, so the sky does too.
  const glowAt = wet ? { x: width * 0.5, y: height * 0.82 } : storm ? { x: width * 0.62, y: height * 0.28 } : point;
  if (theme.glow[3] > 0) glow(ctx, width, height, glowAt.x, glowAt.y, height * 0.9, theme.glow, clamp(theme.glow[3] * 1.7, 0, 1));
  if (scene.category === 'clear-day' && scene.body.kind === 'sun') {
    glow(ctx, width, height, point.x, point.y, height, [255, 222, 145], 0.38);
    glow(ctx, width, height, point.x * 0.8 + width * 0.1, point.y + height * 0.06, height * 1.2, [241, 190, 111], 0.26);
  }

  drawStars(ctx, width, height, scene);
  drawGloom(ctx, width, height, scene);

  const hidden = scene.fog || (scene.precipitation !== 'none' && scene.category !== 'drizzle');
  if (scene.body.altitudeDeg > -2 && !hidden && isGloomy(scene)) {
    // Cloudy and drizzle: the sun or moon is only a pale smear of light behind the overcast, with no edge.
    const light = scene.body.kind === 'sun' ? SUN_DISC_RGB : MOON_LIGHT;
    glow(ctx, width, height, point.x, point.y, height * SMEAR_RADIUS, light, SMEAR_OPACITY);
  } else if (scene.body.altitudeDeg > -2 && !hidden) {
    const clearness = 1 - clamp(scene.cloudCover * 0.75, 0, 1);
    if (scene.body.kind === 'moon') {
      glow(ctx, width, height, point.x, point.y, height * 0.6, MOON_LIGHT, 0.1 * clearness);
      glow(ctx, width, height, point.x, point.y, height * 0.2, MOON_LIGHT, 0.2 * clearness);
    }
    ctx.fillStyle = scene.body.kind === 'sun' ? SUN_DISC : rgbString(MOON_LIGHT, 0.88);
    ctx.globalAlpha = 0.25 + 0.75 * clearness;
    ctx.beginPath();
    ctx.arc(point.x, point.y, height * (scene.body.kind === 'sun' ? 0.034 : 0.028), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}
