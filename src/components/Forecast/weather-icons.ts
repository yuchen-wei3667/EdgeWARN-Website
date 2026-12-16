import { createLucideIcon, type IconNode } from 'lucide-react';

const cloudPath: IconNode[number] = [
  'path',
  {
    d: 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242',
    key: 'cloud',
  },
];

/** Sparse rain marks distinguish light rain from Lucide's regular CloudRain. */
export const LightRain = createLucideIcon('light-rain', [
  cloudPath,
  ['path', { d: 'M9 15v5', key: 'left-drop' }],
  ['path', { d: 'M15 16v5', key: 'right-drop' }],
]);

/** Fine, broken rain marks communicate drizzle at small icon sizes. */
export const Drizzle = createLucideIcon('drizzle', [
  cloudPath,
  ['path', { d: 'M8 14v1', key: 'left-drop-top' }],
  ['path', { d: 'M8 19v1', key: 'left-drop-bottom' }],
  ['path', { d: 'M12 16v1', key: 'center-drop-top' }],
  ['path', { d: 'M12 21v1', key: 'center-drop-bottom' }],
  ['path', { d: 'M16 14v1', key: 'right-drop-top' }],
  ['path', { d: 'M16 19v1', key: 'right-drop-bottom' }],
]);

/** Mixed rain and snow marks communicate sleet at small icon sizes. */
export const Sleet = createLucideIcon('sleet', [
  cloudPath,
  ['path', { d: 'M8 14v5', key: 'left-rain' }],
  ['path', { d: 'M16 14v5', key: 'right-rain' }],
  ['path', { d: 'M12 17h.01', key: 'center-snow-top' }],
  ['path', { d: 'M12 21h.01', key: 'center-snow-bottom' }],
]);

/** Short, cold rain marks distinguish freezing rain from regular rain. */
export const FreezingRain = createLucideIcon('freezing-rain', [
  cloudPath,
  ['path', { d: 'M8 14v4', key: 'left-drop' }],
  ['path', { d: 'M12 16v4', key: 'center-drop' }],
  ['path', { d: 'M16 14v4', key: 'right-drop' }],
]);
