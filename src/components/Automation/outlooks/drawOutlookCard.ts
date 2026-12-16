import type { Box, CardEnv, TextRun } from '../daily/painter';
import { fitLine } from '../daily/textLayout';
import {
  drawChipBacks, drawLadderBars, drawMapWindow, heightOf, layoutChips, layoutLadder, setFont, stack,
  type ChipLayout, type LadderLayout, type Measure,
} from '../shared/cardChrome';
import type { CardFormat } from '../shared/cardFormat';
import { layoutPosterFoot, layoutPosterTop, paintPoster, paintPosterText, posterFrame, titleTries, type PosterFoot, type PosterRun, type PosterTop } from '../shared/poster';
import { POSTER_LAYOUT } from './cardLayout';
import type { OutlookCardModel } from './model';

/**
 * Canvas 2D drawing of the outlook card: header; kicker, accent bar, title and lead; the map
 * window; the level and its ladder; the hazard chips (SPC days 1-2); the footer. `layoutOutlookCard`
 * measures, `drawOutlookCard` paints what it measured.
 */

const L = POSTER_LAYOUT;

interface OutlookCardLayout {
  format: CardFormat;
  width: number;
  height: number;
  top: PosterTop;
  foot: PosterFoot;
  ladder: LadderLayout;
  chips: ChipLayout[];
  lines: PosterRun[];
  window: Box;
  titleSize: number;
}

interface OutlookCardArt {
  window?: CanvasImageSource;
  marker?: { x: number; y: number } | null;
  logo?: CanvasImageSource;
}

function measure(ctx: Measure, model: OutlookCardModel, format: CardFormat, family: string, fit: { titleSize: number; bodyLines: number }): OutlookCardLayout {
  const frame = posterFrame(format);
  const top = layoutPosterTop(ctx, family, frame, {
    product: model.product, kicker: model.kicker, title: model.title, body: model.lead, bodyStyle: L.lead, bodyTone: 'ink',
  }, fit);
  const foot = layoutPosterFoot(ctx, family, frame, model.footLeft, model.footRight, true);
  let bottom = foot.top - L.gap;

  // Set up from the footer: the chips, then the ladder under its level line.
  let chips: ChipLayout[] = [];
  if (model.chips?.length) {
    const probe = layoutChips(ctx, family, { x: frame.x, top: 0, right: frame.x + frame.w }, model.chips, L.chips);
    const laid = layoutChips(ctx, family, { x: frame.x, top: bottom - probe.height, right: frame.x + frame.w }, model.chips, L.chips);
    chips = laid.chips;
    bottom -= laid.height + L.gap;
  }
  const lines: PosterRun[] = [...top.lines, ...foot.lines, ...chips.flatMap(chip => chip.lines)];
  const ladderH = model.ladder.length ? L.ladder.bar + L.ladder.labelGap + L.ladder.label.size * L.ladder.label.leading : 0;
  const ladder = layoutLadder(ctx, family, { x: frame.x, top: bottom - ladderH, width: frame.w }, model.ladder, L.ladder);
  lines.push(...ladder.lines);
  bottom -= ladderH + (ladderH ? L.stackGap : 0);
  setFont(ctx, family, L.kicker.size, L.kicker.weight, L.kicker.tracking);
  const levelH = L.kicker.size * L.kicker.leading;
  const level = stack(ctx, [fitLine(ctx, model.levelText.toUpperCase(), frame.w)], bottom - levelH, frame.x, frame.w, L.kicker, 'quiet' as const);
  lines.push(...level);
  bottom -= heightOf(level) + L.gap;

  const windowTop = top.end + L.gap;
  return {
    format, width: frame.width, height: frame.height, top, foot, ladder, chips, lines,
    window: { x: frame.x, y: windowTop, w: frame.w, h: bottom - windowTop },
    titleSize: fit.titleSize,
  };
}

/**
 * Measures the card. The title takes the largest size at which it fits two lines; when the window is left
 * under its minimum height, the title steps down a size, then the lead gives up its second line.
 */
export function layoutOutlookCard(ctx: CanvasRenderingContext2D, model: OutlookCardModel, format: CardFormat, fontFamily: string): OutlookCardLayout {
  const sizes = titleTries(ctx, fontFamily, posterFrame(format), model.title, L[format].outlookTitle.sizes);
  const tries: { titleSize: number; bodyLines: number }[] = sizes.map(titleSize => ({ titleSize, bodyLines: L.lead.maxLines }));
  tries.push({ titleSize: sizes[sizes.length - 1], bodyLines: 1 });
  let layout = measure(ctx, model, format, fontFamily, tries[0]);
  for (const fit of tries.slice(1)) {
    if (layout.window.h >= L.window.minHeight) break;
    layout = measure(ctx, model, format, fontFamily, fit);
  }
  return layout;
}

/** Paints the card measured by `layoutOutlookCard`. Returns every text run with the box it was fitted to. */
export function drawOutlookCard(ctx: CanvasRenderingContext2D, layout: OutlookCardLayout, model: OutlookCardModel, art: OutlookCardArt, env: CardEnv): TextRun[] {
  const frame = posterFrame(layout.format);
  const painter = paintPoster(ctx, env, frame, { top: layout.top, foot: layout.foot, accent: model.accent, logo: art.logo });
  drawLadderBars(ctx, painter, layout.ladder, L.ladder);
  drawChipBacks(ctx, painter, layout.chips, L.chips);
  drawMapWindow(ctx, painter, layout.window, { image: art.window, marker: art.marker, chip: model.windowChip }, L.window);
  paintPosterText(painter, layout.lines);
  return painter.runs;
}
