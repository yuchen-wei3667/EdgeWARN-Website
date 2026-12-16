import { Painter, type Box, type CardEnv, type TextRun } from '../daily/painter';
import { fitLine, wrapBalanced, wrapClamped } from '../daily/textLayout';
import {
  drawLogo, drawMapWindow, heightOf, layoutHeader, paintRuns, setFont, stack, withAlpha,
  type LineRun as ToneRun, type MapWindowStyle, type Measure, type TextStyle as Style,
} from '../shared/cardChrome';
import type { CardFormat } from '../shared/cardFormat';
import { ALERT_CARD_COLORS, ALERT_CARD_LAYOUT } from './cardLayout';
import type { AlertCardModel } from './model';

/**
 * Canvas 2D drawing of the alert card: the alert's colour edge to edge, the header, the band, the
 * title and the action, a dark window onto the radar, then the hazard and the counties. No DOM, React or
 * Next: the server hands in the canvas, its font and the window's image. `layoutAlertCard` measures,
 * `drawAlertCard` paints what it measured.
 */

const L = ALERT_CARD_LAYOUT;
const C = ALERT_CARD_COLORS;
const WINDOW: MapWindowStyle = { ...L.map, ground: C.windowGround };

type Tone = 'ink' | 'quiet' | 'field';

type LineRun = ToneRun<Tone>;

interface AlertCardLayout {
  format: CardFormat;
  width: number;
  height: number;
  logo: Box;
  /** Full-bleed strip behind the band's text, or null. */
  band: Box | null;
  lines: LineRun[];
  window: Box;
  titleSize: number;
}

/** What the card shows in its window, all already sized to `layout.window`. */
interface AlertCardArt {
  /** The rendered map (basemap, radar, outline). Left out, the window is its plain ground. */
  window?: CanvasImageSource;
  /** The home point, in window pixels, when it falls inside the window. */
  marker?: { x: number; y: number } | null;
  /** "Radar 4:14 PM", "KOKX 0.5° velocity, 4:13 PM". */
  chip: string;
  logo?: CanvasImageSource;
}

interface Fit { titleSize: number; titleLines: number; actionLines: number; areaLines: number }

function measure(ctx: Measure, model: AlertCardModel, format: CardFormat, family: string, fit: Fit): AlertCardLayout {
  const F = L[format];
  const width = L.width;
  const x = L.pad;
  const w = width - 2 * L.pad;
  const top = L.pad + F.safeTop;
  const bottom = F.height - L.pad - F.safeBottom;
  const lines: LineRun[] = [];

  // Header: the logo, then the wordmark over the office and time, centred on the logo.
  const head = layoutHeader(ctx, family, { x, top, right: width - L.pad }, model.issued, { ...L.head, secondary: L.head.place }, 'below');
  const logo = head.logo;
  lines.push(...head.lines);
  let y = top + head.height + F.gap;

  // The stack: band, title, lead, when, action.
  const blocks: LineRun[][] = [];
  let band: Box | null = null;
  if (model.band) {
    const style = { size: L.band.size, weight: L.band.weight, leading: L.band.leading, tracking: L.band.tracking };
    setFont(ctx, family, style.size, style.weight, style.tracking);
    const h = style.size * style.leading + 2 * L.band.padY;
    band = { x: 0, y, w: width, h };
    blocks.push(stack(ctx, [fitLine(ctx, model.band.toUpperCase(), w)], y + L.band.padY, x, w, style, 'field'));
    y += h + L.stackGap;
  }
  const title = { size: fit.titleSize, weight: L.title.weight, leading: L.title.leading, tracking: L.title.tracking };
  setFont(ctx, family, title.size, title.weight, title.tracking);
  const caps = model.title.toUpperCase();
  const titleLines = wrapBalanced(ctx, caps, w, fit.titleLines) ?? wrapClamped(ctx, caps, w, fit.titleLines);
  const titleRuns = stack(ctx, titleLines, y, x, w, title, 'ink');
  blocks.push(titleRuns);
  y += heightOf(titleRuns) + L.stackGap;
  const body = (text: string, style: Style, maxLines: number) => {
    setFont(ctx, family, style.size, style.weight, style.tracking);
    const runs = stack(ctx, wrapClamped(ctx, text, w, maxLines), y, x, w, style, 'ink');
    blocks.push(runs);
    y += heightOf(runs) + L.stackGap;
  };
  if (model.lead) body(model.lead, { ...L.lead, size: F.action }, L.lead.maxLines);
  body(`${model.when}.`, { ...L.when, size: F.when }, 1);
  body(model.action, { ...L.action, size: F.action }, fit.actionLines);
  for (const block of blocks) lines.push(...block);
  const stackEnd = y - L.stackGap;

  // Details, set up from the bottom edge: the hazard, then the counties.
  const details: LineRun[] = [];
  const areaStyle = { ...L.areas, size: F.areas };
  setFont(ctx, family, areaStyle.size, areaStyle.weight, areaStyle.tracking);
  const areaLines = model.areas ? wrapClamped(ctx, model.areas, w, fit.areaLines) : [];
  const areaH = areaLines.length * areaStyle.size * areaStyle.leading;
  let hazardRuns: LineRun[] = [];
  let hazardH = 0;
  if (model.hazard) {
    const hazardStyle = { ...L.hazard, size: F.hazard };
    setFont(ctx, family, hazardStyle.size, hazardStyle.weight, hazardStyle.tracking);
    const hazardLines = wrapClamped(ctx, model.hazard, w, L.hazard.maxLines);
    hazardH = hazardLines.length * hazardStyle.size * hazardStyle.leading;
    const detailsTop = bottom - areaH - (areaLines.length ? L.detailsGap : 0) - hazardH;
    hazardRuns = stack(ctx, hazardLines, detailsTop, x, w, hazardStyle, 'ink');
  }
  setFont(ctx, family, areaStyle.size, areaStyle.weight, areaStyle.tracking);
  details.push(...hazardRuns, ...stack(ctx, areaLines, bottom - areaH, x, w, areaStyle, 'quiet'));
  const detailsH = hazardH + areaH + (hazardH && areaH ? L.detailsGap : 0);
  lines.push(...details);

  const windowTop = stackEnd + F.gap;
  const windowBottom = bottom - detailsH - (detailsH ? F.gap : 0);
  return {
    format, width, height: F.height, logo, band, lines,
    window: { x, y: windowTop, w, h: windowBottom - windowTop },
    titleSize: fit.titleSize,
  };
}

