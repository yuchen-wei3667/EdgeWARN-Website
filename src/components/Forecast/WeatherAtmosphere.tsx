import type { CSSProperties } from 'react';
import type { WeatherCategory } from './types';
import styles from './weather-atmosphere.module.css';
import { STAR_SIZE_SCALE, seededRandom, weatherBackgrounds } from './weatherTints';

type AccentStyle = CSSProperties & Record<`--${string}`, string>;

type AtmosphereLayout = 'row' | 'compact' | 'current' | 'card';

const ROW_ACCENT_COUNT = 12;
const STAR_DENSITY_SCALE = 1.5;

function starField(seed: string, count: number): CSSProperties {
  const random = seededRandom(`${seed}-stars`);
  const stars = Array.from({ length: Math.round(count * STAR_DENSITY_SCALE) }, (_, index) => {
    const x = (3 + random() * 94).toFixed(2);
    const y = (5 + random() * 90).toFixed(2);
    // Mostly fine pinpoints, with medium stars and occasional luminous anchors.
    const bright = index % 6 === 0;
    const medium = !bright && index % 3 === 0;
    const radius = ((bright ? 0.95 : medium ? 0.65 : 0.3) + random() * 0.35) * STAR_SIZE_SCALE;
    const opacity = (bright ? 0.82 : medium ? 0.55 : 0.28) + random() * 0.16;
    const color = index % 4 === 0 ? '255 242 220' : '225 237 255';
    const point = `radial-gradient(circle at ${x}% ${y}%, rgb(${color} / ${opacity.toFixed(2)}) ${radius.toFixed(2)}px, transparent ${(radius + 0.65 * STAR_SIZE_SCALE).toFixed(2)}px)`;
    return bright
      ? `${point}, radial-gradient(circle at ${x}% ${y}%, rgb(${color} / 0.16) 0px, transparent ${(radius * 3.5).toFixed(2)}px)`
      : point;
  });
  return { backgroundImage: stars.join(', ') };
}

function starCountFor(category: WeatherCategory, layout: AtmosphereLayout): number {
  const base = layout === 'current' ? 64 : layout === 'compact' || layout === 'card' ? 20 : 36;
  // Clouds cover part of the sky, so fewer visible stars feel right.
  return category === 'partly-cloudy-night' ? Math.round(base * 0.65) : base;
}

