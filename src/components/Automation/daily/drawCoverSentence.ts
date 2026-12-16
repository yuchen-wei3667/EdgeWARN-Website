import { RAIN_BAR } from '@/config/automation';
import { CARD_VARIETY } from './cardLayout';
import { copyRuns } from './copy';
import { beginCover, U, type CoverFrame } from './coverFrame';
import type { DailyCardModel } from './model';
import type { CardEnv, TextRun } from './painter';

/**
 * Layout D, "Sentence": one plain sentence set as large as it fits, its figures bold, and three
 * numbers at the foot over a rule. The sentence covers the sky top to foot, so the sun disc is left
 * out and the marks are kept faint.
 */

const D = CARD_VARIETY.sentence;

/** A word, made of bold and regular pieces ("80%" then "."), never broken. */
interface Word { pieces: { text: string; bold: boolean; width: number }[]; width: number }

/** The sentence's words in lines no wider than `measure`; a last line of one word takes one more from above. */
function wrapWords(f: CoverFrame, text: string, size: number, measure: number): { lines: Word[][]; space: number } {
  const { p } = f;
  const words: Word[] = [];
  let open = false;
  for (const run of copyRuns(text)) {
    p.font(size, run.bold ? D.bold : D.weight, D.tracking);
    const parts = run.text.split(/(\s+)/);
    parts.forEach((part, index) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { open = false; return; }
      const piece = { text: part, bold: run.bold, width: p.ctx.measureText(part).width };
      // A piece that touches the one before it (no space between runs) joins its word.
      if (open && index === 0 && words.length) {
        const last = words[words.length - 1];
        last.pieces.push(piece);
        last.width += piece.width;
      } else {
        words.push({ pieces: [piece], width: piece.width });
      }
      open = true;
    });
  }
  p.font(size, D.weight, D.tracking);
  const space = p.ctx.measureText(' ').width;
  const lines: Word[][] = [];
  let line: Word[] = [];
  let width = 0;
  for (const word of words) {
    const next = line.length ? width + space + word.width : word.width;
    if (line.length && next > measure) {
      lines.push(line);
      line = [word];
      width = word.width;
    } else {
      line.push(word);
      width = next;
    }
  }
  if (line.length) lines.push(line);
  const lineWidth = (items: Word[]) => items.reduce((sum, item) => sum + item.width, 0) + space * Math.max(0, items.length - 1);
  if (lines.length > 1 && lines.at(-1)!.length === 1 && lines.at(-2)!.length > 2) {
    const moved = [lines.at(-2)!.at(-1)!, ...lines.at(-1)!];
    if (lineWidth(moved) <= measure) {
      lines[lines.length - 2] = lines.at(-2)!.slice(0, -1);
      lines[lines.length - 1] = moved;
    }
  }
  return { lines, space };
}

export function drawSentenceCover(ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv): TextRun[] {
  const f = beginCover(ctx, model, env, { sun: false, marks: D.marks });
  const { p, design } = f;
  const s = D.strip;

  // The foot first: three moments over a rule, `below` above the footer.
  const labelHeight = s.label * U * CARD_VARIETY.leading;
  const valueHeight = s.value.size * U * CARD_VARIETY.leading;
  const stripBottom = f.bottom - s.below * U;
  const valuesTop = stripBottom - valueHeight;
  const labelsTop = valuesTop - labelHeight;
  const ruleTop = labelsTop - s.pad * U - s.rule * U;
  ctx.fillStyle = f.ink();
  ctx.fillRect(f.left, ruleTop, f.width, s.rule * U);
  const gap = s.gap * U;
  const column = (f.width - gap * 2) / 3;
  [design.moments[0], design.moments[1], design.moments[3]].forEach((moment, index) => {
    const x = f.left + index * (column + gap);
    const hour = design.hours.find(item => item.hour === moment.hour);
    const chance = hour?.chance ?? 0;
    const value = chance >= RAIN_BAR.likely ? `${chance}%` : hour?.temp != null ? `${hour.temp}°` : '–';
    p.font(s.label * U, 400);
    p.text(moment.label, { x, y: labelsTop, w: column, h: labelHeight }, labelsTop + labelHeight / 2, 'left', f.ink());
    p.font(s.value.size * U, s.value.weight, s.value.tracking);
    p.text(value, { x, y: valuesTop, w: column, h: valueHeight }, valuesTop + valueHeight / 2, 'left', f.ink());
  });

  // The sentence, at the largest size that fits above the rule.
  const top = f.top + D.top * U;
  const room = ruleTop - top - gap;
  let size: number = D.sizes[D.sizes.length - 1] * U;
  let layout = wrapWords(f, design.copy, size, f.width);
  for (const candidate of D.sizes) {
    const wrapped = wrapWords(f, design.copy, candidate * U, f.width);
    if (wrapped.lines.length * candidate * U * D.leading <= room) {
      size = candidate * U;
      layout = wrapped;
      break;
    }
  }
  const lineHeight = size * D.leading;
  const fitting = layout.lines.slice(0, Math.max(1, Math.floor(room / lineHeight)));
  fitting.forEach((line, index) => {
    const y = top + index * lineHeight;
    let x = f.left;
    for (const word of line) {
      for (const piece of word.pieces) {
        p.font(size, piece.bold ? D.bold : D.weight, D.tracking);
        const w = Math.min(piece.width + 1, f.left + f.width - x);
        p.text(piece.text, { x, y, w, h: lineHeight }, y + lineHeight / 2, 'left', f.ink());
        x += piece.width;
      }
      x += layout.space;
    }
  });
  return p.runs;
}