/**
 * Measures every line of the card. The title takes the largest size at which it fits two lines (three at
 * the smallest size when it never fits two); the window gets what the text leaves, and when that is under
 * `map.minHeight` the title steps down a size first, then the action and the counties give up a line each.
 */
export function layoutAlertCard(ctx: CanvasRenderingContext2D, model: AlertCardModel, format: CardFormat, fontFamily: string): AlertCardLayout {
  const F = L[format];
  const sizes = F.titleSizes;
  const smallest = sizes[sizes.length - 1];
  const fits = (size: number) => {
    setFont(ctx, fontFamily, size, L.title.weight, L.title.tracking);
    return wrapBalanced(ctx, model.title.toUpperCase(), L.width - 2 * L.pad, L.title.maxLines) !== null;
  };
  const first = sizes.findIndex(fits);
  const full = { actionLines: L.action.maxLines, areaLines: L.areas.maxLines };
  const tries: Fit[] = first < 0
    ? [{ titleSize: smallest, titleLines: L.title.smallestMaxLines, ...full }]
    : sizes.slice(first).map(titleSize => ({ titleSize, titleLines: L.title.maxLines, ...full }));
  const last = tries[tries.length - 1];
  for (let action = L.action.maxLines - 1; action >= 1; action--) tries.push({ ...last, actionLines: action });
  tries.push({ ...last, actionLines: 1, areaLines: 1 });
  let layout = measure(ctx, model, format, fontFamily, tries[0]);
  for (const fit of tries.slice(1)) {
    if (layout.window.h >= L.map.minHeight) break;
    layout = measure(ctx, model, format, fontFamily, fit);
  }
  return layout;
}

/** Paints the card measured by `layoutAlertCard`. Returns every text run with the box it was fitted to. */
export function drawAlertCard(
  ctx: CanvasRenderingContext2D, layout: AlertCardLayout, model: AlertCardModel, art: AlertCardArt, env: CardEnv,
): TextRun[] {
  const painter = new Painter(ctx, env);
  const { width, height } = layout;

  ctx.fillStyle = model.field;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = model.edge;
  ctx.lineWidth = L.edgeWidth;
  ctx.strokeRect(L.edgeWidth / 2, L.edgeWidth / 2, width - L.edgeWidth, height - L.edgeWidth);

  drawLogo(ctx, painter, layout.logo, L.head.logoRadius, art.logo);
  if (layout.band) {
    ctx.fillStyle = model.ink;
    ctx.fillRect(layout.band.x, layout.band.y, layout.band.w, layout.band.h);
  }

  const tones: Record<Tone, string> = { ink: model.ink, quiet: withAlpha(model.ink, L.quiet), field: model.field };
  paintRuns(painter, layout.lines, tones);

  drawMapWindow(ctx, painter, layout.window, { image: art.window, marker: art.marker, chip: art.chip }, WINDOW);
  return painter.runs;
}
