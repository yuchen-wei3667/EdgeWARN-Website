import type { WeatherCategory } from '@/components/Forecast/types';
import { clamp, oppositeAltitude, pathFraction, type SolarPosition } from '@edgewarn/web-utils/geo';

/** Where the horizon sits, how much sky the sun's altitude spans, and the altitude that reaches the top of that span. */
export const HORIZON_LINE = 0.78;
const SKY_SPAN = 0.58;
const ALTITUDE_AT_TOP_DEG = 70;
/** The sun counts as set once it is this far below the horizon; the moon takes over. */
const SUN_VISIBLE_DOWN_TO_DEG = -4;

export type Precipitation = 'none' | 'rain' | 'snow' | 'storm';

export interface SkyBody {
  kind: 'sun' | 'moon';
  altitudeDeg: number;
  /** How far along its path across the sky: 0 rising, 1 setting. */
  path: number;
}

export interface HorizonScene {
  category: WeatherCategory;
  isNightCategory: boolean;
  /** Sky covered by cloud, 0 to 1. */
  cloudCover: number;
  precipitation: Precipitation;
  /** Rain or snow strength, 0 to 1. */
  intensity: number;
  fog: boolean;
  windMph: number;
  /** Meteorological: the direction the wind blows from. */
  windFromDeg: number;
  sunAltitudeDeg: number;
  body: SkyBody;
  /** Seeds every random choice so a given sky draws the same way each time. */
  seed: string;
}

const NIGHT_CATEGORIES: ReadonlySet<WeatherCategory> = new Set(['clear-night', 'partly-cloudy-night', 'cloud-night']);
const RAIN_INTENSITY: Partial<Record<WeatherCategory, number>> = {
  drizzle: 0.2, 'light-rain': 0.4, rain: 0.6, 'heavy-rain': 0.9, 'freezing-rain': 0.45, sleet: 0.5,
};
const DEFAULT_COVER: Record<WeatherCategory, number> = {
  'clear-day': 0.04, 'clear-night': 0.04, 'partly-cloudy-day': 0.45, 'partly-cloudy-night': 0.45,
  cloud: 0.95, 'cloud-night': 0.95, fog: 0.7, drizzle: 0.9, 'light-rain': 0.93, rain: 0.95, 'heavy-rain': 1,
  sleet: 0.95, 'freezing-rain': 0.95, snow: 0.9, thunder: 1,
};
/** The RTMA cloud reading refines these three; a rainy or snowy sky stays covered whatever the analysis says. */
const COVER_FROM_ANALYSIS: ReadonlySet<WeatherCategory> = new Set([
  'clear-day', 'clear-night', 'partly-cloudy-day', 'partly-cloudy-night', 'cloud', 'cloud-night',
]);
const CALM_WIND_MPH = 6;
const DEFAULT_WIND_FROM_DEG = 270;

export function buildScene(input: {
  category: WeatherCategory;
  cloudCoverPercent?: number | null;
  windMph?: number | null;
  windFromDeg?: number | null;
  sun: SolarPosition;
  seed: string;
}): HorizonScene {
  const { category, sun } = input;
  const analysis = input.cloudCoverPercent;
  const cloudCover = COVER_FROM_ANALYSIS.has(category) && analysis != null && Number.isFinite(analysis)
    ? clamp(analysis / 100, 0, 1)
    : DEFAULT_COVER[category];
  const rain = RAIN_INTENSITY[category];
  const precipitation: Precipitation = category === 'thunder' ? 'storm' : category === 'snow' ? 'snow' : rain !== undefined ? 'rain' : 'none';
  const body: SkyBody = sun.altitudeDeg > SUN_VISIBLE_DOWN_TO_DEG
    ? { kind: 'sun', altitudeDeg: sun.altitudeDeg, path: pathFraction(sun, true) }
    : { kind: 'moon', altitudeDeg: oppositeAltitude(sun), path: pathFraction(sun, false) };
  return {
    category,
    isNightCategory: NIGHT_CATEGORIES.has(category),
    cloudCover,
    precipitation,
    intensity: category === 'thunder' ? 1 : category === 'snow' ? 0.6 : rain ?? 0,
    fog: category === 'fog',
    windMph: input.windMph ?? CALM_WIND_MPH,
    windFromDeg: input.windFromDeg ?? DEFAULT_WIND_FROM_DEG,
    sunAltitudeDeg: sun.altitudeDeg,
    body,
    seed: input.seed,
  };
}

/** Overcast, rain and snow are a gloomy sky wash, not drawn clouds. Thunderstorms and fog have their own treatment. */
export function isGloomy(scene: HorizonScene): boolean {
  if (scene.fog || scene.precipitation === 'storm') return false;
  return scene.precipitation !== 'none' || scene.category === 'cloud' || scene.category === 'cloud-night';
}

/**
 * Where the sun or moon sits in a canvas of this size: along its path from rising on the left to setting on
 * the right, and as high as its altitude. A winter sun, low at noon, stays low; a summer sun reaches the top.
 */
export function bodyPoint(body: SkyBody, width: number, height: number, band = false): { x: number; y: number } {
  // Phones: the content column fills the width, so the only clear sky is the top edge. The disc sits in the
  // corner it would rise or set on, a quarter of it on screen.
  if (band) return { x: body.path < 0.5 ? 0 : width, y: 0 };
  const across = clamp(body.path, -0.05, 1.05);
  const climb = clamp(body.altitudeDeg / ALTITUDE_AT_TOP_DEG, -0.1, 1);
  return { x: across * width, y: height * HORIZON_LINE - climb * height * SKY_SPAN };
}
