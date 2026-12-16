import { CARD_COVER, CARD_HOURLY, CARD_LAYOUT, COVER_PALETTES } from './cardLayout';
import { alpha, drawSlideTop, drawSwipeTab, footerBox, iconColor, tempColor, tint } from './coverChrome';
import type { DailyCardModel, HourlyMoment } from './model';
import { Painter, type CardEnv, type TextRun } from './painter';
import { wrapClamped } from './textLayout';

/**
 * Draws slide 2, hour by hour ("Five moments"): the day's sentence in the sky,
 * then five moments, each with its icon and one temperature. The rain window is one tinted band
 * behind the moments it covers, closed by a line naming its hours and peak; on a dry day it is gone.
 */

const K = CARD_COVER;
const R = CARD_HOURLY.row;
const WIDTH = CARD_LAYOUT.width;
const MEASURE = WIDTH - K.margin * 2;
const ICON_LEFT = WIDTH - K.margin - R.icon.fromRight;

interface Layout {
  rows: { moment: HourlyMoment; top: number }[];
  /** The band's top and the top of its closing line, or null on a dry day. */
  band: { top: number; line: number } | null;
  bottom: number;
}

/**
 * Rows top down from `top`. The band opens at the first moment inside the window and closes before
 * the first one after it; a window between two moments opens and closes there, so it is still drawn.
 */
function layout(moments: HourlyMoment[], rain: { to: number } | null, top: number): Layout {
  const b = CARD_HOURLY.band;
  const rows: Layout['rows'] = [];
  let band: Layout['band'] = null;
  let open = false;
  let y = top;
  const close = () => {
    band!.line = y;
    y += b.line.height;
    open = false;
  };
  for (const moment of moments) {
    if (rain && !band && (moment.wet || moment.hour >= rain.to)) {
      band = { top: y - b.pad, line: y };
      open = true;
    }
    if (open && !moment.wet) close();
    rows.push({ moment, top: y });
    y += R.height;
  }
  if (rain && !band) {
    band = { top: y - b.pad, line: y };
    open = true;
  }
  if (open) close();
  return { rows, band, bottom: y };
}

/** Draws slide 2 onto `ctx` (1080×1350) and returns every text run with its layout box. */
export function drawHourlySlide(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const colors = COVER_PALETTES[model.cover.theme];
  const slide = model.slides.hourly;
  const p = new Painter(ctx, env);
  const horizon = drawSlideTop(p, colors, model.dateLabel, 'Hour by hour', slide.headline);
  const ink = colors.landInk;
  const quiet = alpha(ink, K.quietAlpha);
  const b = CARD_HOURLY.band;
  const { rows, band, bottom } = layout(slide.moments, slide.rain, horizon + CARD_HOURLY.top);

  if (band && slide.rain) {
    ctx.fillStyle = alpha(colors.landAccent, b.alpha);
    p.roundedRect(K.margin - b.inset, band.top, MEASURE + b.inset * 2, band.line + b.line.height - band.top, b.radius);
    ctx.fill();
    const lineHeight = b.line.size * b.line.leading;
    const lineTop = band.line + (b.line.height - lineHeight) / 2;
    p.font(b.line.size, b.line.weight, b.line.tracking);
    p.text(slide.rain.text, { x: K.margin, y: lineTop, w: MEASURE, h: lineHeight }, lineTop + lineHeight / 2, 'left', ink);
  }

  const textWidth = ICON_LEFT - K.margin - R.label.size / 2;
  for (const { moment, top } of rows) {
    const labelTop = top + R.label.top;
    const labelHeight = R.label.size * R.label.leading;
    p.font(R.label.size, R.label.weight, R.label.tracking);
    p.text(moment.label, { x: K.margin, y: labelTop, w: textWidth, h: labelHeight }, labelTop + labelHeight / 2, 'left', ink);

    const subTop = top + R.sub.top;
    const subHeight = R.sub.size * R.sub.leading;
    const sub = moment.feelsLike == null ? moment.clock : `${moment.clock}, feels like ${moment.feelsLike}°`;
    p.font(R.sub.size, R.sub.weight);
    p.text(sub, { x: K.margin, y: subTop, w: textWidth, h: subHeight }, subTop + subHeight / 2, 'left', quiet);

    p.icon(moment.icon, ICON_LEFT, top + R.icon.top, R.icon.size, moment.wet ? tint(colors, 'rain') : iconColor(colors, moment.icon), R.icon.stroke);

    const tempTop = top + R.temp.top;
    const tempHeight = R.temp.size * R.temp.leading;
    const tempLeft = ICON_LEFT + R.icon.size;
    p.font(R.temp.size, R.temp.weight, R.temp.tracking);
    p.text(moment.temp == null ? '–' : `${moment.temp}°`, { x: tempLeft, y: tempTop, w: WIDTH - K.margin - tempLeft, h: tempHeight }, tempTop + tempHeight / 2, 'right', tempColor(colors, moment.temp));
  }

  const h = CARD_HOURLY.headsUp;
  const lineHeight = h.size * h.leading;
  const top = bottom + h.gap;
  const room = Math.floor((footerBox().top - top) / lineHeight);
  p.font(h.size, h.weight);
  wrapClamped(ctx, slide.headsUp, MEASURE, room).forEach((line, index) => {
    const lineTop = top + index * lineHeight;
    p.text(line, { x: K.margin, y: lineTop, w: MEASURE, h: lineHeight }, lineTop + lineHeight / 2, 'left', ink);
  });

  drawSwipeTab(p, colors, horizon);
  return p.runs;
}
