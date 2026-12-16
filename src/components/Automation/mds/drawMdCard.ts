import type { Box, CardEnv, TextRun } from '../daily/painter';
import { fitLine, wrapClamped } from '../daily/textLayout';
import { drawMapWindow, setFont, stack, type Measure, type TextStyle } from '../shared/cardChrome';
import type { CardFormat } from '../shared/cardFormat';
import {
  layoutPosterFoot, layoutPosterTop, paintPoster, paintPosterText, posterFrame, titleTries,
  type PosterFoot, type PosterFrame, type PosterRun, type PosterTop, type PosterTone,
} from '../shared/poster';
import { MD_CARD_LAYOUT, POSTER_COLORS, POSTER_LAYOUT } from '../outlooks/cardLayout';
import type { MdCardModel } from './model';

/**
 * Canvas 2D drawing of the MD card: header; kicker, accent bar, title and areas; the map window
 * on the MD's outline; then, on the post, the watch ring beside the metric list, and on the story, the ring
 * beside the summary and the metric tiles; the footer. `layoutMdCard` measures, `drawMdCard` paints.
 */

const L = POSTER_LAYOUT;
const M = MD_CARD_LAYOUT;
const WATCH_LABEL = 'Chance of a watch';

interface MdCardLayout {
  format: CardFormat;
  top: PosterTop;
  foot: PosterFoot;
  lines: PosterRun[];
  window: Box;
  ring: Box | null;
  tiles: Box[];
  titleSize: number;
}

interface Fit { titleSize: number; areaLines: number; summaryLines: number }

const lineH = (style: TextStyle) => style.size * style.leading;

function setRuns(ctx: Measure, family: string, lines: string[], top: number, x: number, w: number, style: TextStyle, tone: PosterTone): PosterRun[] {
  setFont(ctx, family, style.size, style.weight, style.tracking);
  return stack(ctx, lines, top, x, w, style, tone);
}

/** The ring's percentage, centred in it. */
function ringRuns(ctx: Measure, family: string, ring: Box, watch: number): PosterRun[] {
  const style = M.ring.number;
  return setRuns(ctx, family, [`${watch}%`], ring.y + (ring.h - lineH(style)) / 2, ring.x, ring.w, style, 'ink').map(run => ({ ...run, align: 'center' as const }));
}

/** The post's row: the ring (SPC, with a probability), then the list headed "Chance of a watch". */
function postRow(ctx: Measure, family: string, frame: PosterFrame, model: MdCardModel, bottom: number) {
  const lines: PosterRun[] = [];
  const list = M.list;
  const headH = model.watch === null ? 0 : lineH(L.kicker) + L.tightGap;
  const listH = headH + model.metrics.length * lineH(list.label) + Math.max(0, model.metrics.length - 1) * list.lineGap;
  const rowH = Math.max(model.watch === null ? 0 : M.ring.size, listH);
  if (!rowH) return { lines, ring: null, height: 0 };
  const top = bottom - rowH;
  const ring = model.watch === null ? null : { x: frame.x, y: top, w: M.ring.size, h: M.ring.size };
  if (ring) lines.push(...ringRuns(ctx, family, ring, model.watch!));
  const x = ring ? frame.x + M.ring.size + L.gap : frame.x;
  const w = frame.x + frame.w - x;
  let y = top + (rowH - listH) / 2;
  if (model.watch !== null) {
    lines.push(...setRuns(ctx, family, [fitLine(ctx, WATCH_LABEL.toUpperCase(), w)], y, x, w, L.kicker, 'quiet'));
    y += headH;
  }
  for (const metric of model.metrics) {
    const value = setRuns(ctx, family, [metric.value], y, x, w, list.value, 'ink').map(run => ({ ...run, align: 'right' as const }));
    const valueW = ctx.measureText(metric.value).width;
    const label = setRuns(ctx, family, [fitLine(ctx, metric.label, w - valueW - L.stackGap)], y, x, w - valueW - L.stackGap, list.label, 'quiet');
    lines.push(...label, ...value);
    y += lineH(list.label) + list.lineGap;
  }
  return { lines, ring, height: rowH };
}

/** The story's tiles, three across, set up from `bottom`. */
function storyTiles(ctx: Measure, family: string, frame: PosterFrame, model: MdCardModel, bottom: number) {
  const T = M.tiles;
  const n = model.metrics.length;
  if (!n) return { lines: [] as PosterRun[], tiles: [] as Box[], height: 0 };
  const rows = Math.ceil(n / T.columns);
  const tileW = (frame.w - (T.columns - 1) * L.stackGap) / T.columns;
  const tileH = 2 * T.padY + lineH(T.label) + lineH(T.value);
  const height = rows * tileH + (rows - 1) * L.stackGap;
  const lines: PosterRun[] = [];
  const tiles = model.metrics.map((metric, index) => {
    const x = frame.x + (index % T.columns) * (tileW + L.stackGap);
    const y = bottom - height + Math.floor(index / T.columns) * (tileH + L.stackGap);
    const innerW = tileW - 2 * T.padX;
    setFont(ctx, family, T.label.size, T.label.weight, T.label.tracking);
    lines.push(...stack(ctx, [fitLine(ctx, metric.label, innerW)], y + T.padY, x + T.padX, innerW, T.label, 'quiet' as const));
    setFont(ctx, family, T.value.size, T.value.weight, T.value.tracking);
    lines.push(...stack(ctx, [fitLine(ctx, metric.value, innerW)], y + T.padY + lineH(T.label), x + T.padX, innerW, T.value, 'ink' as const));
    return { x, y, w: tileW, h: tileH };
  });
  return { lines, tiles, height };
}

