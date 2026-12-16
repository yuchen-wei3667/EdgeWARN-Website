import { clamp } from '@edgewarn/web-utils/geo';
export type Rgb = [number, number, number];
export type Rgba = [number, number, number, number];

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function mix(from: readonly number[], to: readonly number[], amount: number): Rgb {
  return [0, 1, 2].map(index => from[index] + (to[index] - from[index]) * amount) as Rgb;
}

/** Pushes a colour away from its own grey: above 1 is more vivid, below 1 is duller. */
export function saturate(color: readonly number[], amount: number): Rgb {
  const grey = 0.3 * color[0] + 0.59 * color[1] + 0.11 * color[2];
  return [0, 1, 2].map(index => clamp(grey + (color[index] - grey) * amount, 0, 255)) as Rgb;
}

export function rgbString(color: readonly number[], alpha = 1): string {
  return `rgba(${Math.round(color[0])},${Math.round(color[1])},${Math.round(color[2])},${alpha})`;
}

/** Reads the card tints, which are written as `rgb(54 118 158 / 0.55)` or `transparent`. */
export function parseCardTint(value: string): Rgba {
  const match = value.match(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\s*\)/);
  if (!match) return [0, 0, 0, 0];
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : Number(match[4])];
}
