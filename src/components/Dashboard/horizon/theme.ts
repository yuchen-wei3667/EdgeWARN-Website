import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';
import { weatherBackgrounds } from '@/components/Forecast/weatherTints';
import type { WeatherCategory } from '@/components/Forecast/types';
import { parseCardTint, type Rgba } from './color';

/** One card theme as numbers: the base tint, the glow and the cloud colour. */
export interface CardTheme {
  base: Rgba;
  glow: Rgba;
  cloud: Rgba;
}

const parsed = new ExpiringMap<WeatherCategory, CardTheme>();

export function cardTheme(category: WeatherCategory): CardTheme {
  let theme = parsed.get(category);
  if (!theme) {
    const tints = weatherBackgrounds[category];
    theme = {
      base: parseCardTint(tints['--weather-base']),
      glow: parseCardTint(tints['--weather-glow']),
      cloud: parseCardTint(tints['--weather-cloud']),
    };
    parsed.set(category, theme);
  }
  return theme;
}