/** The story's row above the tiles: the ring beside "Chance of a watch" and the summary, or the summary alone. */
function storySummary(ctx: Measure, family: string, frame: PosterFrame, model: MdCardModel, bottom: number, summaryLines: number) {
  const lines: PosterRun[] = [];
  const ringW = model.watch === null ? 0 : M.ring.size + L.gap;
  const x = frame.x + ringW;
  const w = frame.w - ringW;
  setFont(ctx, family, L.body.size, L.body.weight, L.body.tracking);
  const summary = model.summary ? wrapClamped(ctx, model.summary, w, summaryLines) : [];
  const headH = model.watch === null ? 0 : lineH(L.kicker) + (summary.length ? L.tightGap : 0);
  const textH = headH + summary.length * lineH(L.body);
  const rowH = Math.max(model.watch === null ? 0 : M.ring.size, textH);
  if (!rowH) return { lines, ring: null, height: 0 };
  const top = bottom - rowH;
  const ring = model.watch === null ? null : { x: frame.x, y: top + (rowH - M.ring.size) / 2, w: M.ring.size, h: M.ring.size };
  if (ring) lines.push(...ringRuns(ctx, family, ring, model.watch!));
  let y = top + (rowH - textH) / 2;
  if (model.watch !== null) {
    lines.push(...setRuns(ctx, family, [fitLine(ctx, WATCH_LABEL.toUpperCase(), w)], y, x, w, L.kicker, 'quiet'));
    y += headH;
  }
  lines.push(...setRuns(ctx, family, summary, y, x, w, L.body, 'quiet'));
  return { lines, ring, height: rowH };
}

function measure(ctx: Measure, model: MdCardModel, format: CardFormat, family: string, fit: Fit): MdCardLayout {
  const frame = posterFrame(format);
  const top = layoutPosterTop(ctx, family, frame, {
    product: model.product, kicker: model.kicker, title: model.title, body: model.areas, bodyStyle: L.body, bodyTone: 'quiet',
  }, { titleSize: fit.titleSize, bodyLines: fit.areaLines });
  const foot = layoutPosterFoot(ctx, family, frame, model.footLeft, model.footRight, false);
  const lines: PosterRun[] = [...top.lines, ...foot.lines];
  let bottom = foot.top - L.gap;
  let ring: Box | null = null;
  let tiles: Box[] = [];

  if (format === 'post') {
    const row = postRow(ctx, family, frame, model, bottom);
    lines.push(...row.lines);
    ring = row.ring;
    if (row.height) bottom -= row.height + L.gap;
  } else {
    const laid = storyTiles(ctx, family, frame, model, bottom);
    lines.push(...laid.lines);
    tiles = laid.tiles;
    if (laid.height) bottom -= laid.height + L.gap;
    const row = storySummary(ctx, family, frame, model, bottom, fit.summaryLines);
    lines.push(...row.lines);
    ring = row.ring;
    if (row.height) bottom -= row.height + L.gap;
  }

  const windowTop = top.end + L.gap;
  return { format, top, foot, lines, ring, tiles, window: { x: frame.x, y: windowTop, w: frame.w, h: bottom - windowTop }, titleSize: fit.titleSize };
}

/**
 * Measures the card. The title takes the largest size that fits; when the window is left under its minimum
 * height, the title steps down, then the areas and the story's summary give up a line each.
 */
export function layoutMdCard(ctx: CanvasRenderingContext2D, model: MdCardModel, format: CardFormat, fontFamily: string): MdCardLayout {
  const sizes = titleTries(ctx, fontFamily, posterFrame(format), model.title, L[format].mdTitle.sizes);
  const full = { areaLines: L.body.maxLines, summaryLines: L.body.maxLines };
  const tries: Fit[] = sizes.map(titleSize => ({ titleSize, ...full }));
  const smallest = sizes[sizes.length - 1];
  tries.push({ titleSize: smallest, areaLines: 1, summaryLines: full.summaryLines }, { titleSize: smallest, areaLines: 1, summaryLines: 1 });
  let layout = measure(ctx, model, format, fontFamily, tries[0]);
  for (const fit of tries.slice(1)) {
    if (layout.window.h >= L.window.minHeight) break;
    layout = measure(ctx, model, format, fontFamily, fit);
  }
  return layout;
}

function drawRing(ctx: CanvasRenderingContext2D, ring: Box, share: number, accent: string) {
  const radius = (ring.w - M.ring.stroke) / 2;
  const cx = ring.x + ring.w / 2;
  const cy = ring.y + ring.h / 2;
  ctx.lineWidth = M.ring.stroke;
  ctx.strokeStyle = POSTER_COLORS.stepOff;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  if (share <= 0) return;
  ctx.strokeStyle = accent;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, share));
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** Paints the card measured by `layoutMdCard`. Returns every text run with the box it was fitted to. */
export function drawMdCard(
  ctx: CanvasRenderingContext2D, layout: MdCardLayout, model: MdCardModel, art: { window?: CanvasImageSource; logo?: CanvasImageSource }, env: CardEnv,
): TextRun[] {
  const painter = paintPoster(ctx, env, posterFrame(layout.format), { top: layout.top, foot: layout.foot, accent: model.accent, logo: art.logo });
  drawMapWindow(ctx, painter, layout.window, { image: art.window }, L.window);
  if (layout.ring && model.watch !== null) drawRing(ctx, layout.ring, model.watch / 100, model.accent);
  ctx.fillStyle = POSTER_COLORS.stepOff;
  for (const tile of layout.tiles) {
    painter.roundedRect(tile.x, tile.y, tile.w, tile.h, M.tiles.radius);
    ctx.fill();
  }
  paintPosterText(painter, layout.lines);
  return painter.runs;
}
