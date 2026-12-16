import { RAIN_BAR, WIND } from '@/config/automation';
import { CARD_VARIETY } from './cardLayout';
import { random } from './coverChrome';
import { fallWord, type CoverHour, type CoverSun } from './copy';
import { beginCover, textBlock, U, type CoverFrame } from './coverFrame';
import { drawCumulus, drawFogBank, FALLBACK_SUN, ribbonColor, rgb, rgba } from './coverSky';
import type { DailyCardModel } from './model';
import type { CardEnv, TextRun } from './painter';

/**
 * Layout A, "Sky ribbon": the headline, then the day's sky from 6 AM to 9 PM as one band at the foot,
 * coloured hour by hour from the sun, cloud, rain and fog. Its detail is drawn in a box the ribbon's
 * own shape (870 × 310 units), in three bands so nothing collides: the moments' figures on top, the
 * sky in the middle with clouds, what falls and the temperature line, clipped so it never reaches the
 * figures or the ground, and a ground strip with hour marks and sunrise and sunset as half suns.
 */

const R = CARD_VARIETY.ribbon;
const BOX_W = 870;
const BOX_H = 310;
const TEXT_BOTTOM = 132;
const AIR_TOP = 116;
const GROUND = 268;
const FIRST = 6;
const SPAN = 15;
const ICE: [number, number, number] = [174, 227, 255];
const WHITE = '#ffffff';

const at = (hours: CoverHour[], hour: number) => hours.find(item => item.hour === hour);
const likely = (hour: CoverHour | undefined) => (hour?.chance ?? 0) >= RAIN_BAR.likely;

function stroke(ctx: CanvasRenderingContext2D, color: string, width: number, path: () => void) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  path();
  ctx.stroke();
}

