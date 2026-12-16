import { RAIN_BAR, WIND } from '@/config/automation';
import { CARD_VARIETY } from './cardLayout';
import { fallWord, type CoverHour } from './copy';
import type { CoverDesign } from './coverDesign';
import { beginCover, textBlock, U } from './coverFrame';
import { FALLBACK_SUN } from './coverSky';
import { COVER_GLYPH_BOX, COVER_GLYPH_STROKE, COVER_GLYPHS, type CoverGlyph } from './icons';
import type { DailyCardModel } from './model';
import type { CardEnv, TextRun } from './painter';

/**
 * Layout E, "Timetable": the school day as a planner page, five moments with a time, a line under
 * the name (what falls, or the gusts), a glyph and the temperature. Likely rain or snow is a band
 * behind the rows it covers. A note closes the page.
 */

const E = CARD_VARIETY.timetable;
const WET_BAND = 'rgb(92 200 255 / 0.2)';

/** The glyph for an hour: what falls when likely, fog, the moon after dark, gusts, cloud, else the sun. */
function glyphAt(design: CoverDesign, hour: CoverHour | undefined, h: number): CoverGlyph {
  const sun = design.sun ?? FALLBACK_SUN;
  const chance = hour?.chance ?? 0;
  if (hour && chance >= RAIN_BAR.likely) return hour.fall;
  if (hour?.fog) return 'fog';
  if (h > sun.set + 0.3 || h < sun.rise) return 'moon';
  if ((hour?.gust ?? 0) >= WIND.topicGustMph) return 'wind';
  if (design.sky.cloud >= 0.6 || chance >= RAIN_BAR.faint) return 'cloud';
  return 'sun';
}

function drawGlyph(ctx: CanvasRenderingContext2D, env: CardEnv, glyph: CoverGlyph, x: number, y: number, size: number, color: string) {
  const shape = COVER_GLYPHS[glyph];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / COVER_GLYPH_BOX, size / COVER_GLYPH_BOX);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = COVER_GLYPH_STROKE;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const path of shape.fill) ctx.fill(new env.Path2D(path));
  for (const path of shape.stroke) ctx.stroke(new env.Path2D(path));
  ctx.restore();
}

export function drawTimetableCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const f = beginCover(ctx, model, env);
  const { p, design } = f;
  const r = E.rows;
  let y = textBlock(f, design.head, E.head, f.top + E.head.top * U);
  y += r.top * U;

  const pad = r.pad * U;
  const gap = r.gap * U;
  const timeWidth = r.time * U;
  const iconWidth = r.icon * U;
  const tempWidth = r.temp * U;
  const labelLeft = f.left + pad + timeWidth + gap;
  const labelWidth = f.width - pad * 2 - timeWidth - iconWidth - tempWidth - gap * 3;
  const iconLeft = labelLeft + labelWidth + gap;
  const tempLeft = iconLeft + iconWidth + gap;
  const rule = r.rule * U;
  const label = E.label.size * U * r.leading;
  const subLine = E.sub.size * U * r.leading;
  const tempLine = E.temp.size * U * r.leading;

  const rows = design.moments.map(moment => {
    const hour = design.hours.find(item => item.hour === moment.hour);
    const chance = hour?.chance ?? 0;
    const wet = chance >= RAIN_BAR.likely;
    const gust = hour?.gust ?? 0;
    const sub = moment.sub ?? (wet && hour ? `${chance}% ${fallWord(hour.fall)}` : gust >= 25 ? `gusts ${gust} mph` : '');
    const content = Math.max(label + (sub ? subLine : 0), tempLine, E.icon * U);
    return { moment, hour, wet, sub, height: content + pad * 2, top: 0 };
  });
  const total = rows.reduce((sum, row, index) => sum + row.height + (index ? rule : 0), 0);

  ctx.save();
  p.roundedRect(f.left, y, f.width, total, r.radius * U);
  ctx.clip();
  ctx.fillStyle = f.ink(r.wash);
  ctx.fillRect(f.left, y, f.width, total);
  let rowTop = y;
  rows.forEach((row, index) => {
    if (index) {
      ctx.fillStyle = f.ink(r.ruleAlpha);
      ctx.fillRect(f.left, rowTop, f.width, rule);
      rowTop += rule;
    }
    if (row.wet) {
      const opens = index === 0 || !rows[index - 1].wet;
      ctx.fillStyle = WET_BAND;
      const radius = opens ? r.wetRadius * U : 0;
      ctx.beginPath();
      ctx.roundRect(f.left, rowTop - (opens ? 0 : rule), f.width, row.height + (opens ? 0 : rule), [radius, radius, 0, 0]);
      ctx.fill();
    }
    row.top = rowTop;
    rowTop += row.height;
  });
  ctx.restore();

  for (const row of rows) {
    const middle = row.top + row.height / 2;
    p.font(E.time.size * U, E.time.weight);
    p.text(row.moment.time, { x: f.left + pad, y: row.top, w: timeWidth, h: row.height }, middle, 'left', f.ink());
    const labelTop = middle - (label + (row.sub ? subLine : 0)) / 2;
    p.font(E.label.size * U, E.label.weight);
    p.text(row.moment.label, { x: labelLeft, y: labelTop, w: labelWidth, h: label }, labelTop + label / 2, 'left', f.ink());
    if (row.sub) {
      p.font(E.sub.size * U, E.sub.weight);
      p.text(row.sub, { x: labelLeft, y: labelTop + label, w: labelWidth, h: subLine }, labelTop + label + subLine / 2, 'left', f.ink(E.sub.alpha));
    }
    const size = E.icon * U;
    drawGlyph(ctx, env, glyphAt(design, row.hour, row.moment.hour), iconLeft + (iconWidth - size) / 2, middle - size / 2, size, f.ink());
    p.font(E.temp.size * U, E.temp.weight, E.temp.tracking);
    const temp = row.hour?.temp != null ? `${row.hour.temp}°` : '–';
    p.text(temp, { x: tempLeft, y: middle - tempLine / 2, w: tempWidth, h: tempLine }, middle, 'right', f.ink());
  }

  const noteTop = rowTop + E.note.top * U;
  const room = f.bottom - E.note.below * U - noteTop;
  const lines = Math.max(0, Math.min(E.note.maxLines, Math.floor(room / (E.note.size * U * E.note.leading))));
  if (lines) textBlock(f, design.note, { ...E.note, maxLines: lines }, noteTop);
  return p.runs;
}
