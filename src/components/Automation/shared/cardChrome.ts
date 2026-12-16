import { Painter, type Box } from '../daily/painter';
import { fitLine, wrapClamped } from '../daily/textLayout';
import { MAP_WINDOW_COLORS } from './mapWindowStyle';

/**
 * The pieces the alert, outlook and MD cards are built from, in card pixels: lines of text set the way
 * CSS sets them, the EdgeWARN header, the rounded map window with its chip and the home point's dot,
 * and the outlook's level ladder and hazard chips. Every size comes from the caller's layout file.
 */

export interface TextStyle {
  size: number;
  weight: number;
  /** Line box as a multiple of the size. */
  leading: number;
  /** Letter spacing as a share of the size. */
  tracking: number;
}

/** One line of text: its line box, where its baseline sits, how it is set, and the palette key it is painted in. */
export interface LineRun<Tone extends string = string> {
  text: string;
  box: Box;
  baseline: number;
  size: number;
  weight: number;
  tracking: number;
  tone: Tone;
  align?: 'left' | 'center' | 'right';
}

export type Measure = Pick<CanvasRenderingContext2D, 'measureText' | 'font'> & { letterSpacing?: string };

export function setFont(ctx: Measure, family: string, size: number, weight: number, tracking: number) {
  ctx.font = `${weight} ${size}px ${family}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${tracking * size}px`;
}

/**
 * Lines stacked from `top`, each in a box `size × leading` tall with its baseline placed as CSS places it
 * (half the leftover leading above the font's ascent), so the card sets type as a browser would. The font
 * must already be set.
 */
export function stack<Tone extends string>(ctx: Measure, lines: string[], top: number, x: number, width: number, style: TextStyle, tone: Tone): LineRun<Tone>[] {
  const metrics = ctx.measureText('Hg');
  const ascent = metrics.fontBoundingBoxAscent;
  const content = ascent + metrics.fontBoundingBoxDescent;
  const height = style.size * style.leading;
  return lines.map((text, index) => {
    const y = top + index * height;
    return {
      text, box: { x, y, w: width, h: height }, baseline: y + (height - content) / 2 + ascent,
      size: style.size, weight: style.weight, tracking: style.tracking, tone,
    };
  });
}

export const heightOf = (runs: LineRun[]) => (runs.length ? runs[runs.length - 1].box.y + runs[runs.length - 1].box.h - runs[0].box.y : 0);

/** `#rrggbb` at an opacity, as `rgba()`. */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = (hex.match(/[0-9a-f]{2}/gi) ?? []).map(pair => Number(`0x${pair}`));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Paints every run in its tone's colour. */
export function paintRuns<Tone extends string>(painter: Painter, lines: LineRun<Tone>[], tones: Record<Tone, string>) {
  for (const line of lines) {
    painter.font(line.size, line.weight, line.tracking);
    painter.text(line.text, line.box, line.baseline, line.align ?? 'left', tones[line.tone], 'alphabetic');
  }
}

/* ── Header ─────────────────────────────────────────────────────────────── */

export interface HeaderStyle {
  logo: number;
  logoRadius: number;
  gap: number;
  brand: TextStyle;
  secondary: TextStyle;
  /** Lines the secondary text may take when it sits to the right of the wordmark. */
  secondaryMaxLines?: number;
}

interface HeaderLayout {
  logo: Box;
  lines: LineRun<'ink' | 'quiet'>[];
  height: number;
}

/**
 * The EdgeWARN header: the logo, then the wordmark. `below` sets the secondary line (the alert's office and
 * time) under the wordmark, the pair centred on the logo; `right` sets it (a product name) right-aligned
 * on the wordmark's line, up to `secondaryMaxLines` lines.
 */
export function layoutHeader(
  ctx: Measure, family: string, frame: { x: number; top: number; right: number }, secondary: string, style: HeaderStyle, placement: 'below' | 'right',
): HeaderLayout {
  const { x, top, right } = frame;
  const logo = { x, y: top, w: style.logo, h: style.logo };
  const textX = x + style.logo + style.gap;
  const textW = right - textX;
  const lines: LineRun<'ink' | 'quiet'>[] = [];
  const brandH = style.brand.size * style.brand.leading;
  const secondH = style.secondary.size * style.secondary.leading;

  if (placement === 'below') {
    const headText = brandH + secondH;
    const height = Math.max(style.logo, headText);
    let y = top + (height - headText) / 2;
    setFont(ctx, family, style.brand.size, style.brand.weight, style.brand.tracking);
    lines.push(...stack(ctx, ['EdgeWARN'], y, textX, textW, style.brand, 'ink'));
    y += brandH;
    setFont(ctx, family, style.secondary.size, style.secondary.weight, style.secondary.tracking);
    lines.push(...stack(ctx, [fitLine(ctx, secondary, textW)], y, textX, textW, style.secondary, 'quiet'));
    return { logo, lines, height };
  }

  setFont(ctx, family, style.brand.size, style.brand.weight, style.brand.tracking);
  const brandW = ctx.measureText('EdgeWARN').width;
  setFont(ctx, family, style.secondary.size, style.secondary.weight, style.secondary.tracking);
  const sideX = textX + brandW + style.gap;
  const sideW = right - sideX;
  const sideLines = wrapClamped(ctx, secondary, sideW, style.secondaryMaxLines ?? 1);
  const height = Math.max(style.logo, brandH, sideLines.length * secondH);
  const side = stack(ctx, sideLines, top + (height - sideLines.length * secondH) / 2, sideX, sideW, style.secondary, 'quiet' as const);
  setFont(ctx, family, style.brand.size, style.brand.weight, style.brand.tracking);
  lines.push(...stack(ctx, ['EdgeWARN'], top + (height - brandH) / 2, textX, brandW + 1, style.brand, 'ink'));
  lines.push(...side.map(run => ({ ...run, align: 'right' as const })));
  return { logo: { ...logo, y: top + (height - style.logo) / 2 }, lines, height };
}

