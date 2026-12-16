import { RAIN_BAR } from '@/config/automation';
import { CARD_VARIETY } from './cardLayout';
import { beginCover, blockHeight, textBlock, U } from './coverFrame';
import { PRECIP_COLORS, rgba, tempRgb } from './coverSky';
import type { DailyCardModel } from './model';
import type { CardEnv, TextRun } from './painter';

/**
 * Layout C, "Day dial": the day as a half dial, 6 AM to 9 PM, one segment an hour. On a wet day the
 * likely hours take what falls' colour and thicken with the chance; on a gusty day the segments
 * brighten and thicken with the gust; otherwise they carry the temperature, foggy hours grey. Drawn in
 * a design box 1000 units wide, from -40, with the run, gust or high in its centre.
 */

const C = CARD_VARIETY.dial;
const VIEW = { width: 1000, top: -40, height: 560 };
const CX = 500;
const CY = 470;
const RADIUS = 400;
const FIRST = 6;
const SLOTS = 16;
const FOG: [number, number, number] = [230, 234, 238];
/** The centre figure's widest, in units: inside the ticks at its baseline. */
const CENTRE_ROOM = 560;

export function drawDialCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const f = beginCover(ctx, model, env);
  const { p, design } = f;
  const { dial, hours } = design;
  const k = f.width / VIEW.width;
  const top = f.top + C.top * U;
  const X = (x: number) => f.left + x * k;
  const Y = (y: number) => top + (y - VIEW.top) * k;
  const angle = (h: number) => Math.PI * (1 - (h - FIRST) / SLOTS);
  const ink = f.colors.ink;

  ctx.save();
  ctx.lineCap = 'butt';
  for (const hour of hours) {
    const a0 = angle(hour.hour) - 0.012;
    const a1 = angle(hour.hour + 1) + 0.012;
    let color: readonly number[] = ink;
    let alpha = 1;
    let width = 54;
    if (dial.mode === 'wet') {
      const chance = hour.chance ?? 0;
      const likely = chance >= RAIN_BAR.likely;
      color = likely ? PRECIP_COLORS[hour.fall] : ink;
      alpha = likely ? 0.45 + chance / 200 : 0.16;
      if (likely) width = 54 + chance / 4;
    } else if (dial.mode === 'wind') {
      const gust = hour.gust ?? 0;
      alpha = gust >= 30 ? 0.95 : 0.12 + gust / 80;
      width = 30 + gust * 1.2;
    } else if (hour.fog) {
      color = FOG;
      alpha = 0.9;
    } else if (hour.temp != null) {
      color = tempRgb(hour.temp);
    } else {
      alpha = 0.16;
    }
    ctx.strokeStyle = rgba(color, Math.min(1, alpha));
    ctx.lineWidth = width * k;
    ctx.beginPath();
    ctx.arc(X(CX), Y(CY), RADIUS * k, -a0, -a1, false);
    ctx.stroke();
  }
  ctx.restore();

  // Hour ticks inside the ring.
  const tickSize = 30 * k;
  p.font(tickSize, 400);
  for (const [h, label] of [[6, '6a'], [9, '9a'], [12, '12p'], [15, '3p'], [18, '6p'], [21.6, '9p']] as const) {
    const a = angle(h);
    const x = X(CX + Math.cos(a) * (RADIUS - 70));
    const y = Y(CY - Math.sin(a) * (RADIUS - 70));
    const w = ctx.measureText(label).width + 1;
    p.text(label, { x: Math.max(f.left, x - w / 2), y: y - tickSize * 0.65, w, h: tickSize * 1.3 }, y, 'center', f.ink(0.7));
  }
  // The centre figure and its caption, on their baselines.
  // Set at 150 units, smaller when it would reach the ring ("Noon–7p").
  p.font(150 * k, 800, -6 / 150);
  const centreSize = 150 * k * Math.min(1, (CENTRE_ROOM * k) / ctx.measureText(dial.centre).width);
  p.font(centreSize, 800, -6 / 150);
  const centreY = Y(380);
  p.text(dial.centre, { x: X(100), y: centreY - centreSize, w: 800 * k, h: centreSize * 1.2 }, centreY, 'center', f.ink(), 'alphabetic');
  const captionSize = 34 * k;
  p.font(captionSize, 400);
  const captionY = Y(448);
  p.text(dial.caption, { x: X(60), y: captionY - captionSize, w: 880 * k, h: captionSize * 1.3 }, captionY, 'center', f.ink(0.78), 'alphabetic');

  const headTop = Y(VIEW.top + VIEW.height) + C.head.top * U;
  const room = f.bottom - headTop;
  const headHeight = blockHeight(f, design.head, C.head);
  const adviceLines = Math.max(0, Math.min(C.advice.maxLines, Math.floor((room - headHeight - C.advice.top * U) / (C.advice.size * U * C.advice.leading))));
  const after = textBlock(f, design.head, C.head, headTop);
  if (adviceLines > 0) textBlock(f, design.advice, { ...C.advice, maxLines: adviceLines }, after + C.advice.top * U);
  return p.runs;
}
