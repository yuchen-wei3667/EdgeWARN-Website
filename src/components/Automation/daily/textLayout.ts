/** Text fitting for the card: every run is measured against its box, and nothing is drawn past it. */

const ELLIPSIS = '…';

type Measure = Pick<CanvasRenderingContext2D, 'measureText'>;

function width(ctx: Measure, text: string): number {
  return ctx.measureText(text).width;
}

/** Greedy wrap. A word wider than the line is kept on a line of its own; `fitLine` trims it later. */
function wrapGreedy(ctx: Measure, words: string[], maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && width(ctx, next) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** One line, cut at a word with an ellipsis when it is too wide; a single long word is cut mid-word. */
export function fitLine(ctx: Measure, text: string, maxWidth: number): string {
  if (width(ctx, text) <= maxWidth) return text;
  const parts = words(text);
  while (parts.length > 1) {
    parts.pop();
    const candidate = `${parts.join(' ').replace(/[,;:.!?–—-]+$/, '')}${ELLIPSIS}`;
    if (width(ctx, candidate) <= maxWidth) return candidate;
  }
  let word = parts[0] ?? '';
  while (word && width(ctx, `${word}${ELLIPSIS}`) > maxWidth) word = word.slice(0, -1);
  return word ? `${word}${ELLIPSIS}` : '';
}

/**
 * Break `text` into near-equal lines no wider than `maxWidth`. Null when it
 * needs more than `maxLines`, or a word is wider than a line, so the caller
 * can try a smaller size.
 */
export function wrapBalanced(ctx: Measure, text: string, maxWidth: number, maxLines: number): string[] | null {
  const parts = words(text);
  if (!parts.length) return [];
  if (parts.some(word => width(ctx, word) > maxWidth)) return null;
  const greedy = wrapGreedy(ctx, parts, maxWidth);
  if (greedy.length > maxLines) return null;
  if (greedy.length === 1) return greedy;
  // The narrowest width that still needs no more lines than the greedy wrap.
  let low = Math.max(...parts.map(word => width(ctx, word)));
  let high = maxWidth;
  while (high - low > 1) {
    const middle = (low + high) / 2;
    if (wrapGreedy(ctx, parts, middle).length <= greedy.length) high = middle;
    else low = middle;
  }
  return wrapGreedy(ctx, parts, high);
}

/**
 * Wrap into at most `maxLines`. Past that the text is cut at the last
 * sentence that fits; if not even the first sentence fits, its last line
 * ends in an ellipsis. Every returned line fits `maxWidth`.
 */
export function wrapClamped(ctx: Measure, text: string, maxWidth: number, maxLines: number): string[] {
  if (maxLines <= 0) return [];
  const all = wrapGreedy(ctx, words(text), maxWidth);
  if (all.length <= maxLines) return all.map(line => fitLine(ctx, line, maxWidth));
  const sentences = text.trim().match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [text];
  let kept = '';
  for (const sentence of sentences) {
    const next = `${kept} ${sentence.trim()}`.trim();
    if (wrapGreedy(ctx, words(next), maxWidth).length > maxLines) break;
    kept = next;
  }
  if (kept) return wrapGreedy(ctx, words(kept), maxWidth).map(line => fitLine(ctx, line, maxWidth));
  const lines = all.slice(0, maxLines);
  lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[,;:.!?–—-]+$/, '')}${ELLIPSIS}`;
  return lines.map(line => fitLine(ctx, line, maxWidth));
}
