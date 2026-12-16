import { seededRandom } from '@/components/Forecast/weatherTints';
import { mix, rgbString, type Rgb } from './color';
import type { HorizonScene } from './scene';
import { PAGE_BASE, skyColors } from './sky';
import type { CardTheme } from './theme';
import { clamp } from '@edgewarn/web-utils/geo';

const SNOW_TONE: Rgb = [214, 224, 238];
const FOG_TONE = 'rgba(190,198,210,';
const DROP_LIGHT = 'rgba(186,230,253,';
const DROP_DEEP = 'rgba(125,211,252,';
/** Rain falls at about this speed, so a crosswind leans the drops by atan(wind / this). */
const TERMINAL_VELOCITY_MPH = 22;
const MAX_TILT_RAD = (38 * Math.PI) / 180;
const RIDGES = [
  { base: 0.7, amplitude: 0.09, depth: 0.32, seed: 3.1, rough: 2.2 },
  { base: 0.78, amplitude: 0.07, depth: 0.6, seed: 7.7, rough: 3.8 },
  { base: 0.86, amplitude: 0.05, depth: 0.86, seed: 11.3, rough: 5.4 },
];

function ridgeHeight(x: number, ridge: typeof RIDGES[number], index: number): number {
  return Math.sin(x * ridge.rough + ridge.seed) * 0.5
    + Math.sin(x * (5.1 + index * 2.3) + ridge.seed * 2) * 0.3
    + Math.sin(x * (11 + index * 3) + ridge.seed * 3) * 0.12;
}

/** Rain curtains and the cards' egg-shaped droplets, leaning with the wind. Drops are parked mid-fall. */
function drawRain(ctx: CanvasRenderingContext2D, width: number, height: number, scene: HorizonScene, random: () => number) {
  const from = (scene.windFromDeg * Math.PI) / 180;
  const sideways = -Math.sin(from) * scene.windMph;
  const down = Math.cos(from) * scene.windMph + TERMINAL_VELOCITY_MPH;
  const tilt = clamp(-Math.atan2(sideways, down), -MAX_TILT_RAD, MAX_TILT_RAD);
  const count = Math.round(40 + 160 * scene.intensity);
  for (let drop = 0; drop < count; drop += 1) {
    const x = random() * width;
    const y = height * (0.1 + random() * 0.7);
    const size = (1.4 + random() * 1.4) * (0.7 + scene.intensity * 0.5);
    const opacity = 0.3 + random() * 0.3;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    const body = ctx.createLinearGradient(0, -size * 1.5, 0, size * 1.5);
    body.addColorStop(0, `${DROP_LIGHT}0)`);
    body.addColorStop(0.5, `${DROP_LIGHT}${opacity})`);
    body.addColorStop(1, `${DROP_DEEP}${opacity})`);
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.5, size * 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(255,255,255,${opacity * 0.8})`;
    ctx.beginPath();
    ctx.arc(-size * 0.15, -size * 0.6, size * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** Rain, three ridgelines fading into the sky, snow on the tops, and valley fog. */
export function drawGroundLayer(ctx: CanvasRenderingContext2D, width: number, height: number, scene: HorizonScene, theme: CardTheme) {
  const random = seededRandom(`${scene.seed}-ground`);
  const sky = skyColors(scene, theme);
  if (scene.precipitation === 'rain' || scene.precipitation === 'storm') drawRain(ctx, width, height, scene, random);
  RIDGES.forEach((ridge, index) => {
    const body = mix(sky.horizon, PAGE_BASE, ridge.depth);
    const top = scene.precipitation === 'snow' ? mix(body, SNOW_TONE, 0.45) : mix(body, sky.horizon, 0.12);
    const base = height * ridge.base;
    const amplitude = height * ridge.amplitude;
    const fill = ctx.createLinearGradient(0, base - amplitude, 0, height);
    fill.addColorStop(0, rgbString(top));
    fill.addColorStop(0.5, rgbString(body));
    fill.addColorStop(1, rgbString(mix(body, PAGE_BASE, 0.5)));
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 6) ctx.lineTo(x, base + ridgeHeight(x / width, ridge, index) * amplitude);
    ctx.lineTo(width, height);
    ctx.fill();
    if (scene.fog) {
      const mist = ctx.createLinearGradient(0, base - amplitude, 0, base + amplitude * 2);
      mist.addColorStop(0, `${FOG_TONE}0)`);
      mist.addColorStop(1, `${FOG_TONE}0.34)`);
      ctx.fillStyle = mist;
      // To the bottom edge: past the gradient's end the mist holds its last tone, so it never stops in a hard line.
      ctx.fillRect(0, base - amplitude, width, height - (base - amplitude));
    }
  });
}
