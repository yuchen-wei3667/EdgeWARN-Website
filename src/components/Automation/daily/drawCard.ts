import { temperatureColor } from '@/components/Dashboard/daily-forecast/chart-config';
import { drawCloudLayer } from '@/components/Dashboard/horizon/clouds';
import { drawGroundLayer } from '@/components/Dashboard/horizon/ground';
import { buildScene } from '@/components/Dashboard/horizon/scene';
import { drawSkyLayer } from '@/components/Dashboard/horizon/sky';
import { cardTheme } from '@/components/Dashboard/horizon/theme';
import { RAIN_BAR, STRIP_HOURS } from '@/config/automation';
import { CARD_COLORS, CARD_LAYOUT, FOLLOW_TEXT } from './cardLayout';
import { hourLabel } from './copy';
import { windArrowRotation } from '@/components/Dashboard/utils/wind-arrow';
import { CATEGORY_ICONS } from './icons';
import type { DayBand } from '@/config/automation';
import type { DailyCardModel, StripPart } from './model';
import { Painter, lineBox, type CardEnv, type TextRun } from './painter';
import { fitLine, wrapBalanced, wrapClamped } from './textLayout';

/**
 * Draws the 1080×1920 Instagram story ("The verdict") with Canvas 2D. The feed post is
 * `drawCover.ts`.
 */

const L = CARD_LAYOUT;
const C = CARD_COLORS;
const SCROLL_TEXT = 'Swipe for games/events';
const SLOTS = STRIP_HOURS.last - STRIP_HOURS.first + 1;

/** One hue, more opaque as the chance rises; a dry hour is a faint stub. */
function barColor(chance: number): string {
  if (chance < RAIN_BAR.faint) return C.dry;
  const { min, max } = C.rainAlpha;
  const alpha = min + (max - min) * (chance - RAIN_BAR.faint) / (100 - RAIN_BAR.faint);
  return `rgb(${C.rainRgb} / ${alpha.toFixed(2)})`;
}

function drawBackdrop(model: DailyCardModel, env: CardEnv, height: number): CanvasImageSource {
  const { canvas, ctx } = env.createCanvas(L.width, height);
  const scene = buildScene(model.sky);
  const theme = cardTheme(scene.category);
  drawSkyLayer(ctx, L.width, height, scene, theme);
  drawCloudLayer(ctx, L.width, L.width, height, 1, scene, theme, env.createCanvas);
  drawGroundLayer(ctx, L.width, height, scene, theme);
  const scrim = ctx.createLinearGradient(0, 0, 0, height);
  for (const stop of C.scrim) scrim.addColorStop(stop.at, stop.color);
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, L.width, height);
  return canvas;
}

/**
 * The date and place on the left, today's high and low on the right. The date's capitals and the
 * high's figures start on the same line (`top`); the low sits on the high's baseline. Returns the row's bottom.
 */
