import { CARD_COVER, CARD_LAYOUT, CARD_SLIDE, COVER_PALETTES, SLIDE_TINTS } from './cardLayout';
import type { CardIcon } from './model';
import type { Painter } from './painter';
import { wrapBalanced, wrapClamped } from './textLayout';

/**
 * What the feed post's three slides share, so they read as one post: the palette and tint helpers,
 * the sky gradient down to a horizon, and the foot with the source and the swipe cue.
 */

const K = CARD_COVER;
const WIDTH = CARD_LAYOUT.width;

export type Palette = (typeof COVER_PALETTES)[keyof typeof COVER_PALETTES];

/** `#RRGGBB` at an opacity. */
export function alpha(hex: string, value: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${value})`;
}

/** A seeded generator in [0, 1), so a day draws the same marks on every request. */
export function random(seed: string): () => number {
  let state = 1;
  for (const char of seed) state = (state * 31 + char.charCodeAt(0)) % 2147483647;
  state ||= 1;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

export const between = (r: () => number, [low, high]: readonly [number, number]) => low + r() * (high - low);

/** The sky's gradient, top to `horizon`, over the full width. */
export function fillSky(ctx: CanvasRenderingContext2D, colors: Palette, horizon: number) {
  const fill = ctx.createLinearGradient(0, 0, 0, horizon);
  fill.addColorStop(0, colors.sky[0]);
  fill.addColorStop(1, colors.sky[1]);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, WIDTH, horizon);
}

/** The footer line's box: one line of `K.footer` type, its bottom on the bottom margin. */
export function footerBox(): { top: number; height: number; middle: number } {
  const height = K.footer.size * K.footer.leading;
  const top = CARD_LAYOUT.height - K.margin - height;
  return { top, height, middle: top + height / 2 };
}

/**
 * Slides 2 and 3 from the top: the ground, a one-line header (the date left, the slide's `name`
 * right), and `headline` in a sky band that ends under it. Returns the horizon.
 */
export function drawSlideTop(p: Painter, colors: Palette, dateLabel: string, name: string, headline: string): number {
  const { ctx } = p;
  const { header: h, headline: hl } = CARD_SLIDE;
  const measure = WIDTH - K.margin * 2;
  const headerHeight = h.size * h.leading;
  p.font(hl.size, hl.weight, hl.tracking);
  const lines = wrapBalanced(ctx, headline, measure, hl.maxLines) ?? wrapClamped(ctx, headline, measure, hl.maxLines);
  const lineHeight = hl.size * hl.leading;
  const firstTop = K.margin + headerHeight + hl.gap;
  const horizon = firstTop + lines.length * lineHeight + hl.below;

  ctx.fillStyle = colors.land;
  ctx.fillRect(0, 0, WIDTH, CARD_LAYOUT.height);
  fillSky(ctx, colors, horizon);

  const middle = K.margin + headerHeight / 2;
  p.font(h.size, h.nameWeight);
  const nameWidth = ctx.measureText(name).width;
  p.text(name, { x: WIDTH - K.margin - nameWidth, y: K.margin, w: nameWidth, h: headerHeight }, middle, 'left', alpha(colors.ink, K.quietAlpha));
  p.font(h.size, h.weight);
  p.text(dateLabel, { x: K.margin, y: K.margin, w: measure - nameWidth - h.size, h: headerHeight }, middle, 'left', colors.ink);

  p.font(hl.size, hl.weight, hl.tracking);
  lines.forEach((line, index) => {
    const top = firstTop + index * lineHeight;
    p.text(line, { x: K.margin, y: top, w: measure, h: lineHeight }, top + lineHeight / 2, 'left', colors.ink);
  });
  return horizon;
}

/**
 * The swipe cue: a tab of `landAccent` with chevrons, rounded on the left and running off the right
 * edge, standing in the sky with its foot just under the `horizon`. Wordless: on a carousel a chevron
 * at the edge reads as "there is more this way".
 */
export function drawSwipeTab(p: Painter, colors: Palette, horizon: number) {
  const s = K.swipe;
  const left = WIDTH - s.width;
  const top = horizon + s.below - s.height;
  const radius = s.width;
  const { ctx } = p;
  ctx.fillStyle = colors.landAccent;
  ctx.strokeStyle = colors.land;
  ctx.lineWidth = s.edge;
  ctx.beginPath();
  ctx.roundRect(left, top, s.width + radius, s.height, radius);
  ctx.fill();
  ctx.stroke();
  p.icon('chevrons-right', left + (s.width - s.icon) / 2, top + (s.height - s.icon) / 2, s.icon, colors.land);
}

/** `#RRGGBB` between `from` (t = 0) and `to` (t = 1). */
export function mix(from: string, to: string, t: number): string {
  const a = Number.parseInt(from.slice(1), 16);
  const b = Number.parseInt(to.slice(1), 16);
  const channel = (shift: number) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t);
  return `#${[16, 8, 0].map(shift => channel(shift).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** The colour of a temperature on this ground, blended between the tint's stops; plain ink without a tint. */
export function tempColor(colors: Palette, temp: number | null): string {
  if (!colors.tint || temp == null) return colors.landInk;
  const stops = SLIDE_TINTS[colors.tint].temps;
  if (temp <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i += 1) {
    const [at, color] = stops[i];
    const [lastAt, lastColor] = stops[i - 1];
    if (temp <= at) return mix(lastColor, color, (temp - lastAt) / (at - lastAt));
  }
  return stops[stops.length - 1][1];
}

type TintKey = 'rain' | 'wind' | 'sun' | 'moon' | 'cloud';

/** One of the ground's tints; plain ink without a tint. */
export function tint(colors: Palette, key: TintKey): string {
  return colors.tint ? SLIDE_TINTS[colors.tint][key] : colors.landInk;
}

const ICON_TINTS: Partial<Record<CardIcon, TintKey>> = {
  sun: 'sun', 'cloud-sun': 'sun', moon: 'moon', 'cloud-moon': 'moon', cloud: 'cloud', 'cloud-fog': 'cloud',
  'cloud-rain': 'rain', 'cloud-drizzle': 'rain', 'cloud-lightning': 'rain', 'cloud-hail': 'rain', 'cloud-snow': 'rain',
};

/** A weather icon's colour on this ground: the sun gold, rain blue, cloud grey. */
export function iconColor(colors: Palette, icon: CardIcon): string {
  const key = ICON_TINTS[icon];
  return key ? tint(colors, key) : colors.landInk;
}
