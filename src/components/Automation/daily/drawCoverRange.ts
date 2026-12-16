import { CARD_VARIETY } from './cardLayout';
import { beginCover, blockHeight, textBlock, U } from './coverFrame';
import { rgb, tempRgb } from './coverSky';
import type { DailyCardModel } from './model';
import type { CardEnv, TextRun } from './painter';

/**
 * Layout B, "Range": the high and low set huge, then today's range as a bar in the temperature
 * colours against yesterday's and tomorrow's in plain ink, on one scale in tens of degrees at least
 * 40° wide, so June and January both sit on it. The headline and the advice under it.
 */

const B = CARD_VARIETY.range;

export function drawRangeCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const f = beginCover(ctx, model, env);
  const { p, design } = f;
  const temps = design.hours.map(hour => hour.temp).filter((value): value is number => value != null);
  const high = design.high ?? (temps.length ? Math.max(...temps) : null);
  const low = design.low ?? (temps.length ? Math.min(...temps) : null);

  // The figures share a baseline: the low sits on the high's.
  const highSize = B.high.size * U;
  const lineHeight = highSize * B.high.leading;
  let y = f.top + B.top * U;
  const baseline = y + lineHeight / 2 + highSize * 0.36;
  p.font(highSize, B.high.weight, B.high.tracking);
  const highText = high != null ? `${high}°` : '–';
  const highWidth = ctx.measureText(highText).width + 1;
  p.text(highText, { x: f.left, y: y - highSize * 0.2, w: highWidth, h: highSize * 1.1 }, baseline, 'left', f.ink(), 'alphabetic');
  if (low != null) {
    p.font(B.low.size * U, B.low.weight, B.low.tracking);
    const lowLeft = f.left + highWidth + B.low.gap * U;
    p.text(`${low}°`, { x: lowLeft, y: baseline - B.low.size * U, w: f.left + f.width - lowLeft, h: B.low.size * U * 1.2 }, baseline, 'left', f.ink(B.low.alpha), 'alphabetic');
  }
  y += lineHeight;

  // The scale: tens of degrees around the three days, at least 40° wide.
  const s = B.scale;
  const rows: { label: string; range: [number, number]; today: boolean }[] = [];
  if (design.range.yesterday) rows.push({ label: 'Yesterday', range: design.range.yesterday, today: false });
  if (high != null && low != null) rows.push({ label: 'Today', range: [low, high], today: true });
  if (design.range.tomorrow) rows.push({ label: 'Tomorrow', range: design.range.tomorrow, today: false });
  y += s.top * U;
  if (rows.length) {
    const all = rows.flatMap(row => row.range);
    const min = Math.floor((Math.min(...all) - 2) / 10) * 10;
    const max = Math.max(min + 40, Math.ceil((Math.max(...all) + 2) / 10) * 10);
    const trackLeft = f.left + (s.label + s.labelGap) * U;
    const trackWidth = f.left + f.width - trackLeft;
    const xAt = (t: number) => trackLeft + (t - min) / (max - min) * trackWidth;
    for (const row of rows) {
      const style = row.today ? B.today : B.row;
      const track = (row.today ? s.todayTrack : s.track) * U;
      const textHeight = style.size * U * CARD_VARIETY.leading;
      const height = Math.max(track, textHeight);
      const middle = y + height / 2;
      p.font(style.size * U, style.weight);
      p.text(row.label, { x: f.left, y, w: s.label * U, h: height }, middle, 'left', f.ink());
      ctx.fillStyle = f.ink(s.trackAlpha);
      p.roundedRect(trackLeft, middle - track / 2, trackWidth, track, track / 2);
      ctx.fill();
      const [a, b] = row.range;
      const x0 = xAt(a);
      const x1 = xAt(b);
      if (row.today) {
        const gradient = ctx.createLinearGradient(x0, 0, x1, 0);
        gradient.addColorStop(0, rgb(tempRgb(a)));
        gradient.addColorStop(1, rgb(tempRgb(b)));
        ctx.fillStyle = gradient;
      } else {
        ctx.fillStyle = f.ink(s.otherAlpha);
      }
      p.roundedRect(x0, middle - track / 2, Math.max(track, x1 - x0), track, track / 2);
      ctx.fill();
      if (row.today) {
        const e = B.end;
        p.font(e.size * U, e.weight);
        const inset = e.inset * U;
        const lowText = `${a}°`;
        const highTextEnd = `${b}°`;
        const lw = ctx.measureText(lowText).width + 1;
        const hw = ctx.measureText(highTextEnd).width + 1;
        if (x1 - x0 > lw + hw + inset * 3) {
          p.text(lowText, { x: x0 + inset, y: middle - track / 2, w: lw, h: track }, middle, 'left', '#ffffff');
          p.text(highTextEnd, { x: x1 - inset - hw, y: middle - track / 2, w: hw, h: track }, middle, 'right', '#ffffff');
        }
      }
      y += height + s.gap * U;
    }
    // The axis: labels spread from the track's start to its end.
    const axisHeight = B.axis.size * U * CARD_VARIETY.leading;
    p.font(B.axis.size * U, 400);
    const steps: number[] = [];
    for (let t = min; t <= max; t += 10) steps.push(t);
    const widths = steps.map(t => ctx.measureText(`${t}°`).width + 1);
    const free = trackWidth - widths.reduce((sum, w) => sum + w, 0);
    let x = trackLeft;
    steps.forEach((t, index) => {
      p.text(`${t}°`, { x, y, w: widths[index], h: axisHeight }, y + axisHeight / 2, 'left', f.ink(B.axis.alpha));
      x += widths[index] + (steps.length > 1 ? free / (steps.length - 1) : 0);
    });
    y += axisHeight;
  }

  // The headline and advice, kept clear of the footer.
  const headTop = y + B.head.top * U;
  const room = f.bottom - headTop;
  const headHeight = blockHeight(f, design.head, B.head);
  const advice = { ...B.advice, maxLines: Math.max(0, Math.min(B.advice.maxLines, Math.floor((room - headHeight - B.advice.top * U) / (B.advice.size * U * B.advice.leading)))) };
  const after = textBlock(f, design.head, B.head, headTop);
  if (advice.maxLines > 0) textBlock(f, design.advice, advice, after + B.advice.top * U);
  return p.runs;
}