function drawTopRow(p: Painter, model: DailyCardModel, left: number, width: number, top: number): number {
  const { ctx } = p;
  const t = L.top;
  const right = left + width;
  const half = width / 2;

  p.font(t.high.size, t.high.weight, t.high.tracking);
  const high = model.high == null ? '–' : `${Math.round(model.high)}°`;
  const highBaseline = top + ctx.measureText('0').actualBoundingBoxAscent;
  const highBottom = highBaseline + t.high.size * 0.25;
  const rowBox = (x: number, w: number) => ({ x, y: top, w, h: highBottom - top });

  p.font(t.low.size, t.low.weight);
  const low = model.low == null ? '' : `low ${Math.round(model.low)}°`;
  const lowWidth = low ? p.text(low, rowBox(right - half, half), highBaseline, 'right', C.inkSoft, 'alphabetic') : 0;
  p.font(t.high.size, t.high.weight, t.high.tracking);
  const lowRoom = lowWidth + (low ? t.low.gap : 0);
  p.text(high, rowBox(right - half, half - lowRoom), highBaseline, 'right', C.ink, 'alphabetic');

  p.font(t.date.size, t.date.weight);
  const dateBaseline = top + ctx.measureText('F').actualBoundingBoxAscent;
  p.font(t.place.size, t.place.weight);
  const placeBaseline = dateBaseline + t.place.gap + ctx.measureText(model.place).actualBoundingBoxAscent + t.place.size * 0.2;
  // The logo spans the two lines, from the date's capitals to the place's descenders.
  const placeBottom = placeBaseline + ctx.measureText('g').actualBoundingBoxDescent;
  const logoSize = placeBottom - top;
  let textLeft = left;
  if (p.env.logo) {
    ctx.save();
    p.roundedRect(left, top, logoSize, logoSize, logoSize * L.logo.radius);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(p.env.logo, left, top, logoSize, logoSize);
    ctx.restore();
    textLeft += logoSize + L.logo.gap;
  }
  const textWidth = half - (textLeft - left);

  p.font(t.date.size, t.date.weight);
  p.text(model.dateLabel, { x: textLeft, y: top, w: textWidth, h: dateBaseline - top + t.date.size * 0.25 }, dateBaseline, 'left', C.ink, 'alphabetic');
  p.font(t.place.size, t.place.weight);
  p.text(model.place, { x: textLeft, y: dateBaseline, w: textWidth, h: placeBaseline - dateBaseline + t.place.size }, placeBaseline, 'left', C.inkSoft, 'alphabetic');
  return Math.max(highBottom, placeBaseline + t.place.size * 0.25);
}

function drawChip(p: Painter, text: string, left: number, width: number, top: number): number {
  const c = L.chip;
  p.font(c.size, c.weight);
  const textMax = width - c.padX * 2 - c.icon - c.iconGap;
  const fitted = fitLine(p.ctx, text, textMax);
  const chipWidth = c.padX * 2 + c.icon + c.iconGap + p.ctx.measureText(fitted).width;
  p.roundedRect(left, top, chipWidth, c.height, c.height / 2);
  p.ctx.fillStyle = C.stormWash;
  p.ctx.fill();
  p.ctx.lineWidth = L.edgeWidth;
  p.ctx.strokeStyle = C.stormEdge;
  p.ctx.stroke();
  p.icon('bolt', left + c.padX, top + (c.height - c.icon) / 2, c.icon, C.storm);
  const textLeft = left + c.padX + c.icon + c.iconGap;
  p.text(fitted, { x: textLeft, y: top, w: textMax, h: c.height }, top + c.height / 2, 'left', C.storm);
  return top + c.height;
}

interface VerdictLayout { size: number; lines: string[]; subLines: string[]; adviceLines: string[]; height: number }

/**
 * The verdict at the largest size that fits in `space`, then the advice (what to wear and bring), then as
 * much of the sub line as is left between them. The advice is placed before the sub so a long sub never
 * pushes it off the card. Measures only.
 */
function layoutVerdict(p: Painter, model: DailyCardModel, width: number, space: number): VerdictLayout {
  const v = L.verdict;
  const s = L.sub;
  const a = L.advice;
  let size: number = v.sizes[v.sizes.length - 1];
  let lines: string[] | null = null;
  for (const candidate of v.sizes) {
    p.font(candidate, v.weight, v.tracking);
    const wrapped = wrapBalanced(p.ctx, model.verdict, width, v.maxLines);
    if (wrapped && wrapped.length * candidate * v.leading <= space) {
      size = candidate;
      lines = wrapped;
      break;
    }
  }
  if (!lines) {
    p.font(size, v.weight, v.tracking);
    lines = wrapClamped(p.ctx, model.verdict, width, Math.max(1, Math.min(v.maxLines, Math.floor(space / (size * v.leading)))));
  }
  // A dash never starts a line: it moves to the end of the one before.
  p.font(size, v.weight, v.tracking);
  const fixed: string[] = [];
  for (const line of lines) {
    const prev = fixed[fixed.length - 1];
    if (prev && /^[—–] /.test(line) && p.ctx.measureText(`${prev} ${line[0]}`).width <= width) {
      fixed[fixed.length - 1] = `${prev} ${line[0]}`;
      fixed.push(line.slice(2));
    } else fixed.push(line);
  }
  lines = fixed;
  const verdictHeight = lines.length * size * v.leading;
  const adviceLineHeight = a.size * a.leading;
  const subLineHeight = s.size * s.leading;

  p.font(a.size, a.weight);
  const adviceRoom = Math.min(a.maxLines, Math.floor((space - verdictHeight - s.gap) / adviceLineHeight));
  const adviceLines = model.advice && adviceRoom > 0 ? wrapClamped(p.ctx, model.advice, width, adviceRoom) : [];
  const adviceHeight = adviceLines.length * adviceLineHeight;

  p.font(s.size, s.weight);
  const subLines: string[] = [];
  const subHeight = subLines.length * subLineHeight;

  // verdict, gap, sub, gap, advice; the advice takes the verdict's gap when there is no sub.
  let height = verdictHeight;
  if (subHeight) height += s.gap + subHeight;
  if (adviceHeight) height += (subHeight ? a.gap : s.gap) + adviceHeight;
  return { size, lines, subLines, adviceLines, height };
}

