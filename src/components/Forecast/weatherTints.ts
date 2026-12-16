import type { WeatherCategory } from './types';

/** The three tints of a weather card, as CSS colours. */
interface WeatherTints {
  '--weather-base': string;
  '--weather-glow': string;
  '--weather-cloud': string;
}

export const STAR_SIZE_SCALE = 1.75;

/** Stable per-card variation avoids hydration shifts and rerender jitter. */
export function seededRandom(seed: string) {
  let state = 2166136261;
  for (const character of seed) {
    state ^= character.charCodeAt(0);
    state = Math.imul(state, 16777619);
  }

  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967295;
  };
}

/** The card tints. The dashboard page background reads these too, so the sky and the cards share one set. */
export const weatherBackgrounds:Record<WeatherCategory, WeatherTints> = {
  'clear-day': { '--weather-base': 'rgb(54 118 158 / 0.55)', '--weather-glow': 'rgb(234 186 103 / 0.18)', '--weather-cloud': 'transparent' },
  'clear-night': { '--weather-base': 'rgb(16 26 66 / 0.70)', '--weather-glow': 'transparent', '--weather-cloud': 'transparent' },
  'partly-cloudy-day': { '--weather-base': 'rgb(62 111 145 / 0.50)', '--weather-glow': 'rgb(222 181 113 / 0.18)', '--weather-cloud': 'rgb(181 194 205 / 0.30)' },
  'partly-cloudy-night': { '--weather-base': 'rgb(24 39 73 / 0.65)', '--weather-glow': 'rgb(149 133 189 / 0.38)', '--weather-cloud': 'rgb(113 139 169 / 0.30)' },
  cloud: { '--weather-base': 'rgb(81 102 122 / 0.48)', '--weather-glow': 'rgb(172 184 195 / 0.27)', '--weather-cloud': 'rgb(176 190 201 / 0.33)' },
  'cloud-night': { '--weather-base': 'rgb(39 49 72 / 0.65)', '--weather-glow': 'rgb(143 132 174 / 0.31)', '--weather-cloud': 'rgb(111 132 153 / 0.28)' },
  fog: { '--weather-base': 'rgb(77 99 114 / 0.43)', '--weather-glow': 'transparent', '--weather-cloud': 'rgb(166 181 191 / 0.32)' },
  rain: { '--weather-base': 'rgb(35 58 80 / 0.65)', '--weather-glow': 'rgb(78 158 191 / 0.46)', '--weather-cloud': 'rgb(124 143 158 / 0.28)' },
  drizzle: { '--weather-base': 'rgb(52 76 96 / 0.55)', '--weather-glow': 'rgb(125 211 252 / 0.35)', '--weather-cloud': 'rgb(148 163 178 / 0.28)' },
  'light-rain': { '--weather-base': 'rgb(45 68 91 / 0.60)', '--weather-glow': 'rgb(56 189 248 / 0.38)', '--weather-cloud': 'rgb(148 163 178 / 0.29)' },
  'heavy-rain': { '--weather-base': 'rgb(23 42 64 / 0.72)', '--weather-glow': 'rgb(14 165 233 / 0.50)', '--weather-cloud': 'rgb(100 125 145 / 0.30)' },
  sleet: { '--weather-base': 'rgb(43 68 91 / 0.62)', '--weather-glow': 'rgb(56 189 248 / 0.34)', '--weather-cloud': 'rgb(148 163 178 / 0.30)' },
  'freezing-rain': { '--weather-base': 'rgb(38 65 88 / 0.65)', '--weather-glow': 'rgb(56 189 248 / 0.40)', '--weather-cloud': 'rgb(165 180 196 / 0.31)' },
  snow: { '--weather-base': 'rgb(78 118 144 / 0.48)', '--weather-glow': 'rgb(187 217 231 / 0.39)', '--weather-cloud': 'rgb(182 202 217 / 0.34)' },
  thunder: { '--weather-base': 'rgb(29 36 54 / 0.72)', '--weather-glow': 'rgb(104 139 187 / 0.40)', '--weather-cloud': 'rgb(106 123 145 / 0.29)' },
};
