import { Painter, type Box, type CardEnv } from '../daily/painter';
import { fitLine, wrapBalanced, wrapClamped } from '../daily/textLayout';
import { POSTER_COLORS, POSTER_LAYOUT } from '../outlooks/cardLayout';
import { drawLogo, heightOf, layoutHeader, paintRuns, setFont, stack, withAlpha, type LineRun, type Measure, type TextStyle } from './cardChrome';
import type { CardFormat } from './cardFormat';

/**
 * The poster both the outlook and the MD card are: the header, a stack of kicker, accent bar,
 * title and one body block, then whatever the card puts in the middle, and a footer line. This file sets
 * the top and the bottom; each card lays out its middle between them.
 */

const L = POSTER_LAYOUT;

export type PosterTone = 'ink' | 'quiet';
export type PosterRun = LineRun<PosterTone>;

export interface PosterFrame {
  format: CardFormat;
  width: number;
  height: number;
  x: number;
  w: number;
  top: number;
  bottom: number;
}

export function posterFrame(format: CardFormat): PosterFrame {
  const F = L[format];
  return { format, width: L.width, height: F.height, x: L.pad, w: L.width - 2 * L.pad, top: L.pad + F.safeTop, bottom: F.height - L.pad - F.safeBottom };
}

interface TopText {
  product: string;
  kicker: string;
  title: string;
  /** The block under the title: the outlook's lead, the MD's areas. */
  body: string;
  bodyStyle: TextStyle & { maxLines: number };
  bodyTone: PosterTone;
}

export interface PosterTop {
  logo: Box;
  accent: Box;
  lines: PosterRun[];
  titleSize: number;
  /** The y under the stack. */
  end: number;
}

/** The header, then the stack: kicker in capitals, accent bar, title at `titleSize`, then the body. */
export function layoutPosterTop(ctx: Measure, family: string, frame: PosterFrame, text: TopText, fit: { titleSize: number; bodyLines: number }): PosterTop {
  const { x, w, top } = frame;
  const head = layoutHeader(ctx, family, { x, top, right: x + w }, text.product, L.header, 'right');
  const lines: PosterRun[] = [...head.lines];
  let y = top + head.height + L.gap;

  setFont(ctx, family, L.kicker.size, L.kicker.weight, L.kicker.tracking);
  const kicker = stack(ctx, [fitLine(ctx, text.kicker.toUpperCase(), w)], y, x, w, L.kicker, 'quiet' as const);
  lines.push(...kicker);
  y += heightOf(kicker) + L.stackGap;
  const accent = { x, y, w: L.accent.w, h: L.accent.h };
  y += L.accent.h + L.stackGap;

  const T = L[frame.format].outlookTitle;
  const titleStyle = { size: fit.titleSize, weight: T.weight, leading: T.leading, tracking: T.tracking };
  setFont(ctx, family, titleStyle.size, titleStyle.weight, titleStyle.tracking);
  const titleLines = wrapBalanced(ctx, text.title, w, T.maxLines) ?? wrapClamped(ctx, text.title, w, T.maxLines);
  const titleRuns = stack(ctx, titleLines, y, x, w, titleStyle, 'ink' as const);
  lines.push(...titleRuns);
  y += heightOf(titleRuns) + L.stackGap;

  setFont(ctx, family, text.bodyStyle.size, text.bodyStyle.weight, text.bodyStyle.tracking);
  const body = stack(ctx, wrapClamped(ctx, text.body, w, fit.bodyLines), y, x, w, text.bodyStyle, text.bodyTone);
  lines.push(...body);
  y += heightOf(body);
  return { logo: head.logo, accent, lines, titleSize: fit.titleSize, end: y };
}

/**
 * The title sizes to try, largest first. A title that fits one line at some size takes the largest such
 * size (a short title reads better whole than broken to fill the story's width); otherwise it starts from
 * the largest size at which it fits its lines. Smaller sizes follow, for when the window needs room.
 */
export function titleTries(ctx: Measure, family: string, frame: PosterFrame, title: string, sizes: readonly number[]): number[] {
  const T = L[frame.format].outlookTitle;
  const fitsIn = (lines: number) => sizes.findIndex(size => {
    setFont(ctx, family, size, T.weight, T.tracking);
    return wrapBalanced(ctx, title, frame.w, lines) !== null;
  });
  const oneLine = fitsIn(1);
  const first = oneLine >= 0 ? oneLine : fitsIn(T.maxLines);
  return first < 0 ? [sizes[sizes.length - 1]] : sizes.slice(first);
}

export interface PosterFoot {
  lines: PosterRun[];
  /** The home point's dot before the left line, or null. */
  dot: { x: number; y: number } | null;
  /** The y of the footer's top. */
  top: number;
}

/** The footer on the bottom edge: the left line (after the home point's dot), the right line right-aligned. */
export function layoutPosterFoot(ctx: Measure, family: string, frame: PosterFrame, left: string, right: string, dot: boolean): PosterFoot {
  const style = L.foot;
  const lineH = style.size * style.leading;
  const top = frame.bottom - lineH;
  setFont(ctx, family, style.size, style.weight, style.tracking);
  const rightW = Math.min(ctx.measureText(right).width, frame.w / 2);
  const dotW = dot ? 2 * (L.footDot.radius + L.footDot.ring) + L.footDot.gap : 0;
  const leftW = frame.w - rightW - L.stackGap - dotW;
  const [leftRun] = stack(ctx, [fitLine(ctx, left, leftW)], top, frame.x + dotW, leftW, style, 'quiet' as const);
  const [rightRun] = stack(ctx, [fitLine(ctx, right, rightW + 1)], top, frame.x + frame.w - rightW - 1, rightW + 1, style, 'quiet' as const);
  return {
    lines: [leftRun, { ...rightRun, align: 'right' }],
    dot: dot ? { x: frame.x + L.footDot.radius + L.footDot.ring, y: top + lineH / 2 } : null,
    top,
  };
}

/** The field, the logo, the accent bar and the footer's dot. The card paints its middle, then `paintPosterText`. */
export function paintPoster(
  ctx: CanvasRenderingContext2D, env: CardEnv, frame: PosterFrame, parts: { top: PosterTop; foot: PosterFoot; accent: string; logo?: CanvasImageSource },
): Painter {
  const painter = new Painter(ctx, env);
  const gradient = ctx.createLinearGradient(0, 0, 0, frame.height);
  gradient.addColorStop(0, POSTER_COLORS.fieldTop);
  gradient.addColorStop(1, POSTER_COLORS.field);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, frame.width, frame.height);

  drawLogo(ctx, painter, parts.top.logo, L.header.logoRadius, parts.logo);
  const a = parts.top.accent;
  ctx.fillStyle = parts.accent;
  painter.roundedRect(a.x, a.y, a.w, a.h, a.h / 2);
  ctx.fill();

  const dot = parts.foot.dot;
  if (dot) {
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, L.footDot.radius + L.footDot.ring / 2, 0, Math.PI * 2);
    ctx.lineWidth = L.footDot.ring;
    ctx.strokeStyle = POSTER_COLORS.homeRing;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, L.footDot.radius, 0, Math.PI * 2);
    ctx.fillStyle = POSTER_COLORS.homeFill;
    ctx.fill();
  }
  return painter;
}

/** Every run, in full or quiet ink. */
export function paintPosterText(painter: Painter, lines: PosterRun[]) {
  paintRuns(painter, lines, { ink: POSTER_COLORS.ink, quiet: withAlpha(POSTER_COLORS.ink, L.quiet) });
}
