import { CARD_COVER, CARD_LAYOUT, CARD_WEEK, COVER_PALETTES } from './cardLayout';
import { alpha, drawSlideTop, drawSwipeTab, footerBox, mix, tempColor, tint, type Palette } from './coverChrome';
import type { DailyCardModel, WeekDay, WeekMark } from './model';
import { Painter, type CardEnv, type TextRun } from './painter';

/**
 * Draws slide 3, the week ("Rows"): the headline in the sky, then one row per day.
 * Quiet rows hold the day, its sky and its high, coloured by temperature. The days the headline names
 * are taller rows on a faint `landAccent` block, with the reason as a coloured figure and one line of
 * what to do. The weekend, and Friday's Monday, sit under a labelled rule.
 */

const K = CARD_COVER;
const W = CARD_WEEK;
const M = W.mark;
const WIDTH = CARD_LAYOUT.width;
const MEASURE = WIDTH - K.margin * 2;

interface MarkColors { sun: string; cloud: string; rain: string; bg: string }

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Three lobes on a rounded base, filled as one shape so the overlaps do not darken. */
function cloud(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const { lobes, base } = M.cloud;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [dx, dy, rx, ry] of lobes) {
    ctx.moveTo(x + dx * r + rx * r, y + dy * r);
    ctx.ellipse(x + dx * r, y + dy * r, rx * r, ry * r, 0, 0, Math.PI * 2);
  }
  ctx.roundRect(x + base.dx * r, y + base.dy * r, base.w * r, base.h * r, base.r * r);
  ctx.fill();
}

/** A filled weather mark centred on (`cx`, `cy`), `s` its size. Rain and snow fall under the centre. */
function drawMark(ctx: CanvasRenderingContext2D, kind: WeekMark, cx: number, cy: number, s: number, c: MarkColors) {
  switch (kind) {
    case 'sun':
      disc(ctx, cx, cy, s, c.sun);
      break;
    case 'moon':
      disc(ctx, cx, cy, s, c.sun);
      disc(ctx, cx + s * M.moon.bite.dx, cy + s * M.moon.bite.dy, s * M.moon.bite.r, c.bg);
      break;
    case 'cloud':
      cloud(ctx, cx, cy, s * M.cloud.scale, c.cloud);
      break;
    case 'cloud-sun': {
      const { sun: lit, cloud: over } = M.cloudSun;
      disc(ctx, cx + s * lit.dx, cy + s * lit.dy, s * lit.r, c.sun);
      cloud(ctx, cx + s * over.dx, cy + s * over.dy, s * over.scale, c.cloud);
      break;
    }
    case 'rain':
    case 'snow': {
      const f = M.rain;
      const length = s * f.length;
      // Shifted right by half the slant, so the drops sit centred under the cloud as they lean left.
      const first = cx - (s * f.gap * (f.columns - 1)) / 2 + (length * f.slant) / 2;
      ctx.lineCap = 'round';
      ctx.lineWidth = f.width;
      ctx.strokeStyle = c.rain;
      for (let i = 0; i < f.columns; i += 1) {
        const x = first + i * s * f.gap;
        const top = cy + s * (f.top + (i % 2 ? f.stagger : 0));
        if (kind === 'rain') {
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x - length * f.slant, top + length);
          ctx.stroke();
        } else {
          disc(ctx, x, top, s * M.snow.r, c.rain);
          disc(ctx, x - s * M.snow.rows * f.slant, top + s * M.snow.rows, s * M.snow.r, c.rain);
        }
      }
      cloud(ctx, cx, cy + s * f.cloud.dy, s * f.cloud.scale, c.cloud);
      break;
    }
  }
}

/** One line of text in a box `size × leading` tall, centred on `middle`. */
function line(p: Painter, text: string, x: number, middle: number, width: number, type: Type, color: string) {
  const height = type.size * type.leading;
  p.font(type.size, type.weight, type.tracking ?? 0);
  p.text(text, { x, y: middle - height / 2, w: width, h: height }, middle, 'left', color);
}

type Type = { size: number; weight: number; leading: number; tracking?: number };

/** One line of text set on `baseline`, so runs of different sizes in a row share it. */
function onBaseline(p: Painter, text: string, x: number, baseline: number, width: number, type: Type, color: string) {
  const height = type.size * type.leading;
  p.font(type.size, type.weight, type.tracking ?? 0);
  p.text(text, { x, y: baseline - type.size * W.capDrop - height / 2, w: width, h: height }, baseline, 'left', color, 'alphabetic');
}

/** The figure's colour: the temperature's, or rain's or wind's for a flag that names them. */
function figureColor(colors: Palette, day: WeekDay): string {
  const tone = day.flag ? day.flag.tone : day.high;
  return tone === 'rain' || tone === 'wind' ? tint(colors, tone) : tempColor(colors, tone);
}