function accentStyle(seed: string): AccentStyle {
  const random = seededRandom(seed);

  const between = (minimum: number, maximum: number, unit: '%' | 'px' | 's') => {
    const value = minimum + random() * (maximum - minimum);
    return `${value.toFixed(1)}${unit}`;
  };

  const brownianBridge = (name: 'glow' | 'cloud') => {
    const values: Record<string, string> = {};
    let x = 0;
    let y = 0;
    let opacity = 0.86;
    let scale = 0.96;

    for (let step = 0; step < 5; step += 1) {
      if (step > 0) {
        x = Math.max(-96, Math.min(96, x + (random() - 0.5) * 66));
        y = Math.max(-64, Math.min(64, y + (random() - 0.5) * 48));
        opacity = Math.max(0.62, Math.min(1, opacity + (random() - 0.5) * 0.24));
        scale = Math.max(0.78, Math.min(1.25, scale + (random() - 0.5) * 0.24));
      }
      values[`--${name}-motion-x-${step}`] = `${x.toFixed(1)}%`;
      values[`--${name}-motion-y-${step}`] = `${y.toFixed(1)}%`;
      values[`--${name}-intensity-${step}`] = opacity.toFixed(2);
      values[`--${name}-scale-${step}`] = scale.toFixed(2);
    }

    return values;
  };

  const rowMotion: Record<string, string> = {};
  let rowX = 0;
  let rowY = 0;
  let rowOpacity = 0.86;
  let rowScale = 2;
  for (let step = 0; step < 5; step += 1) {
    if (step > 0) {
      rowX = Math.max(-45, Math.min(45, rowX + (random() - 0.5) * 36));
      rowY = Math.max(-45, Math.min(45, rowY + (random() - 0.5) * 36));
      rowOpacity = Math.max(0.62, Math.min(1, rowOpacity + (random() - 0.5) * 0.24));
      rowScale = Math.max(1.45, Math.min(3, rowScale + (random() - 0.5) * 0.18));
    }
    rowMotion[`--row-motion-x-${step}`] = `${rowX.toFixed(1)}%`;
    rowMotion[`--row-motion-y-${step}`] = `${rowY.toFixed(1)}%`;
    rowMotion[`--row-intensity-${step}`] = rowOpacity.toFixed(2);
    rowMotion[`--row-scale-${step}`] = rowScale.toFixed(2);
  }

  const rowAccents: Record<string, string> = {};
  for (let accent = 1; accent <= ROW_ACCENT_COUNT; accent += 1) {
    rowAccents[`--row-accent-x-${accent}`] = between(-5, 88, '%');
    rowAccents[`--row-accent-y-${accent}`] = between(-12, 76, '%');
    // A 100% base circle plus the row scale keeps dots between 1.45× and 3× height.
    rowAccents[`--row-accent-size-${accent}`] = '100%';
  }

  return {
    '--glow-x': between(18, 82, '%'),
    '--glow-y': between(18, 82, '%'),
    '--cloud-x-1': between(16, 55, '%'),
    '--cloud-y-1': between(12, 52, '%'),
    '--cloud-x-2': between(54, 88, '%'),
    '--cloud-y-2': between(48, 84, '%'),
    '--sun-x-1': between(-14, 8, '%'),
    '--sun-y-1': between(-90, -35, 'px'),
    '--sun-x-2': between(18, 48, '%'),
    '--sun-y-2': between(-10, 24, '%'),
    '--sun-x-3': between(58, 80, '%'),
    '--sun-y-3': between(-70, -15, 'px'),
    '--glow-motion-duration': between(22, 32, 's'),
    '--cloud-motion-duration': between(28, 35, 's'),
    '--sun-motion-duration': between(30, 35, 's'),
    ...rowAccents,
    ...rowMotion,
    ...brownianBridge('glow'),
    ...brownianBridge('cloud'),
  };
}

// Rain-bearing backgrounds get discrete falling droplets. Thunderstorms and
// sleet mix rain into their conditions, so they rain here too; snow keeps its
// static wash.
const RAIN_CATEGORIES: ReadonlySet<WeatherCategory> = new Set([
  'drizzle',
  'light-rain',
  'rain',
  'heavy-rain',
  'freezing-rain',
  'sleet',
  'thunder',
]);

function rainDropCount(category: WeatherCategory, layout: AtmosphereLayout): number {
  // Row cards span the full content width, so they need more drops to read as
  // rain; compact and current cards are narrower. Counts stay modest: every
  // drop is a composited layer, and a full dashboard can hold dozens of
  // rainy cards at once.
  const base = layout === 'current' ? 14 : layout === 'compact' || layout === 'card' ? 6 : 14;
  switch (category) {
    case 'heavy-rain': return base + 4;
    case 'thunder': return base + 2;
    case 'drizzle': return Math.max(base - 8, 4);
    case 'light-rain':
    case 'sleet': return Math.max(base - 4, 4);
    default: return base;
  }
}

/** Per-category intensity: droplet size, brightness, and fall-speed ranges.
 *  Ordered so thunder hits hardest and drizzle barely speckles. */