function drawVerdict(p: Painter, layout: VerdictLayout, left: number, width: number, top: number) {
  const v = L.verdict;
  const s = L.sub;
  const a = L.advice;
  const lineHeight = layout.size * v.leading;
  p.font(layout.size, v.weight, v.tracking);
  layout.lines.forEach((line, index) => {
    const lineTop = top + index * lineHeight;
    p.text(line, { x: left, y: lineTop, w: width, h: lineHeight }, lineTop + lineHeight / 2, 'left', C.ink);
  });
  const subTop = top + layout.lines.length * lineHeight + s.gap;
  const subLineHeight = s.size * s.leading;
  p.font(s.size, s.weight);
  layout.subLines.forEach((line, index) => {
    const lineTop = subTop + index * subLineHeight;
    p.text(line, { x: left, y: lineTop, w: width, h: subLineHeight }, lineTop + subLineHeight / 2, 'left', C.inkSoft);
  });
  const adviceTop = layout.subLines.length ? subTop + layout.subLines.length * subLineHeight + a.gap : subTop;
  const adviceLineHeight = a.size * a.leading;
  p.font(a.size, a.weight);
  layout.adviceLines.forEach((line, index) => {
    const lineTop = adviceTop + index * adviceLineHeight;
    p.text(line, { x: left, y: lineTop, w: width, h: adviceLineHeight }, lineTop + adviceLineHeight / 2, 'left', C.inkSoft);
  });
}

/** The strip's height around bars of the given height; a wind strip has a row of arrows under its bars. */
function stripHeight(bars: number, hasBands: boolean, hasArrows = false): number {
  const s = L.strip;
  return s.padTop + lineBox(s.head.size) + s.headGap + bars
    + (hasArrows ? s.wind.arrowGap + s.wind.arrow : 0)
    + (hasBands ? s.bracket.gap + s.bracket.tick + s.label.gap + lineBox(s.label.size) : 0)
    + s.tick.gap + lineBox(s.tick.size) + s.padBottom;
}

/** One hue, more opaque as the wind rises toward the strip's scale. */
function windColor(wind: number, scaleMph: number): string {
  const { min, max } = C.windAlpha;
  return `rgb(${C.windRgb} / ${(min + (max - min) * Math.min(1, wind / scaleMph)).toFixed(2)})`;
}