/**
 * One day: its name, sky and figure on one baseline, the caps centred on the line's middle. A flagged
 * day sits on a faint block, its reason (a quiet word, then the figure) in place of the high and its
 * note under the line.
 */
function drawRow(p: Painter, day: WeekDay, top: number, height: number, unit: number, colors: Palette) {
  const { ctx } = p;
  const flag = day.flag;
  const quiet = (color: string) => (day.next ? alpha(color, K.quietAlpha) : color);
  const ink = quiet(colors.landInk);
  const middle = top + unit / 2 + (flag ? W.block.pad : 0);
  const baseline = middle + W.name.size * W.capDrop;
  const ground = flag ? mix(colors.land, colors.landAccent, W.block.alpha) : colors.land;
  if (flag) {
    ctx.fillStyle = ground;
    p.roundedRect(K.margin - W.block.inset, top + W.block.pad, MEASURE + W.block.inset * 2, height - W.block.pad * 2, W.block.radius);
    ctx.fill();
  }

  const markX = K.margin + M.x;
  const markHalf = M.size * M.cloud.scale * 2;
  onBaseline(p, flag ? day.long : day.name, K.margin, baseline, M.x - markHalf, W.name, ink);
  const marks: MarkColors = { sun: colors.landSun, cloud: alpha(colors.landInk, M.cloud.alpha), rain: tint(colors, 'rain'), bg: ground };
  drawMark(ctx, day.mark, markX, middle - M.lift, M.size, marks);

  const figure = flag ? flag.figure : day.high == null ? '–' : `${day.high}°`;
  p.font(W.figure.size, W.figure.weight, W.figure.tracking);
  const figureWidth = ctx.measureText(figure).width;
  const figureLeft = WIDTH - K.margin - figureWidth;
  onBaseline(p, figure, figureLeft, baseline, figureWidth, W.figure, quiet(figureColor(colors, day)));
  if (!flag) return;

  p.font(W.sub.size, W.sub.weight);
  const subWidth = ctx.measureText(flag.sub).width;
  const subLeft = Math.max(markX + markHalf, figureLeft - W.sub.gap - subWidth);
  onBaseline(p, flag.sub, subLeft, baseline, figureLeft - W.sub.gap - subLeft, W.sub, alpha(colors.landInk, K.quietAlpha));
  line(p, flag.note, K.margin, middle + unit * W.noteDrop, MEASURE, W.note, alpha(colors.landInk, K.quietAlpha));
}

/** Draws slide 3 onto `ctx` (1080×1350) and returns every text run with its layout box. */
export function drawWeekSlide(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const colors = COVER_PALETTES[model.cover.theme];
  const week = model.slides.week;
  const p = new Painter(ctx, env);
  const horizon = drawSlideTop(p, colors, model.dateLabel, week.title, week.headline);
  const ink = colors.landInk;
  const { days } = week;
  const s = W.separator;

  // A weekend rule only when the rows hold school days too (Friday's rows are tonight, the weekend and
  // Monday, under a title that already says weekend), and a rule back to school after any weekend day.
  const weekendRule = days.some(day => day.weekend) && days.some(day => !day.weekend && !day.next && !day.night);
  const ruleBefore = (index: number): string | null => {
    const day = days[index];
    const previous = days[index - 1];
    if (weekendRule && day.weekend && !previous?.weekend) return 'Weekend';
    return !day.weekend && !day.night && previous?.weekend ? 'Back to school' : null;
  };
  const rules = days.filter((_, index) => ruleBefore(index)).length;
  const units = days.reduce((sum, day) => sum + (day.flag ? W.flagRows : 1), 0) + (week.calm ? 1 : 0);
  const top = horizon + W.top;
  const floor = footerBox().top - W.bottomGap;
  const unit = Math.min(W.maxRow, (floor - top - rules * s.height) / Math.max(units, 1));

  let y = top;
  const separator = (label: string) => {
    const middle = y + s.labelTop + (s.size * s.leading) / 2;
    p.font(s.size, s.weight);
    const labelWidth = ctx.measureText(label).width;
    line(p, label, K.margin, middle, labelWidth, s, alpha(ink, K.quietAlpha));
    ctx.fillStyle = alpha(ink, s.alpha);
    ctx.fillRect(K.margin + labelWidth + s.gap, middle - s.rule / 2, MEASURE - labelWidth - s.gap, s.rule);
    y += s.height;
  };
  days.forEach((day, index) => {
    const rule = ruleBefore(index);
    if (rule) separator(rule);
    const height = day.flag ? unit * W.flagRows : unit;
    drawRow(p, day, y, height, unit, colors);
    y += height;
  });
  if (week.calm) line(p, week.calm, K.margin, y + unit / 2, MEASURE, W.calm, ink);
  // The week is the last slide; past it come only the games and events the bot adds with `scroll`.
  if (model.scroll) drawSwipeTab(p, colors, horizon);
  return p.runs;
}