const RAIN_INTENSITY: Record<string, {
  size: [number, number];
  opacity: [number, number];
  duration: [number, number];
}> = {
  drizzle: { size: [2.2, 1.0], opacity: [0.35, 0.25], duration: [1.5, 0.7] },
  'light-rain': { size: [2.6, 1.4], opacity: [0.45, 0.3], duration: [1.2, 0.5] },
  rain: { size: [3.0, 2.0], opacity: [0.55, 0.35], duration: [0.95, 0.45] },
  'freezing-rain': { size: [3.0, 2.0], opacity: [0.55, 0.35], duration: [1.0, 0.45] },
  sleet: { size: [2.8, 1.6], opacity: [0.5, 0.3], duration: [1.0, 0.45] },
  'heavy-rain': { size: [3.6, 2.0], opacity: [0.6, 0.4], duration: [0.7, 0.35] },
  thunder: { size: [3.6, 2.2], opacity: [0.65, 0.35], duration: [0.65, 0.3] },
};

const DROP_TRAVEL_PX: Record<AtmosphereLayout, number> = {
  row: 240,
  compact: 220,
  current: 480,
  card: 320,
};

/** Raindrops match the wind's horizontal motion while falling at terminal
 *  velocity (~22 mph equivalent), so the slant follows the wind level:
 *  calm air falls straight, strong wind leans hard. Wind directions name
 *  their source, so the drift points the opposite way. */
const RAIN_TERMINAL_VELOCITY_MPH = 22;
const MAX_WIND_TILT_DEG = 38;

function windRainSlant(speedMph: number | null | undefined, fromDegrees: number | null | undefined, travelPx: number): { driftPx: number; tiltDeg: number } {
  if (speedMph == null || !Number.isFinite(speedMph)) {
    const tiltDeg = 5; // Unknown wind: gentle default slant.
    return { driftPx: -Math.tan((tiltDeg * Math.PI) / 180) * travelPx, tiltDeg };
  }
  if (speedMph < 0.5) return { driftPx: 0, tiltDeg: 0 }; // Calm falls straight.
  const knownDirection = fromDegrees != null && Number.isFinite(fromDegrees);
  const from = ((fromDegrees ?? 90) * Math.PI) / 180;
  // Blowing-to vector in screen coords (x east, y south/down).
  const dx = knownDirection ? -Math.sin(from) * speedMph : speedMph;
  const dy = (knownDirection ? Math.cos(from) * speedMph : 0) + RAIN_TERMINAL_VELOCITY_MPH;
  const rawTilt = (-Math.atan2(dx, dy) * 180) / Math.PI;
  const tiltDeg = Math.max(-MAX_WIND_TILT_DEG, Math.min(MAX_WIND_TILT_DEG, rawTilt));
  // A drop rotated by tilt points its long axis along (-sin tilt, cos tilt),
  // so the drift needs the negated tangent to run along the same line.
  return { driftPx: -Math.tan((tiltDeg * Math.PI) / 180) * travelPx, tiltDeg };
}

type RainDrop = {
  key: number;
  style: CSSProperties;
};

function rainDrops(
  category: WeatherCategory,
  layout: AtmosphereLayout,
  seed: string,
  windSpeedMph?: number | null,
  windDirectionDegrees?: number | null,
): RainDrop[] | null {
  if (!RAIN_CATEGORIES.has(category)) return null;
  const random = seededRandom(`${seed}-rain`);
  const intensity = RAIN_INTENSITY[category] ?? RAIN_INTENSITY.rain;
  const travelPx = DROP_TRAVEL_PX[layout];
  const slant = windRainSlant(windSpeedMph, windDirectionDegrees, travelPx);
  return Array.from({ length: rainDropCount(category, layout) }, (_, index) => {
    const duration = intensity.duration[0] + random() * intensity.duration[1];
    const width = intensity.size[0] + random() * intensity.size[1];
    // Gust factor varies each drop's slant so the field doesn't move rigidly.
    const gust = 0.8 + random() * 0.4;
    return {
      key: index,
      style: {
        '--drop-x': `${(random() * 100).toFixed(2)}%`,
        // Static parking spot used only when motion is reduced.
        '--drop-y': `${(8 + random() * 78).toFixed(1)}%`,
        '--drop-w': `${width.toFixed(1)}px`,
        '--drop-h': `${(width * (2.6 + random() * 0.8)).toFixed(1)}px`,
        '--drop-duration': `${duration.toFixed(2)}s`,
        // Negative stagger distributes drops across the fall cycle on mount.
        '--drop-delay': `-${(random() * duration).toFixed(2)}s`,
        '--drop-drift': `${(slant.driftPx * gust).toFixed(1)}px`,
        '--drop-tilt': `${(slant.tiltDeg * gust).toFixed(1)}deg`,
        '--drop-travel': `${travelPx}px`,
        '--drop-opacity': `${(intensity.opacity[0] + random() * intensity.opacity[1]).toFixed(2)}`,
      } as CSSProperties,
    };
  });
}
export const weatherAtmosphereHost = styles.host;

