import { Cloud, CloudDrizzle, CloudFog, CloudHail, CloudLightning, CloudMoon, CloudRain, CloudRainWind, CloudSnow, CloudSun, Moon, Sun, type LucideIcon } from 'lucide-react';
import type { WeatherCategory } from '@/components/Forecast/types';
import styles from './home.module.css';

type GlyphKind = 'sun' | 'moon' | 'partly-day' | 'partly-night' | 'cloud' | 'rain' | 'snow' | 'storm';

const GLYPHS: Record<WeatherCategory, [LucideIcon, GlyphKind]> = {
  'clear-day': [Sun, 'sun'],
  'clear-night': [Moon, 'moon'],
  'partly-cloudy-day': [CloudSun, 'partly-day'],
  'partly-cloudy-night': [CloudMoon, 'partly-night'],
  cloud: [Cloud, 'cloud'],
  'cloud-night': [Cloud, 'cloud'],
  fog: [CloudFog, 'cloud'],
  drizzle: [CloudDrizzle, 'rain'],
  'light-rain': [CloudRain, 'rain'],
  rain: [CloudRain, 'rain'],
  'heavy-rain': [CloudRainWind, 'rain'],
  'freezing-rain': [CloudHail, 'snow'],
  sleet: [CloudHail, 'snow'],
  snow: [CloudSnow, 'snow'],
  thunder: [CloudLightning, 'storm'],
};

/** A Lucide weather icon, two-toned by the home stylesheet. Decorative: the hour's text carries the meaning. */
export function WeatherGlyph({ category }: { category: WeatherCategory }) {
  const [Icon, kind] = GLYPHS[category] ?? GLYPHS.cloud;
  return <Icon className={styles.glyph} data-kind={kind} aria-hidden="true" />;
}