/** The logo, clipped to its rounded square. Left out, the header is the wordmark alone. */
export function drawLogo(ctx: CanvasRenderingContext2D, painter: Painter, box: Box, radius: number, logo?: CanvasImageSource) {
  if (!logo) return;
  ctx.save();
  painter.roundedRect(box.x, box.y, box.w, box.h, box.w * radius);
  ctx.clip();
  ctx.drawImage(logo, box.x, box.y, box.w, box.h);
  ctx.restore();
}

/* ── Map window ─────────────────────────────────────────────────────────── */

export interface MapWindowStyle {
  radius: number;
  edge: number;
  ground: string;
  marker: { radius: number; ring: number };
  chip: TextStyle & { inset: number; padX: number; padY: number; radius: number };
  /** Which corner the chip sits in: bottom-left (the alert card) or top-left (the outlook card). */
  chipAt: 'top' | 'bottom';
}

interface MapWindowArt {
  /** The rendered map. Left out, the window is its plain ground. */
  image?: CanvasImageSource;
  /** The home point, in window pixels, when it falls inside the window. */
  marker?: { x: number; y: number } | null;
  chip?: string | null;
}

/** The window: its ground, the map, the home point's dot, a hairline edge, then the glass chip. */
export function drawMapWindow(ctx: CanvasRenderingContext2D, painter: Painter, box: Box, art: MapWindowArt, style: MapWindowStyle) {
  const C = MAP_WINDOW_COLORS;
  ctx.save();
  painter.roundedRect(box.x, box.y, box.w, box.h, style.radius);
  ctx.clip();
  ctx.fillStyle = style.ground;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  if (art.image) ctx.drawImage(art.image, box.x, box.y, box.w, box.h);
  if (art.marker) {
    ctx.beginPath();
    ctx.arc(box.x + art.marker.x, box.y + art.marker.y, style.marker.radius, 0, Math.PI * 2);
    ctx.lineWidth = style.marker.ring;
    ctx.strokeStyle = C.markerRing;
    ctx.stroke();
    ctx.fillStyle = C.markerFill;
    ctx.fill();
  }
  ctx.restore();

  ctx.lineWidth = style.edge;
  ctx.strokeStyle = C.windowEdge;
  painter.roundedRect(box.x + style.edge / 2, box.y + style.edge / 2, box.w - style.edge, box.h - style.edge, style.radius);
  ctx.stroke();

  const chip = style.chip;
  if (!art.chip) return;
  painter.font(chip.size, chip.weight, chip.tracking);
  const maxText = box.w - 2 * chip.inset - 2 * chip.padX;
  const text = fitLine(ctx, art.chip, maxText);
  if (!text) return;
  const lineH = chip.size * chip.leading;
  const chipW = Math.min(ctx.measureText(text).width, maxText) + 2 * chip.padX;
  const chipH = lineH + 2 * chip.padY;
  const chipX = box.x + chip.inset;
  const chipY = style.chipAt === 'top' ? box.y + chip.inset : box.y + box.h - chip.inset - chipH;
  ctx.fillStyle = C.chipGlass;
  painter.roundedRect(chipX, chipY, chipW, chipH, chip.radius);
  ctx.fill();
  const [run] = stack(ctx, [text], chipY + chip.padY, chipX + chip.padX, chipW - 2 * chip.padX, chip, 'ink');
  painter.text(run.text, run.box, run.baseline, 'left', C.chipInk, 'alphabetic');
}

/* ── Ladder and chips (the outlook card) ────────────────────────────────── */

export interface LadderStep {
  label: string;
  color: string;
  /** `on` is the level the card names; `past` the levels under it; `off` the rest. */
  state: 'on' | 'past' | 'off';
}

export interface LadderStyle {
  bar: number;
  gap: number;
  labelGap: number;
  label: TextStyle;
  labelOnWeight: number;
  /** Bar colour of an unlit level. */
  off: string;
  pastOpacity: number;
}

export interface LadderLayout {
  bars: (Box & { color: string; state: LadderStep['state'] })[];
  lines: LineRun<'ink' | 'quiet'>[];
  height: number;
}

