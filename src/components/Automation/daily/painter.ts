import { CARD_COLORS, CARD_LAYOUT } from './cardLayout';
import { CARD_ICONS } from './icons';
import type { CardIcon } from './model';
import { fitLine } from './textLayout';

/**
 * Canvas 2D helpers shared by the feed post and the story. No DOM, React or Next:
 * the server hands in its canvas factory, `Path2D` and the registered font.
 */
export interface CardEnv {
  createCanvas(width: number, height: number): { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D };
  Path2D: new (path: string) => Path2D;
  fontFamily: string;
  /** The EdgeWARN mark; left out, the card draws without it. */
  logo?: CanvasImageSource;
}

export interface Box { x: number; y: number; w: number; h: number }

/** One `fillText` call and the box it was laid out in, in draw order. */
export interface TextRun { text: string; box: Box }

type Align = 'left' | 'center' | 'right';

const L = CARD_LAYOUT;
const C = CARD_COLORS;

export const lineBox = (size: number) => size * 1.25;

export class Painter {
  readonly runs: TextRun[] = [];
  readonly ctx: CanvasRenderingContext2D;
  readonly env: CardEnv;

  constructor(ctx: CanvasRenderingContext2D, env: CardEnv) {
    this.ctx = ctx;
    this.env = env;
  }

  font(size: number, weight: number, tracking = 0) {
    this.ctx.font = `${weight} ${size}px ${this.env.fontFamily}`;
    if ('letterSpacing' in this.ctx) this.ctx.letterSpacing = `${tracking * size}px`;
  }

  /** Draws one line inside `box`, vertically centred on `y` (or on its alphabetic baseline). Trimmed to fit. */
  text(text: string, box: Box, y: number, align: Align, color: string, baseline: CanvasTextBaseline = 'middle'): number {
    const { ctx } = this;
    const fitted = fitLine(ctx, text, box.w);
    if (!fitted) return 0;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    const x = align === 'left' ? box.x : align === 'right' ? box.x + box.w : box.x + box.w / 2;
    ctx.fillText(fitted, x, y);
    this.runs.push({ text: fitted, box });
    return ctx.measureText(fitted).width;
  }

  roundedRect(x: number, y: number, w: number, h: number, r: number) {
    const { ctx } = this;
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  /** Frosted glass: the backdrop blurred inside a rounded rect, tinted, with a hairline edge. */
  glass(backdrop: CanvasImageSource, x: number, y: number, w: number, h: number) {
    const { ctx } = this;
    ctx.save();
    this.roundedRect(x, y, w, h, L.radius);
    ctx.clip();
    ctx.filter = `blur(${L.glassBlur}px)`;
    ctx.drawImage(backdrop, 0, 0);
    ctx.filter = 'none';
    ctx.fillStyle = C.glass;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    ctx.lineWidth = L.edgeWidth;
    ctx.strokeStyle = C.glassEdge;
    this.roundedRect(x + L.edgeWidth / 2, y + L.edgeWidth / 2, w - L.edgeWidth, h - L.edgeWidth, L.radius);
    ctx.stroke();
  }

  /** A stroked arrow centred on (`cx`, `cy`), `degrees` clockwise from pointing up. */
  arrow(cx: number, cy: number, size: number, degrees: number, color: string) {
    const { ctx } = this;
    const half = size / 2;
    const head = size * L.strip.wind.head;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.strokeStyle = color;
    ctx.lineWidth = L.icon.stroke;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, half);
    ctx.lineTo(0, -half);
    ctx.moveTo(-head, -half + head);
    ctx.lineTo(0, -half);
    ctx.lineTo(head, -half + head);
    ctx.stroke();
    ctx.restore();
  }

  icon(name: CardIcon, x: number, y: number, size: number, color: string, stroke: number = L.icon.stroke, fill?: string) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / L.icon.viewBox, size / L.icon.viewBox);
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (fill) ctx.fillStyle = fill;
    for (const path of CARD_ICONS[name]) {
      const shape = new this.env.Path2D(path);
      if (fill) ctx.fill(shape);
      ctx.stroke(shape);
    }
    ctx.restore();
  }
}
