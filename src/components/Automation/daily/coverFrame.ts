import { CARD_LAYOUT, CARD_VARIETY, FOLLOW_TEXT } from './cardLayout';
import type { CoverDesign } from './coverDesign';
import { coverSkyColors, drawCoverSky, rgba, type CoverSkyColors } from './coverSky';
import type { DailyCardModel } from './model';
import { Painter, type CardEnv } from './painter';
import { wrapBalanced, wrapClamped } from './textLayout';

/**
 * What the five cover layouts share: the adaptive sky edge to edge, the logo with the date and place,
 * and the foot with the follow promo and the swipe cue. Each layout draws between `top` and `bottom`.
 */

const V = CARD_VARIETY;
export const U = V.unit;
const W = CARD_LAYOUT.width;
const H = CARD_LAYOUT.height;

export interface CoverFrame {
  p: Painter;
  design: CoverDesign;
  colors: CoverSkyColors;
  /** The ink at an opacity. */
  ink: (alpha?: number) => string;
  left: number;
  width: number;
  /** The header's bottom and the footer's top. */
  top: number;
  bottom: number;
}

/** Draws the sky, header and footer, and returns the room between them. */
export function beginCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv, options: { sun?: boolean; marks?: number } = {}): CoverFrame {
  const design = model.cover.design!;
  const colors = coverSkyColors(design.sky, { sun: options.sun });
  drawCoverSky(ctx, env, design.sky, colors, options.marks);
  const p = new Painter(ctx, env);
  const ink = (alpha = 1) => rgba(colors.ink, alpha);
  const left = V.pad * U;
  const width = W - left * 2;
  const frame: CoverFrame = { p, design, colors, ink, left, width, top: 0, bottom: 0 };
  frame.top = drawHeader(frame, design.dateLine, model.place);
  frame.bottom = drawFooter(frame);
  return frame;
}

/** The logo, then the date over the place, centred on it. Returns the header's bottom. */
function drawHeader(f: CoverFrame, dateLine: string, place: string): number {
  const h = V.header;
  const { p } = f;
  const { ctx } = p;
  const top = V.pad * U;
  const logo = h.logo * U;
  let textLeft = f.left;
  if (p.env.logo) {
    ctx.save();
    p.roundedRect(f.left, top, logo, logo, h.radius * U);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(p.env.logo, f.left, top, logo, logo);
    ctx.restore();
    textLeft += logo + h.gap * U;
  }
  const line = h.size * U * h.leading;
  const textTop = top + (logo - line * 2) / 2;
  const width = f.left + f.width - textLeft;
  p.font(h.size * U, 400);
  p.text(dateLine, { x: textLeft, y: textTop, w: width, h: line }, textTop + line / 2, 'left', f.ink());
  p.text(place, { x: textLeft, y: textTop + line, w: width, h: line }, textTop + line * 1.5, 'left', f.ink(h.placeAlpha));
  return top + logo;
}

/** The follow promo on the left, "Swipe ›››" on the right. Returns the footer's top. */
function drawFooter(f: CoverFrame): number {
  const t = V.footer;
  const { p } = f;
  const size = t.size * U;
  const height = size * V.leading;
  const bottom = H - V.pad * U;
  const top = bottom - height;
  const middle = top + height / 2;
  const right = f.left + f.width;
  p.font(size, 700, t.chevronTracking * U / size);
  const chevrons = '›››';
  const chevronWidth = p.ctx.measureText(chevrons).width + 1;
  p.text(chevrons, { x: right - chevronWidth, y: top, w: chevronWidth, h: height }, middle, 'left', f.ink());
  p.font(size, t.weight);
  const swipe = 'Swipe ';
  const swipeWidth = p.ctx.measureText(swipe).width;
  const swipeLeft = right - chevronWidth - swipeWidth;
  p.text(swipe, { x: swipeLeft, y: top, w: swipeWidth + 1, h: height }, middle, 'left', f.ink());
  p.text(FOLLOW_TEXT, { x: f.left, y: top, w: swipeLeft - t.gap * U - f.left, h: height }, middle, 'left', f.ink());
  return top;
}

interface BlockStyle { size: number; weight?: number; leading?: number; tracking?: number; maxLines?: number; alpha?: number }

/**
 * Lines of `text`, balanced, from `top`; returns the bottom. A text that needs more than `maxLines`
 * at its size is tried a little smaller before it is cut at a sentence.
 */
export function textBlock(f: CoverFrame, text: string, style: BlockStyle, top: number, measure = f.width): number {
  if (!text) return top;
  const { p } = f;
  const maxLines = style.maxLines ?? 3;
  const leading = style.leading ?? V.leading;
  let size = style.size * U;
  let lines: string[] | null = null;
  for (const scale of [1, 0.9, 0.8]) {
    size = style.size * U * scale;
    p.font(size, style.weight ?? 400, style.tracking ?? 0);
    lines = wrapBalanced(p.ctx, text, measure, maxLines);
    if (lines) break;
  }
  lines ??= wrapClamped(p.ctx, text, measure, maxLines);
  const lineHeight = size * leading;
  lines.forEach((line, index) => {
    const y = top + index * lineHeight;
    p.text(line, { x: f.left, y, w: measure, h: lineHeight }, y + lineHeight / 2, 'left', f.ink(style.alpha ?? 1));
  });
  return top + lines.length * lineHeight;
}

/** The height `textBlock` would take, without drawing. */
export function blockHeight(f: CoverFrame, text: string, style: BlockStyle, measure = f.width): number {
  if (!text) return 0;
  const { p } = f;
  const maxLines = style.maxLines ?? 3;
  for (const scale of [1, 0.9, 0.8]) {
    const size = style.size * U * scale;
    p.font(size, style.weight ?? 400, style.tracking ?? 0);
    const lines = wrapBalanced(p.ctx, text, measure, maxLines);
    if (lines) return lines.length * size * (style.leading ?? V.leading);
  }
  const size = style.size * U * 0.8;
  return wrapClamped(p.ctx, text, measure, maxLines).length * size * (style.leading ?? V.leading);
}