/** One column per level, equal widths: a rounded bar, then its label (the lit one bold, in full ink). */
export function layoutLadder(ctx: Measure, family: string, frame: { x: number; top: number; width: number }, steps: LadderStep[], style: LadderStyle): LadderLayout {
  const n = steps.length;
  const columnW = (frame.width - style.gap * (n - 1)) / n;
  const bars: LadderLayout['bars'] = [];
  const lines: LineRun<'ink' | 'quiet'>[] = [];
  steps.forEach((step, index) => {
    const x = frame.x + index * (columnW + style.gap);
    bars.push({ x, y: frame.top, w: columnW, h: style.bar, color: step.color, state: step.state });
    const on = step.state === 'on';
    const label = { ...style.label, weight: on ? style.labelOnWeight : style.label.weight };
    setFont(ctx, family, label.size, label.weight, label.tracking);
    lines.push(...stack(ctx, [fitLine(ctx, step.label, columnW)], frame.top + style.bar + style.labelGap, x, columnW, label, on ? 'ink' : 'quiet'));
  });
  return { bars, lines, height: n ? style.bar + style.labelGap + style.label.size * style.label.leading : 0 };
}

export function drawLadderBars(ctx: CanvasRenderingContext2D, painter: Painter, ladder: LadderLayout, style: LadderStyle) {
  for (const bar of ladder.bars) {
    ctx.globalAlpha = bar.state === 'past' ? style.pastOpacity : 1;
    ctx.fillStyle = bar.state === 'off' ? style.off : bar.color;
    painter.roundedRect(bar.x, bar.y, bar.w, bar.h, bar.h / 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export interface Chip {
  name: string;
  value: string;
  color: string;
  /** Hatched swatch: a conditional intensity group is in the area. */
  hatched: boolean;
}

export interface ChipStyle {
  text: TextStyle;
  valueWeight: number;
  padX: number;
  padY: number;
  radius: number;
  gap: number;
  swatch: number;
  swatchRadius: number;
  swatchGap: number;
  hatch: { line: number; spacing: number; color: string };
  background: string;
}

export interface ChipLayout {
  box: Box;
  swatch: Box;
  color: string;
  hatched: boolean;
  lines: LineRun<'ink'>[];
}

/** Chips in a row from `x`, wrapping to a new row when the next one would pass `right`. */
export function layoutChips(ctx: Measure, family: string, frame: { x: number; top: number; right: number }, chips: Chip[], style: ChipStyle): { chips: ChipLayout[]; height: number } {
  const lineH = style.text.size * style.text.leading;
  const chipH = Math.max(lineH, style.swatch) + 2 * style.padY;
  const out: ChipLayout[] = [];
  let x = frame.x;
  let y = frame.top;
  for (const chip of chips) {
    setFont(ctx, family, style.text.size, style.text.weight, style.text.tracking);
    const nameW = ctx.measureText(`${chip.name} `).width;
    setFont(ctx, family, style.text.size, style.valueWeight, style.text.tracking);
    const valueW = ctx.measureText(chip.value).width;
    const w = style.padX * 2 + style.swatch + style.swatchGap + nameW + valueW;
    if (x > frame.x && x + w > frame.right) { x = frame.x; y += chipH + style.gap; }
    const textX = x + style.padX + style.swatch + style.swatchGap;
    const textTop = y + (chipH - lineH) / 2;
    setFont(ctx, family, style.text.size, style.text.weight, style.text.tracking);
    const [name] = stack(ctx, [chip.name], textTop, textX, nameW + 1, style.text, 'ink' as const);
    setFont(ctx, family, style.text.size, style.valueWeight, style.text.tracking);
    const [value] = stack(ctx, [chip.value], textTop, textX + nameW, valueW + 1, { ...style.text, weight: style.valueWeight }, 'ink' as const);
    out.push({
      box: { x, y, w, h: chipH },
      swatch: { x: x + style.padX, y: y + (chipH - style.swatch) / 2, w: style.swatch, h: style.swatch },
      color: chip.color, hatched: chip.hatched, lines: [name, value],
    });
    x += w + style.gap;
  }
  return { chips: out, height: out.length ? y + chipH - frame.top : 0 };
}

export function drawChipBacks(ctx: CanvasRenderingContext2D, painter: Painter, chips: ChipLayout[], style: ChipStyle) {
  for (const chip of chips) {
    ctx.fillStyle = style.background;
    painter.roundedRect(chip.box.x, chip.box.y, chip.box.w, chip.box.h, style.radius);
    ctx.fill();
    const s = chip.swatch;
    ctx.save();
    painter.roundedRect(s.x, s.y, s.w, s.h, style.swatchRadius);
    ctx.clip();
    ctx.fillStyle = chip.color;
    ctx.fillRect(s.x, s.y, s.w, s.h);
    if (chip.hatched) {
      ctx.strokeStyle = style.hatch.color;
      ctx.lineWidth = style.hatch.line;
      ctx.beginPath();
      for (let d = -s.h; d < s.w + s.h; d += style.hatch.spacing) {
        ctx.moveTo(s.x + d, s.y + s.h);
        ctx.lineTo(s.x + d + s.h, s.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}