/** Falling raindrops are opt-in via the `--rain-bg-uses-animation` CLI flag
 *  (mapped to NEXT_PUBLIC_RAIN_BG_ANIMATION by scripts/launch.mjs) and off
 *  by default, in which case no drops render at all. */
const RAIN_BG_ANIMATION =
  process.env.NEXT_PUBLIC_RAIN_BG_ANIMATION === '1' ||
  process.env.NEXT_PUBLIC_RAIN_BG_ANIMATION === 'true';

/** Decorative, clipped independently so card focus rings and tooltips stay visible. */
export function WeatherAtmosphere({ category, layout = 'row', seed, windSpeedMph, windDirectionDegrees, still = false, glass = false }: {
  category: WeatherCategory;
  layout?: AtmosphereLayout;
  seed?: string;
  /** Sustained wind for rain slant; directions name their source (meteorological). */
  windSpeedMph?: number | null;
  windDirectionDegrees?: number | null;
  /** Base tint and glow only: no stars, drops or sun layers. For cards that are off screen or far from focus. */
  still?: boolean;
  /** For a glass card: the base tint turns mostly transparent so the card's blur shows the page behind it. Glow and clouds stay; stars do not, since the sky behind the card already has its own. */
  glass?: boolean;
}) {
  const resolvedSeed = seed ?? `${category}-${layout}`;
  const drops = RAIN_BG_ANIMATION && !still ? rainDrops(category, layout, resolvedSeed, windSpeedMph, windDirectionDegrees) : null;
  return <span
    aria-hidden="true"
    className={styles.atmosphere}
    data-weather={category}
    data-layout={layout}
    data-glass={glass ? 'true' : undefined}
    style={{ ...weatherBackgrounds[category], ...accentStyle(seed ?? `${category}-${layout}`) }}
  >
    {!still && <>
    {layout === 'row' && Array.from({ length: ROW_ACCENT_COUNT }, (_, index) => {
      const accent = index + 1;
      const rowAccentStyle = {
        '--row-accent-left': `var(--row-accent-x-${accent})`,
        '--row-accent-top': `var(--row-accent-y-${accent})`,
        '--row-accent-size': `var(--row-accent-size-${accent})`,
        '--row-accent-delay': `calc(var(--drift-delay) - ${accent * 2.1}s)`,
        '--row-accent-duration': `${(18 + ((index * 0.61803398875) % 1) * 17).toFixed(2)}s`,
      } as CSSProperties;
      return <span className={styles.rowAccent} data-accent={accent} style={rowAccentStyle} key={accent} />;
    })}
    {!glass && (category === 'clear-night' || category === 'partly-cloudy-night') &&
      <span className={styles.stars} style={starField(seed ?? `${category}-${layout}`, starCountFor(category, layout))} />}
    {drops?.map(drop => (
      <span className={styles.rainDrop} style={drop.style} key={drop.key} />
    ))}
    {category === 'clear-day' && layout !== 'row' && <>
      <span className={styles.sunGlow} />
      <span className={styles.sunGlow} />
      <span className={styles.sunGlow} />
    </>}
    </>}
  </span>;
}