/** The ribbon's detail, in box units; returns the labels to set in card pixels afterwards. */
function drawDetail(ctx: CanvasRenderingContext2D, env: CardEnv, f: CoverFrame, sun: CoverSun) {
  const { hours, sky, moments } = f.design;
  const X = (h: number) => (h - FIRST) / SPAN * BOX_W;
  const r = random(`${sky.seed}-ribbon`);
  const cloud = sky.cloud;
  const labels: { text: string; x: number; y: number; align: 'left' | 'right'; color: string }[] = [];
  ctx.lineCap = 'round';

  // Night: stars thinned by cloud, off the practice figure, and a crescent moon in the far corner.
  const dark = X(sun.set + 0.4);
  if (cloud < 0.8 && dark < BOX_W - 60) {
    for (let i = 0; i < 30; i += 1) {
      const x = dark + r() * (BOX_W - 14 - dark);
      const y = 12 + r() * (GROUND - 30);
      const radius = 1.2 + r() * 1.8;
      const alpha = (0.35 + r() * 0.55) * (1 - cloud);
      if (x < X(moments[3].hour) + 80 && y < TEXT_BOTTOM + 6) continue;
      ctx.fillStyle = `rgb(255 255 255 / ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    const mx = BOX_W - 34;
    const my = 38;
    const mr = 13;
    ctx.fillStyle = `rgb(255 255 255 / ${0.92 - cloud * 0.5})`;
    ctx.fill(new env.Path2D(`M${mx} ${my - mr}A${mr} ${mr} 0 1 0 ${mx} ${my + mr}A${mr * 0.72} ${mr} 0 1 1 ${mx} ${my - mr}Z`));
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, AIR_TOP, BOX_W, GROUND - AIR_TOP);
  ctx.clip();
  // What falls, under the cloud base, denser where the chance is higher.
  for (const hour of hours.filter(likely)) {
    const n = Math.round((hour.chance ?? 0) / 7);
    for (let i = 0; i < n; i += 1) {
      const x = X(hour.hour) + r() * (X(hour.hour + 1) - X(hour.hour));
      const y = 206 + r() * 56;
      if (hour.fall === 'snow') {
        ctx.fillStyle = 'rgb(255 255 255 / 0.9)';
        ctx.beginPath();
        ctx.arc(x, y, 1.8 + r() * 2.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (hour.fall === 'ice') {
        const l = 10 + r() * 8;
        stroke(ctx, 'rgb(212 244 255 / 0.85)', 2.4, () => { ctx.moveTo(x, y); ctx.lineTo(x - l * 0.3, y + l); });
        if (i % 3 === 0) {
          ctx.fillStyle = 'rgb(255 255 255 / 0.9)';
          ctx.beginPath();
          ctx.arc(x - l * 0.3, y + l + 2, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (hour.fall === 'mix') {
        if (i % 2) {
          ctx.fillStyle = 'rgb(255 255 255 / 0.9)';
          ctx.beginPath();
          ctx.arc(x, y, 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          stroke(ctx, 'rgb(242 246 255 / 0.8)', 2.4, () => { ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 9); });
        }
      } else {
        const l = 12 + r() * 10;
        stroke(ctx, 'rgb(214 241 255 / 0.7)', 2.4, () => { ctx.moveTo(x, y); ctx.lineTo(x - l * 0.3, y + l); });
      }
    }
  }
  // Wind lines through the gusty hours.
  const gusty = hours.filter(hour => (hour.gust ?? 0) >= WIND.topicGustMph);
  if (gusty.length) {
    const a = X(gusty[0].hour);
    const b = Math.min(BOX_W, X(gusty.at(-1)!.hour + 1));
    for (let i = 0; i < 6; i += 1) {
      const l = 40 + r() * 50;
      const x = a + r() * Math.max(0, b - a - l);
      const y = 150 + r() * 100;
      stroke(ctx, 'rgb(255 255 255 / 0.55)', 3, () => { ctx.moveTo(x, y); ctx.quadraticCurveTo(x + l / 2, y - 9, x + l, y); });
    }
  }
  // A bolt in the middle of each run of storm hours.
  const storms = hours.filter(hour => likely(hour) && hour.fall === 'storm');
  if (storms.length) {
    const x = X((storms[0].hour + storms.at(-1)!.hour + 1) / 2);
    const bolt = new env.Path2D(`M${x + 6} 196L${x - 8} 224H${x + 2}L${x - 10} 252L${x + 14} 218H${x + 4}L${x + 14} 196Z`);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgb(255 230 128 / 0.3)';
    ctx.lineWidth = 10;
    ctx.stroke(bolt);
    ctx.fillStyle = '#fff6c8';
    ctx.fill(bolt);
  }
  // Fog banks across the foggy hours.
  const fog = hours.filter(hour => hour.fog);
  if (fog.length) {
    const a = X(fog[0].hour);
    const b = X(fog.at(-1)!.hour + 1);
    for (let i = 0; i < 5; i += 1) {
      const x = a + r() * (b - a);
      const y = 160 + r() * 95;
      const rx = (b - a) * (0.45 + r() * 0.3);
      const ry = 14 + r() * 10;
      drawFogBank(ctx, x, y, rx, ry, 0.6 + r() * 0.3);
    }
  }
  // Clouds over what falls, their bases near 210 so their tops stay under the figures.
  const stormy = hours.some(likely);
  if (cloud >= 0.3) {
    for (let i = 0, n = Math.round(1 + cloud * 4); i < n; i += 1) {
      const cx = 50 + r() * (BOX_W - 100);
      const base = 204 + r() * 12;
      const w = 105 + r() * 55;
      drawCumulus(ctx, env, r, cx, base, w, stormy, 0.75 + r() * 0.2);
    }
  }
  ctx.restore();

  // Ground: a darker strip under a faint horizon, hour marks, and the sun rising and setting on it.
  ctx.fillStyle = 'rgb(8 18 29 / 0.3)';
  ctx.fillRect(0, GROUND, BOX_W, BOX_H - GROUND);
  stroke(ctx, 'rgb(255 255 255 / 0.35)', 1.5, () => { ctx.moveTo(0, GROUND); ctx.lineTo(BOX_W, GROUND); });
  ctx.lineCap = 'butt';
  for (let h = FIRST + 1; h < FIRST + SPAN; h += 1) stroke(ctx, 'rgb(255 255 255 / 0.4)', 2, () => { ctx.moveTo(X(h), GROUND); ctx.lineTo(X(h), GROUND + 7); });
  ctx.lineCap = 'round';
  // Near the right edge (a summer sunset) the label sits on the sun's left; an event off the strip is left out.
  const halfSun = (h: number, label: string) => {
    const x = X(h);
    if (x < 0 || x > BOX_W) return;
    ctx.fillStyle = '#ffd27a';
    ctx.beginPath();
    ctx.moveTo(x - 10, GROUND);
    ctx.arc(x, GROUND, 10, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    const leftSide = x > BOX_W - 160;
    labels.push({ text: label, x: leftSide ? x - 16 : x + 16, y: GROUND + 28, align: leftSide ? 'right' : 'left', color: WHITE });
  };
  halfSun(sun.rise, `Sunrise ${sun.riseLabel.replace(/ [AP]M$/, '')}`);
  halfSun(sun.set, `Sunset ${sun.setLabel.replace(/ [AP]M$/, '')}`);

  // The temperature through the day, with a freezing mark when the day crosses 32°F.
  const known = hours.filter(hour => hour.temp != null);
  if (known.length > 1) {
    const temps = known.map(hour => hour.temp!);
    const lo = Math.min(...temps);
    const hi = Math.max(...temps);
    const tY = (t: number) => 246 - (hi === lo ? 0.5 : (t - lo) / (hi - lo)) * 62;
    const pts = known.map(hour => [X(hour.hour), tY(hour.temp!)] as const);
    const path = () => {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) {
        const [x0, y0] = pts[i - 1];
        const [x1, y1] = pts[i];
        const cx = (x0 + x1) / 2;
        ctx.bezierCurveTo(cx, y0, cx, y1, x1, y1);
      }
    };
    let lineColor: string | CanvasGradient = WHITE;
    if (lo < 32 && hi > 32) {
      const y32 = tY(32);
      const gradient = ctx.createLinearGradient(0, 0, 0, BOX_H);
      gradient.addColorStop(y32 / BOX_H, WHITE);
      gradient.addColorStop(Math.min(1, y32 / BOX_H + 1e-4), rgb(ICE));
      lineColor = gradient;
      ctx.save();
      ctx.setLineDash([6, 7]);
      ctx.lineCap = 'butt';
      stroke(ctx, rgba(ICE, 0.75), 2, () => { ctx.moveTo(0, y32); ctx.lineTo(BOX_W, y32); });
      ctx.restore();
      labels.push({ text: '32°', x: BOX_W - 12, y: y32 - 8, align: 'right', color: rgb(ICE) });
    } else if (hi <= 32) {
      lineColor = rgb(ICE);
    }
    stroke(ctx, 'rgb(8 18 29 / 0.22)', 9, path);
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    path();
    ctx.stroke();
    // Each moment's figure joins its dot with a short dotted guide.
    for (const moment of ribbonMoments(f)) {
      const temp = at(hours, moment.hour)?.temp;
      if (temp == null) continue;
      const x = X(moment.hour);
      const y = tY(temp);
      ctx.save();
      ctx.setLineDash([2, 5]);
      stroke(ctx, 'rgb(255 255 255 / 0.55)', 1.5, () => { ctx.moveTo(x, TEXT_BOTTOM); ctx.lineTo(x, y - 10); });
      ctx.restore();
      ctx.fillStyle = WHITE;
      ctx.strokeStyle = 'rgb(8 18 29 / 0.3)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  return labels;
}

/** Walk in, lunch and practice (or their plain-day moments). */
const ribbonMoments = (f: CoverFrame) => [f.design.moments[0], f.design.moments[1], f.design.moments[3]];

export function drawRibbonCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const f = beginCover(ctx, model, env);
  const { p, design } = f;
  const sun = design.sun ?? FALLBACK_SUN;
  textBlock(f, design.head, R.head, f.top + R.head.top * U);

  const hoursHeight = R.hours.size * U * CARD_VARIETY.leading;
  const hoursTop = f.bottom - R.hours.below * U - hoursHeight;
  const height = R.height * U;
  const top = hoursTop - R.hours.gap * U - height;
  const left = f.left;
  const width = f.width;
  const k = width / BOX_W;

  ctx.save();
  p.roundedRect(left, top, width, height, R.radius * U);
  ctx.clip();
  ctx.fillStyle = f.ink(R.wash);
  ctx.fillRect(left, top, width, height);
  const fill = ctx.createLinearGradient(left, 0, left + width, 0);
  for (let h = FIRST; h <= FIRST + SPAN; h += 0.5) fill.addColorStop((h - FIRST) / SPAN, rgb(ribbonColor(design.hours, sun, design.sky.cloud, h)));
  ctx.fillStyle = fill;
  ctx.fillRect(left, top, width, height);
  ctx.translate(left, top);
  ctx.scale(k, k);
  const labels = drawDetail(ctx, env, f, sun);
  ctx.restore();
  // A thin light edge so the band reads as one object on any sky.
  ctx.save();
  ctx.lineWidth = R.edge * U;
  ctx.strokeStyle = 'rgb(255 255 255 / 0.2)';
  p.roundedRect(left + R.edge * U / 2, top + R.edge * U / 2, width - R.edge * U, height - R.edge * U, R.radius * U - R.edge * U / 2);
  ctx.stroke();
  ctx.restore();

  const labelSize = 20 * k;
  p.font(labelSize, 600);
  for (const label of labels) {
    const x = left + label.x * k;
    const y = top + label.y * k;
    const w = ctx.measureText(label.text).width + 1;
    const boxLeft = label.align === 'right' ? x - w : x;
    p.text(label.text, { x: boxLeft, y: y - labelSize, w, h: labelSize * 1.3 }, y, label.align === 'right' ? 'right' : 'left', label.color, 'alphabetic');
  }

  // Each moment: temperature, name and condition as one block, centred on its dot.
  const t = R.tick;
  ctx.save();
  ctx.shadowColor = `rgb(0 0 0 / ${t.shadow.alpha})`;
  ctx.shadowOffsetY = t.shadow.y * U;
  ctx.shadowBlur = t.shadow.blur * U;
  for (const moment of ribbonMoments(f)) {
    const hour = at(design.hours, moment.hour);
    const x = left + (moment.hour - FIRST) / SPAN * width;
    const chance = hour?.chance ?? 0;
    const sub = design.sky.windy && hour?.gust != null ? `gusts ${hour.gust} mph`
      : chance >= RAIN_BAR.faint && hour ? `${chance}% ${fallWord(hour.fall)}` : '';
    let y = top + t.top * U;
    const lines: [string, number, number, number, number][] = [
      [hour?.temp != null ? `${hour.temp}°` : '–', t.temp.size, t.temp.weight, t.temp.leading, 0],
      [moment.label, t.label.size, t.label.weight, CARD_VARIETY.leading, t.label.gap],
      ...(sub ? [[sub, t.sub.size, t.sub.weight, CARD_VARIETY.leading, t.sub.gap] as [string, number, number, number, number]] : []),
    ];
    lines.forEach(([text, size, weight, leading, gap], index) => {
      y += gap * U;
      const px = size * U;
      p.font(px, weight, index === 0 ? t.temp.tracking : 0);
      const w = ctx.measureText(text).width + 1;
      const lineHeight = px * leading;
      const boxLeft = Math.max(left, Math.min(left + width - w, x - w / 2));
      p.text(text, { x: boxLeft, y, w, h: lineHeight }, y + lineHeight / 2, 'center', index === 2 ? `rgb(255 255 255 / ${t.sub.alpha})` : WHITE);
      y += lineHeight;
    });
  }
  ctx.restore();

  // 6 AM, noon and 9 PM under the band, at its ends and middle.
  p.font(R.hours.size * U, 400);
  const middle = hoursTop + hoursHeight / 2;
  const color = f.ink(R.hours.alpha);
  const third = width / 3;
  p.text('6 AM', { x: left, y: hoursTop, w: third, h: hoursHeight }, middle, 'left', color);
  p.text('Noon', { x: left + third, y: hoursTop, w: third, h: hoursHeight }, middle, 'center', color);
  p.text('9 PM', { x: left + third * 2, y: hoursTop, w: third, h: hoursHeight }, middle, 'right', color);
  return p.runs;
}
