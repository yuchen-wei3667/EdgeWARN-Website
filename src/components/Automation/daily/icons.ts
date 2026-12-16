import type { WeatherCategory } from '@/components/Forecast/types';
import type { CardIcon } from './model';

/** Lucide icon paths (ISC licence), on the 24-unit viewBox, stroked, never filled. */
export const CARD_ICONS: Record<CardIcon, readonly string[]> = {
  'chevrons-right': ['m6 17 5-5-5-5', 'm13 17 5-5-5-5'],
  layers: [
    'M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z',
    'm22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65',
    'm22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65',
  ],
  shirt: [
    'M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z',
  ],
  umbrella: [
    'M22 12a10.06 10.06 1 0 0-20 0Z',
    'M12 12v8a2 2 0 0 0 4 0',
    'M12 2v1',
  ],
  snowflake: [
    'm10 20-1.25-2.5L6 18', 'M10 4 8.75 6.5 6 6', 'm14 20 1.25-2.5L18 18', 'm14 4 1.25 2.5L18 6',
    'm17 21-3-6h-4', 'm17 3-3 6 1.5 3', 'M2 12h6.5L10 9', 'm20 10-1.5 2 1.5 2', 'M22 12h-6.5L14 15',
    'm4 10 1.5 2L4 14', 'm7 21 3-6-1.5-3', 'm7 3 3 6h4',
  ],
  wind: [
    'M12.8 19.6A2 2 0 1 0 14 16H2',
    'M17.5 8a2.5 2.5 0 1 1 2 4H2',
    'M9.8 4.4A2 2 0 1 1 11 8H2',
  ],
  sun: [
    'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z', 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41',
    'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41',
  ],
  bolt: [
    'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z',
  ],
  droplet: [
    'M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z',
  ],
  check: ['M20 6 9 17l-5-5'],
  sunrise: [
    'M12 2v8', 'm4.93 10.93 1.41 1.41', 'M2 18h2', 'M20 18h2', 'm19.07 10.93-1.41 1.41', 'M22 22H2', 'm8 6 4-4 4 4', 'M16 18a4 4 0 0 0-8 0',
  ],
  sunset: [
    'M12 10V2', 'm4.93 10.93 1.41 1.41', 'M2 18h2', 'M20 18h2', 'm19.07 10.93-1.41 1.41', 'M22 22H2', 'm16 6-4 4-4-4', 'M16 18a4 4 0 0 0-8 0',
  ],
  moon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  cloud: ['M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'],
  'cloud-moon': ['M13 16a3 3 0 1 1 0 6H7a5 5 0 1 1 4.9-6Z', 'M10.1 9A6 6 0 0 1 16 4a4 4 0 0 0 6 6 6 6 0 0 1-3 5.197'],
  'cloud-sun': [
    'M12 2v2', 'm4.93 4.93 1.41 1.41', 'M20 12h2', 'm19.07 4.93-1.41 1.41', 'M15.947 12.65a4 4 0 0 0-5.925-4.128', 'M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z',
  ],
  'cloud-rain': ['M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242', 'M16 14v6', 'M8 14v6', 'M12 16v6'],
  'cloud-drizzle': [
    'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242', 'M8 19v1', 'M8 14v1', 'M16 19v1', 'M16 14v1', 'M12 21v1', 'M12 16v1',
  ],
  'cloud-lightning': ['M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973', 'm13 12-3 5h4l-3 5'],
  'cloud-snow': [
    'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242', 'M8 15h.01', 'M8 19h.01', 'M12 17h.01', 'M12 21h.01', 'M16 15h.01', 'M16 19h.01',
  ],
  'cloud-hail': [
    'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242', 'M16 14v2', 'M8 14v2', 'M16 20h.01', 'M8 20h.01', 'M12 16v2', 'M12 22h.01',
  ],
  'cloud-fog': ['M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242', 'M16 17H7', 'M17 21H9'],
};

/** The icon for a forecast category. Night variants read as their day icon: the preview is for tomorrow's day. */
export const CATEGORY_ICONS: Record<WeatherCategory, CardIcon> = {
  thunder: 'cloud-lightning',
  drizzle: 'cloud-drizzle',
  'light-rain': 'cloud-rain',
  rain: 'cloud-rain',
  'heavy-rain': 'cloud-rain',
  sleet: 'cloud-hail',
  'freezing-rain': 'cloud-hail',
  snow: 'cloud-snow',
  cloud: 'cloud',
  'cloud-night': 'cloud',
  fog: 'cloud-fog',
  'partly-cloudy-day': 'cloud-sun',
  'partly-cloudy-night': 'cloud-sun',
  'clear-day': 'sun',
  'clear-night': 'sun',
};

/** A circle as path data. */
const ring = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`;
const CLOUD_LOW = 'M9 26h17a6 6 0 0 0 0-12 9 9 0 0 0-17 2 5 5 0 0 0 0 10z';
const CLOUD_MID = 'M9 21h17a6 6 0 0 0 0-12 9 9 0 0 0-17 2 5 5 0 0 0 0 10z';
const CLOUD_HIGH = 'M9 20h17a6 6 0 0 0 0-12 9 9 0 0 0-17 2 5 5 0 0 0 0 10z';
const SUN_RAYS = [0, 45, 90, 135, 180, 225, 270, 315].map(degrees => {
  const a = (degrees * Math.PI) / 180;
  return `M${18 + Math.cos(a) * 10} ${18 + Math.sin(a) * 10}L${18 + Math.cos(a) * 14} ${18 + Math.sin(a) * 14}`;
}).join('');

/** The timetable cover's weather glyphs (36-unit box, stroked at `COVER_GLYPH_STROKE`, some parts filled). */
export type CoverGlyph = 'sun' | 'moon' | 'cloud' | 'wind' | 'fog' | 'rain' | 'snow' | 'mix' | 'ice' | 'storm';
export const COVER_GLYPH_BOX = 36;
export const COVER_GLYPH_STROKE = 2.4;
export const COVER_GLYPHS: Record<CoverGlyph, { stroke: string[]; fill: string[] }> = {
  sun: { stroke: [SUN_RAYS], fill: [ring(18, 18, 6.5)] },
  moon: { stroke: [], fill: ['M23 7a11 11 0 1 0 7 17 9 9 0 0 1-7-17z'] },
  cloud: { stroke: [CLOUD_LOW], fill: [] },
  wind: { stroke: ['M4 13h18a4 4 0 1 0-4-4M4 19h24a4 4 0 1 1-4 4M4 25h12'], fill: [] },
  fog: { stroke: ['M6 12h24M4 18h28M8 24h20'], fill: [] },
  rain: { stroke: [CLOUD_MID, 'M12 26L10 31M18 26L16 31M24 26L22 31'], fill: [] },
  snow: { stroke: [CLOUD_MID], fill: [ring(11, 27, 2.2), ring(18, 31, 2.2), ring(25, 27, 2.2)] },
  mix: { stroke: [CLOUD_MID, 'M12 26L10 31M25 26L23 31'], fill: [ring(18, 29, 2.2)] },
  ice: { stroke: [CLOUD_HIGH, 'M13 24L11 28M22 24L20 28M7 32L29 32'], fill: [] },
  storm: { stroke: [CLOUD_HIGH, 'M19 21l-4 7h5l-3 6'], fill: [] },
};
