import { CARD_COVER, CARD_LAYOUT, COVER_MARK, COVER_PALETTES, FOLLOW_TEXT } from './cardLayout';
import { alpha, between, drawSwipeTab, fillSky, footerBox, random, tempColor, tint, type Palette } from './coverChrome';
import type { CoverLayout } from './copy';
import { drawDialCover } from './drawCoverDial';
import { drawRangeCover } from './drawCoverRange';
import { drawRibbonCover } from './drawCoverRibbon';
import { drawSentenceCover } from './drawCoverSentence';
import { drawTimetableCover } from './drawCoverTimetable';
import type { DailyCardModel } from './model';
import { Painter, type CardEnv, type TextRun } from './painter';
import { wrapBalanced, wrapClamped } from './textLayout';

/**
 * Draws the 1080×1350 "Horizon" feed post: the
 * sky at the walk in down to a horizon at the same height every day, solid ground under it, and the
 * day's main element standing on the horizon. The weather picks the colours, the topic picks the main element.
 */

const K = CARD_COVER;
const WIDTH = CARD_LAYOUT.width;
const HEIGHT = CARD_LAYOUT.height;
const MEASURE = WIDTH - K.margin * 2;


function drawSky(ctx: CanvasRenderingContext2D, model: DailyCardModel, colors: Palette) {
  const h = K.horizon;
  const s = K.sky;
  fillSky(ctx, colors, h);

  const r = random(model.sky.seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, WIDTH, h);
  ctx.clip();
  ctx.lineCap = 'round';
  switch (model.cover.sky) {
    case 'sun':
    case 'warmSun': {
      const sun = model.cover.sky === 'sun' ? s.sun : s.warmSun;
      const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, sun.r * s.glow.scale);
      glow.addColorStop(0, alpha(colors.glow, s.glow.alpha));
      glow.addColorStop(1, alpha(colors.glow, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, WIDTH, h);
      ctx.fillStyle = colors.sun;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, sun.r, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'cloud':
      for (let i = 0; i < s.cloud.count; i += 1) {
        const x = s.cloud.offsetX + r() * s.cloud.spreadX;
        const y = s.cloud.top + r() * h * s.cloud.spreadY;
        const rx = between(r, s.cloud.rx);
        const ry = between(r, s.cloud.ry);
        ctx.fillStyle = alpha(COVER_MARK, between(r, s.cloud.alpha));
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'rain':
      ctx.lineWidth = s.rain.width;
      for (let i = 0; i < s.rain.count; i += 1) {
        const x = r() * s.rain.spreadX;
        const y = r() * h;
        const length = between(r, s.rain.length);
        ctx.strokeStyle = alpha(colors.accent, between(r, s.rain.alpha));
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - length * s.rain.slant, y + length);
        ctx.stroke();
      }
      break;
    case 'snow':
      for (let i = 0; i < s.snow.count; i += 1) {
        const x = r() * WIDTH;
        const y = r() * h;
        const radius = between(r, s.snow.r);
        ctx.fillStyle = alpha(colors.flake, between(r, s.snow.alpha));
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'wind':
      ctx.lineWidth = s.wind.width;
      for (let i = 0; i < s.wind.count; i += 1) {
        const y = s.wind.top + r() * h * s.wind.spreadY;
        const x = s.wind.offsetX + r() * s.wind.spreadX;
        const length = between(r, s.wind.length);
        const lift = between(r, s.wind.lift);
        ctx.strokeStyle = alpha(COVER_MARK, between(r, s.wind.alpha));
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + length / 2, y - lift, x + length, y);
        ctx.stroke();
      }
      break;
    case 'none':
      break;
  }
  ctx.restore();
}

/** The logo with the date and place beside it, centred on it. Returns the header's bottom. */
function drawHeader(p: Painter, model: DailyCardModel, colors: Palette): number {
  const h = K.header;
  const { ctx } = p;
  const top = K.margin;
  let textLeft = K.margin;
  if (p.env.logo) {
    ctx.save();
    p.roundedRect(K.margin, top, h.logo, h.logo, h.logo * h.logoRadius);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(p.env.logo, K.margin, top, h.logo, h.logo);
    ctx.restore();
    textLeft += h.logo + h.gap;
  }
  const dateHeight = h.date.size * h.date.leading;
  const placeHeight = h.place.size * h.place.leading;
  const textTop = top + (h.logo - dateHeight - placeHeight) / 2;
  const width = WIDTH - K.margin - textLeft;
  p.font(h.date.size, h.date.weight);
  p.text(model.dateLabel, { x: textLeft, y: textTop, w: width, h: dateHeight }, textTop + dateHeight / 2, 'left', colors.ink);
  p.font(h.place.size, h.place.weight);
  const placeTop = textTop + dateHeight;
  p.text(model.place, { x: textLeft, y: placeTop, w: width, h: placeHeight }, placeTop + placeHeight / 2, 'left', alpha(colors.ink, K.quietAlpha));
  return top + h.logo;
}

/** The two-line split of `text` whose longer line is shortest. One word stays one line. */
function splitTwo(ctx: CanvasRenderingContext2D, text: string): string[] {
  const words = text.trim().split(/\s+/);
  let best = [text];
  let widest = ctx.measureText(text).width;
  for (let cut = 1; cut < words.length; cut += 1) {
    const lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
    const width = Math.max(...lines.map(line => ctx.measureText(line).width));
    if (width < widest) {
      best = lines;
      widest = width;
    }
  }
  return best;
}

/**
 * The main element, its last line's box `gap` above the horizon. A figure or window is one line; a
 * warning's name may take two. Each is set as large as fits the measure and the room under the header.
 */
function drawMain(p: Painter, model: DailyCardModel, colors: Palette, headerBottom: number) {
  const { ctx } = p;
  const { cover } = model;
  const bottom = K.horizon - K.main.gap;
  const room = bottom - headerBottom - K.main.headerGap;
  const box = (lineTop: number, lineHeight: number) => ({ x: K.margin, y: lineTop, w: MEASURE, h: lineHeight });

  if (cover.topic === 'quiet') {
    const q = K.quietMain;
    let size: number = q.sizes[q.sizes.length - 1];
    let lines: string[] | null = null;
    for (const candidate of q.sizes) {
      p.font(candidate, q.weight, q.tracking);
      const wrapped = wrapBalanced(ctx, cover.main, MEASURE, q.maxLines);
      if (wrapped && wrapped.length * candidate * q.leading <= room) {
        size = candidate;
        lines = wrapped;
        break;
      }
    }
    p.font(size, q.weight, q.tracking);
    lines ??= wrapClamped(ctx, cover.main, MEASURE, Math.max(1, Math.min(q.maxLines, Math.floor(room / (size * q.leading)))));
    const lineHeight = size * q.leading;
    lines.forEach((line, index) => {
      const lineTop = bottom - (lines.length - index) * lineHeight;
      p.text(line, box(lineTop, lineHeight), lineTop + lineHeight / 2, 'left', colors.ink);
    });
    return;
  }

  const m = K.main;
  p.font(m.size, m.weight, m.tracking);
  const lines = cover.topic === 'warning' ? splitTwo(ctx, cover.main) : [cover.main];
  const widest = Math.max(...lines.map(line => ctx.measureText(line).width));
  // The kicker's line, and the gap under it, in units of the main size.
  const kickerShare = cover.kicker ? m.kicker.scale * (m.leading + m.kicker.gap) : 0;
  const size = Math.min(m.size, (m.size * MEASURE) / widest, room / (lines.length * m.leading + kickerShare));
  const lineHeight = size * m.leading;
  p.font(size, m.weight, m.tracking);
  const firstTop = bottom - lines.length * lineHeight;
  lines.forEach((line, index) => {
    const lineTop = firstTop + index * lineHeight;
    p.text(line, box(lineTop, lineHeight), lineTop + lineHeight / 2, 'left', colors.ink);
  });
  if (cover.kicker) {
    const kickerSize = size * m.kicker.scale;
    const kickerHeight = kickerSize * m.leading;
    const kickerTop = firstTop - kickerSize * m.kicker.gap - kickerHeight;
    p.font(kickerSize, m.weight, m.kicker.tracking);
    p.text(cover.kicker, box(kickerTop, kickerHeight), kickerTop + kickerHeight / 2, 'left', colors.ink);
  }
}

/** Lines of `text` at `leading`, from `top`; returns the bottom. */
function drawLines(p: Painter, lines: string[], size: number, leading: number, top: number, color: string): number {
  const lineHeight = size * leading;
  lines.forEach((line, index) => {
    const lineTop = top + index * lineHeight;
    p.text(line, { x: K.margin, y: lineTop, w: MEASURE, h: lineHeight }, lineTop + lineHeight / 2, 'left', color);
  });
  return top + lines.length * lineHeight;
}

/**
 * The ground, top down: the headline, the advice, then the three moments or the warning's action; the
 * source sits at the bottom. The advice takes the room the rest leaves, up to its own limit.
 */
function drawLand(p: Painter, model: DailyCardModel, colors: Palette) {
  const { ctx } = p;
  const { cover } = model;
  const ink = colors.landInk;
  const quiet = alpha(ink, K.quietAlpha);
  const { top: footerTop, height: footerHeight, middle } = footerBox();
  p.font(K.footer.size, K.footer.weight);
  p.text(FOLLOW_TEXT, { x: K.margin, y: footerTop, w: MEASURE, h: footerHeight }, middle, 'left', ink);

  const h = K.head;
  p.font(h.size, h.weight, h.tracking);
  const headLines = cover.head ? wrapBalanced(ctx, cover.head, MEASURE, h.maxLines) ?? wrapClamped(ctx, cover.head, MEASURE, h.maxLines) : [];
  const a = K.action;
  p.font(a.size, a.weight, a.tracking);
  const actionLines = cover.action ? wrapClamped(ctx, cover.action, MEASURE, a.maxLines) : [];
  const mo = K.moments;
  const value = cover.topic === 'quiet' ? mo.quietValue : mo.value;
  const bottomBlock = actionLines.length
    ? a.gap + a.rule + a.pad + actionLines.length * a.size * a.leading
    : cover.moments.length ? mo.gap + mo.label.size * mo.label.leading + value.size * value.leading : 0;

  const top = K.horizon + K.land.padTop;
  const headHeight = headLines.length * h.size * h.leading;
  const adviceTop = top + (headHeight ? headHeight + K.land.gap : 0);
  const ad = K.advice;
  const adviceRoom = Math.min(ad.maxLines, Math.floor((footerTop - K.land.gap - bottomBlock - adviceTop) / (ad.size * ad.leading)));
  p.font(ad.size, ad.weight);
  const adviceLines = cover.advice && adviceRoom > 0 ? wrapClamped(ctx, cover.advice, MEASURE, adviceRoom) : [];

  p.font(h.size, h.weight, h.tracking);
  drawLines(p, headLines, h.size, h.leading, top, ink);
  p.font(ad.size, ad.weight);
  let y = drawLines(p, adviceLines, ad.size, ad.leading, adviceTop, quiet);

  if (actionLines.length) {
    y += a.gap;
    ctx.fillStyle = ink;
    ctx.fillRect(K.margin, y, MEASURE, a.rule);
    p.font(a.size, a.weight, a.tracking);
    drawLines(p, actionLines, a.size, a.leading, y + a.rule + a.pad, ink);
  } else if (cover.moments.length) {
    y += mo.gap;
    const column = MEASURE / cover.moments.length;
    const labelHeight = mo.label.size * mo.label.leading;
    const valueHeight = value.size * value.leading;
    cover.moments.forEach((moment, index) => {
      const box = (boxTop: number, boxHeight: number) => ({ x: K.margin + index * column, y: boxTop, w: column, h: boxHeight });
      p.font(mo.label.size, mo.label.weight);
      p.text(moment.label, box(y, labelHeight), y + labelHeight / 2, 'left', quiet);
      p.font(value.size, value.weight, value.tracking);
      const color = moment.temp != null ? tempColor(colors, moment.temp) : moment.wet ? tint(colors, 'rain') : ink;
      p.text(moment.value, box(y + labelHeight, valueHeight), y + labelHeight + valueHeight / 2, 'left', color);
    });
  }
}

const LAYOUTS: Record<CoverLayout, (ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv) => TextRun[]> = {
  ribbon: drawRibbonCover,
  range: drawRangeCover,
  dial: drawDialCover,
  sentence: drawSentenceCover,
  timetable: drawTimetableCover,
};

/**
 * Draws the feed post onto `ctx` (1080×1350) and returns every text run with its layout box: the
 * day's layout on the adaptive sky, or, on a warning day, the yellow horizon.
 */
export function drawDailyCard(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const design = model.cover.design;
  if (design) return LAYOUTS[design.layout](ctx, model, env);
  return drawHorizonCover(ctx, model, env);
}

/** The horizon cover, the original feed cover, kept for warning days. */
function drawHorizonCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const colors = COVER_PALETTES[model.cover.theme];
  const p = new Painter(ctx, env);
  ctx.fillStyle = colors.land;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSky(ctx, model, colors);
  const headerBottom = drawHeader(p, model, colors);
  drawMain(p, model, colors, headerBottom);
  drawLand(p, model, colors);
  drawSwipeTab(p, colors, K.horizon);
  return p.runs;
}