function drawStrip(p: Painter, backdrop: CanvasImageSource, model: DailyCardModel, part: StripPart, bands: readonly DayBand[], left: number, width: number, top: number, bars: number) {
  const s = L.strip;
  const { ctx } = p;
  const arrows = part.kind === 'wind';
  p.glass(backdrop, left, top, width, stripHeight(bars, bands.length > 0, arrows));
  const inner = { x: left + s.padSide, w: width - s.padSide * 2 };
  const half = inner.w / 2;

  const headHeight = lineBox(s.head.size);
  const headMiddle = top + s.padTop + headHeight / 2;
  p.font(s.head.size, s.head.noteWeight);
  const noteWidth = ctx.measureText(part.note).width;
  p.text(part.note, { x: inner.x + half, y: top + s.padTop, w: half, h: headHeight }, headMiddle, 'right', C.inkSoft);
  p.font(s.head.size, s.head.weight);
  p.text(part.title, { x: inner.x, y: top + s.padTop, w: inner.w - Math.min(noteWidth, half) - s.headGap, h: headHeight }, headMiddle, 'left', C.ink);

  const barsTop = top + s.padTop + headHeight + s.headGap;
  const barsBottom = barsTop + bars;
  // A full bar leaves room for its bolt or its value.
  const valueHeight = lineBox(s.temp.value.size);
  const scale = bars - Math.max(s.bolt.size, valueHeight) - s.bolt.gap;
  const slot = inner.w / SLOTS;
  const xAt = (minute: number) => Math.min(inner.x + inner.w, Math.max(inner.x, inner.x + (minute / 60 - STRIP_HOURS.first) * slot));

  const temps = model.strip.hours.map(hour => hour.temp).filter((temp): temp is number => temp != null);
  const floor = Math.min(...temps) - s.temp.floorF;
  const span = Math.max(1, Math.max(...temps) - floor);

  const gusts = model.strip.hours.map(hour => Math.max(hour.gust ?? 0, hour.wind ?? 0));
  const windScale = Math.max(s.wind.scaleMph, ...gusts);

  // Hours already past (or with no forecast) are left empty.
  model.strip.hours.forEach((hour, index) => {
    const x = inner.x + index * slot + s.columnGap / 2;
    const w = slot - s.columnGap;
    if (part.kind === 'wind') {
      if (hour.wind == null) return;
      const past = hour.hour < model.strip.nowHour;
      const h = Math.max(s.stubHeight, (hour.wind / windScale) * scale);
      p.roundedRect(x, barsBottom - h, w, h, Math.min(s.barRadius, h / 2));
      ctx.globalAlpha = past ? s.pastAlpha : 1;
      ctx.fillStyle = windColor(hour.wind, windScale);
      ctx.fill();
      // A gust that tops the wind is a cap above the bar; the figure rides above whichever is higher.
      const gustHeight = hour.gust != null && hour.gust > hour.wind ? (hour.gust / windScale) * scale : h;
      if (gustHeight > h) {
        ctx.fillStyle = C.ink;
        p.roundedRect(x, barsBottom - gustHeight, w, s.wind.gustCap, s.wind.gustCap / 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (index % s.tickEvery !== 0) return;
      const valueTop = barsBottom - Math.max(h, gustHeight) - s.bolt.gap - valueHeight;
      p.font(s.temp.value.size, s.temp.value.weight);
      p.text(`${hour.wind}`, { x: inner.x + index * slot, y: valueTop, w: slot, h: valueHeight }, valueTop + valueHeight / 2, 'center', past ? C.inkFaint : C.ink);
      return;
    }
    if (part.kind === 'temperature') {
      if (hour.temp == null) return;
      const h = s.stubHeight + ((hour.temp - floor) / span) * (scale - s.stubHeight);
      p.roundedRect(x, barsBottom - h, w, h, Math.min(s.barRadius, h / 2));
      ctx.fillStyle = temperatureColor(hour.temp, '°F');
      ctx.fill();
      if (index % s.tickEvery !== 0) return;
      const valueTop = barsBottom - h - s.bolt.gap - valueHeight;
      p.font(s.temp.value.size, s.temp.value.weight);
      p.text(`${hour.temp}°`, { x: inner.x + index * slot, y: valueTop, w: slot, h: valueHeight }, valueTop + valueHeight / 2, 'center', C.ink);
      return;
    }
    if (hour.tone === 'missing' || hour.chance == null) return;
    const past = hour.hour < model.strip.nowHour;
    const h = Math.max(s.stubHeight, (hour.chance / 100) * scale);
    p.roundedRect(x, barsBottom - h, w, h, Math.min(s.barRadius, h / 2));
    ctx.globalAlpha = past ? s.pastAlpha : 1;
    ctx.fillStyle = barColor(hour.chance);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (hour.tone === 'storm' && !past) p.icon('bolt', x + (w - s.bolt.size) / 2, barsBottom - h - s.bolt.gap - s.bolt.size, s.bolt.size, C.ink);
  });

  // Wind arrows under the bars point where the air is going; a dead calm hour has none.
  const arrowsBottom = arrows ? barsBottom + s.wind.arrowGap + s.wind.arrow : barsBottom;
  if (arrows) {
    model.strip.hours.forEach((hour, index) => {
      const rotation = windArrowRotation(hour.windFrom, hour.wind);
      if (rotation == null) return;
      const past = hour.hour < model.strip.nowHour;
      p.arrow(inner.x + (index + 0.5) * slot, barsBottom + s.wind.arrowGap + s.wind.arrow / 2, s.wind.arrow, rotation, past ? C.inkFaint : C.inkSoft);
    });
  }

  // Each band is a bracket under the bars, its name centred under it.
  const b = s.bracket;
  const bracketTop = arrowsBottom + b.gap;
  ctx.lineWidth = b.width;
  ctx.lineCap = 'round';
  for (const band of bands) {
    const x0 = xAt(band.from) + b.inset;
    const x1 = xAt(band.to) - b.inset;
    if (x1 - x0 <= 0) continue;
    ctx.strokeStyle = band.emphasis ? C.inkSoft : C.inkFaint;
    ctx.beginPath();
    ctx.moveTo(x0, bracketTop);
    ctx.lineTo(x0, bracketTop + b.tick);
    ctx.lineTo(x1, bracketTop + b.tick);
    ctx.lineTo(x1, bracketTop);
    ctx.stroke();
  }

  // Band names: each gets the room up to halfway to its neighbours' centres.
  const labelTop = bracketTop + b.tick + s.label.gap;
  const labelHeight = lineBox(s.label.size);
  const centres = bands.map(band => (xAt(band.from) + xAt(band.to)) / 2);
  p.font(s.label.size, s.label.weight);
  bands.forEach((band, index) => {
    const from = index === 0 ? inner.x : (centres[index - 1] + centres[index]) / 2;
    const to = index === centres.length - 1 ? inner.x + inner.w : (centres[index] + centres[index + 1]) / 2;
    const textWidth = Math.min(ctx.measureText(band.label).width, to - from);
    const x = Math.min(to - textWidth, Math.max(from, centres[index] - textWidth / 2));
    p.text(band.label, { x, y: labelTop, w: to - x, h: labelHeight }, labelTop + labelHeight / 2, 'left', band.emphasis ? C.ink : C.inkSoft);
  });

  const tickTop = (bands.length ? labelTop + labelHeight : arrowsBottom) + s.tick.gap;
  const tickHeight = lineBox(s.tick.size);
  p.font(s.tick.size, s.tick.weight);
  model.strip.hours.forEach((hour, index) => {
    if (index % s.tickEvery !== 0) return;
    const centre = inner.x + (index + 0.5) * slot;
    const from = Math.max(inner.x, centre - slot * s.tickEvery / 2);
    const to = Math.min(inner.x + inner.w, centre + slot * s.tickEvery / 2);
    const halfRoom = Math.min(centre - from, to - centre);
    p.text(hourLabel(hour.hour), { x: centre - halfRoom, y: tickTop, w: halfRoom * 2, h: tickHeight }, tickTop + tickHeight / 2, 'center', C.inkFaint);
  });
}

/** The follow promo, centred. */
function drawFooter(p: Painter, left: number, width: number, top: number) {
  const f = L.footer;
  const height = lineBox(f.size);
  p.font(f.size, f.weight);
  p.text(FOLLOW_TEXT, { x: left, y: top, w: width, h: height }, top + height / 2, 'center', C.inkSoft);
}

/** One strip to draw: its heading, and the schedule bands under its bars (the story's wind strip has none). */
interface StripSpec { part: StripPart; bands: readonly DayBand[] }

/** The rain or temperature strip, then the wind strip under it. */
function stripsFor(model: DailyCardModel): StripSpec[] {
  return [{ part: model.strip, bands: model.strip.bands }, { part: model.story.wind, bands: [] }];
}

/** Today's sun on an arc from sunrise to sunset, with the sun where it stands at `now` (none at night). */
function drawSunArc(p: Painter, sun: NonNullable<DailyCardModel['story']['sun']>, now: number, left: number, width: number, top: number) {
  const k = L.sky;
  const { ctx } = p;
  const rx = width / 2 - k.arc.inset;
  const cx = left + width / 2;
  const labelHeight = lineBox(k.label.size);
  const timeHeight = lineBox(k.time.size);
  const baseline = top + k.arc.dotRing + k.arc.height;
  const progress = (now - sun.sunrise) / (sun.sunset - sun.sunrise);

  // The horizon, running a little past both ends of the arc.
  ctx.lineCap = 'round';
  ctx.lineWidth = k.horizon.width;
  ctx.strokeStyle = C.inkFaint;
  ctx.beginPath();
  ctx.moveTo(left, baseline);
  ctx.lineTo(left + width, baseline);
  ctx.stroke();

  ctx.lineWidth = k.arc.width;
  const arc = (from: number, to: number, color: string, dash: number[]) => {
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.ellipse(cx, baseline, rx, k.arc.height, 0, Math.PI + from * Math.PI, Math.PI + to * Math.PI);
    ctx.stroke();
  };
  const reached = Math.min(1, Math.max(0, progress));
  // Gold is the sun's own colour: the path it has travelled is solid gold, the path still ahead a dashed line in ink.
  arc(reached, 1, C.inkSoft, [...k.arc.dash]);
  if (reached > 0) arc(0, reached, C.sun, []);
  ctx.setLineDash([]);

  // Before sunrise or after sunset the sun waits at its end of the horizon, as a ring instead of a disc.
  const up = progress > 0 && progress < 1;
  const angle = Math.PI * reached;
  const x = cx - rx * Math.cos(angle);
  const y = baseline - k.arc.height * Math.sin(angle);
  if (up) {
    const reach = k.arc.dot + k.arc.dotRing * 3;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, reach);
    glow.addColorStop(0, `rgb(${C.sunGlowRgb} / ${C.sunGlowAlpha})`);
    glow.addColorStop(1, `rgb(${C.sunGlowRgb} / 0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, reach, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.sun;
  } else {
    ctx.lineWidth = k.arc.width;
    ctx.strokeStyle = C.ink;
  }
  ctx.beginPath();
  ctx.arc(x, y, k.arc.dot, 0, Math.PI * 2);
  if (up) ctx.fill();
  else ctx.stroke();

  // The two ends of the day, a small dot on the horizon each.
  ctx.fillStyle = C.inkSoft;
  for (const endX of [cx - rx, cx + rx]) {
    ctx.beginPath();
    ctx.arc(endX, baseline, k.arc.endDot, 0, Math.PI * 2);
    ctx.fill();
  }

  // Daylight sits inside the arc, just over the horizon.
  p.font(k.daylight.size, k.daylight.weight);
  const daylightHeight = lineBox(k.daylight.size);
  const daylightMiddle = baseline - k.horizon.gap - daylightHeight / 2;
  p.text(sun.daylight, { x: left, y: daylightMiddle - daylightHeight / 2, w: width, h: daylightHeight }, daylightMiddle, 'center', C.inkSoft);

  // Under the horizon, a small label over a bold time at each end: sunrise flush left, sunset flush right.
  const timeTop = baseline + k.time.gap;
  const pair = (name: string, time: string, x: number, side: 'left' | 'right') => {
    p.font(k.time.size, k.time.weight);
    const timeWidth = ctx.measureText(time).width;
    p.font(k.label.size, k.label.weight);
    const nameWidth = ctx.measureText(name).width;
    const start = side === 'left' ? x : x - Math.max(timeWidth, nameWidth);
    p.text(name, { x: start, y: timeTop, w: nameWidth, h: labelHeight }, timeTop + labelHeight / 2, 'left', C.inkSoft);
    p.font(k.time.size, k.time.weight);
    p.text(time, { x: start, y: timeTop + labelHeight, w: timeWidth, h: timeHeight }, timeTop + labelHeight + timeHeight / 2, 'left', C.ink);
  };
  pair('Sunrise', sun.riseLabel, left, 'left');
  pair('Sunset', sun.setLabel, left + width, 'right');
}

/** Tomorrow's weather icon beside its label, high and low, and the forecast's own short phrase. */
function drawTomorrow(p: Painter, next: NonNullable<DailyCardModel['story']['tomorrow']>, left: number, width: number, top: number, height: number) {
  const k = L.sky.tomorrow;
  const textLeft = left + k.icon + k.gap;
  const textWidth = width - k.icon - k.gap;
  const labelHeight = lineBox(k.label.size);
  const tempHeight = k.temp.size * k.temp.leading;
  const phraseHeight = lineBox(k.text.size);
  const total = labelHeight + tempHeight + phraseHeight;
  const first = top + (height - total) / 2;

  const iconName = CATEGORY_ICONS[next.category];
  const tint = C.iconTint[iconName] ?? C.ink;
  const iconTop = top + (height - k.icon) / 2;
  p.icon(iconName, left, iconTop, k.icon, tint, k.stroke, `${tint}55`);
  p.font(k.label.size, k.label.weight);
  p.text('Tomorrow', { x: textLeft, y: first, w: textWidth, h: labelHeight }, first + labelHeight / 2, 'left', C.inkSoft);

  const tempTop = first + labelHeight;
  const tempMiddle = tempTop + tempHeight / 2;
  const box = (x: number, w: number) => ({ x, y: tempTop, w, h: tempHeight });
  p.font(k.temp.size, k.temp.weight, k.temp.tracking);
  const highWidth = next.high == null ? 0 : p.text(`${Math.round(next.high)}°`, box(textLeft, textWidth), tempMiddle, 'left', C.tempHigh);
  if (next.low != null) {
    p.font(k.temp.size, k.temp.lowWeight, k.temp.tracking);
    const lowLeft = textLeft + highWidth + (highWidth ? k.temp.lowGap : 0);
    p.text(`${Math.round(next.low)}°`, box(lowLeft, textLeft + textWidth - lowLeft), tempMiddle, 'left', C.tempLow);
  }

  const phraseTop = tempTop + tempHeight;
  p.font(k.text.size, k.text.weight);
  p.text(next.text, { x: textLeft, y: phraseTop, w: textWidth, h: phraseHeight }, phraseTop + phraseHeight / 2, 'left', C.inkSoft);
}

/** The story's bottom panel: the sun's arc on the left, tomorrow on the right, a hairline between. */
function drawSkyPanel(p: Painter, backdrop: CanvasImageSource, model: DailyCardModel, left: number, width: number, top: number) {
  const k = L.sky;
  const { sun, now, tomorrow } = model.story;
  p.glass(backdrop, left, top, width, k.height);
  const inner = { x: left + k.padSide, w: width - k.padSide * 2 };
  const bodyTop = top + k.padY;
  const bodyHeight = k.height - k.padY * 2;
  const sunWidth = sun && tomorrow ? inner.w * k.split - k.gap : sun ? inner.w : 0;
  if (sun) drawSunArc(p, sun, now, inner.x, sunWidth, bodyTop);
  if (sun && tomorrow) {
    const x = inner.x + inner.w * k.split;
    p.ctx.lineWidth = k.divider.width;
    p.ctx.strokeStyle = C.glassEdge;
    p.ctx.beginPath();
    p.ctx.moveTo(x, top + k.divider.inset);
    p.ctx.lineTo(x, top + k.height - k.divider.inset);
    p.ctx.stroke();
  }
  if (tomorrow) {
    const x = sun ? inner.x + inner.w * k.split + k.gap : inner.x;
    drawTomorrow(p, tomorrow, x, inner.x + inner.w - x, bodyTop, bodyHeight);
  }
}

/**
 * Lays the story out in the band `top` to `top + height`, over a sky as tall as the whole canvas
 * (`canvasHeight`).
 */
function drawAt(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv, height: number, top: number, canvasHeight: number): TextRun[] {
  const p = new Painter(ctx, env);
  const backdrop = drawBackdrop(model, env, canvasHeight);
  ctx.drawImage(backdrop, 0, 0);

  const left = L.pad.side;
  const width = L.width - L.pad.side * 2;
  const bars = L.story.barsHeight;
  const strips = stripsFor(model);
  const stripsHeight = (barsEach: number) =>
    strips.reduce((sum, strip) => sum + stripHeight(barsEach, strip.bands.length > 0, strip.part.kind === 'wind'), 0) + L.gap * (strips.length - 1);
  const skyHeight = L.sky.height + L.gap;

  // The strips are laid out up from the footer (and the story's sky panel). The verdict gets what is left above the smallest
  // strips; their bars then grow into the spare room, and anything past their largest
  // height is shared above and below the verdict, so no block floats.
  const footerHeight = lineBox(L.footer.size);
  const bottomHeight = (model.scroll ? L.scroll.height + L.scroll.promoGap : 0) + footerHeight + L.pad.bottom;
  const footerTop = top + height - bottomHeight;
  const skyTop = footerTop - L.gap - L.sky.height;
  const stripBottom = footerTop - L.gap - skyHeight;

  let y = drawTopRow(p, model, left, width, top + L.pad.top) + L.gap;
  if (model.alert) y = drawChip(p, model.alert, left, width, y) + L.gap;
  const verdictRoom = stripBottom - stripsHeight(bars.min) - L.gap - y;
  const verdict = layoutVerdict(p, model, width, verdictRoom);
  const spare = verdictRoom - verdict.height;
  const barsHeight = Math.min(bars.max, bars.min + spare / strips.length);
  const slack = (spare - (barsHeight - bars.min) * strips.length) / 2;

  drawVerdict(p, verdict, left, width, y + slack);
  let stripTop = stripBottom - stripsHeight(barsHeight);
  for (const strip of strips) {
    drawStrip(p, backdrop, model, strip.part, strip.bands, left, width, stripTop, barsHeight);
    stripTop += stripHeight(barsHeight, strip.bands.length > 0, strip.part.kind === 'wind') + L.gap;
  }
  drawSkyPanel(p, backdrop, model, left, width, skyTop);
  if (model.scroll) drawScrollPanel(p, backdrop, left, width, footerTop);
  drawFooter(p, left, width, footerTop + (model.scroll ? L.scroll.height + L.scroll.promoGap : 0));
  return p.runs;
}


/** The swipe cue: a glass panel as wide as the strip, its text and a right chevron centred. Replaces the footer. */
function drawScrollPanel(p: Painter, backdrop: CanvasImageSource, left: number, width: number, top: number) {
  const c = L.scroll;
  p.glass(backdrop, left, top, width, c.height);
  p.font(c.size, c.weight);
  const textWidth = p.ctx.measureText(SCROLL_TEXT).width;
  const x = left + (width - (textWidth + c.iconGap + c.icon)) / 2;
  const middle = top + c.height / 2;
  p.text(SCROLL_TEXT, { x, y: top, w: textWidth, h: c.height }, middle, 'left', C.ink);
  p.icon('chevrons-right', x + textWidth + c.iconGap, middle - c.icon / 2, c.icon, C.ink);
}

/**
 * Draws the story onto `ctx` (1080×1920): the whole room between Instagram's covered bands, over
 * one sky for the whole frame, with the feed's strip, a wind strip and the sun and tomorrow panel.
 * Returns every text run with its layout box.
 */
export function drawDailyStory(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const { safe } = L.story;
  const room = L.story.height - safe.top - safe.bottom;
  return drawAt(ctx, model, env, room, safe.top, L.story.height);
}
