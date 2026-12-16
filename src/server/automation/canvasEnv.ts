import path from 'node:path';
import { GlobalFonts, Path2D, createCanvas, loadImage } from '@napi-rs/canvas';
import type { CardEnv } from '@/components/Automation/daily/painter';

const FONT_FAMILY = 'Sora';
const FONT_DIR = path.join(process.cwd(), 'node_modules/@fontsource/sora/files');
// 500 and 800 are the alert card's (its "when" line and its title).
for (const weight of [300, 400, 500, 600, 700, 800]) {
  GlobalFonts.registerFromPath(path.join(FONT_DIR, `sora-latin-${weight}-normal.woff`), FONT_FAMILY);
}

// @napi-rs/canvas implements the DOM canvas API with its own types; the card code is written against the DOM ones.
export const env: CardEnv = {
  createCanvas(width, height) {
    const canvas = createCanvas(width, height);
    return { canvas: canvas as unknown as CanvasImageSource, ctx: canvas.getContext('2d') as unknown as CanvasRenderingContext2D };
  },
  Path2D: Path2D as unknown as CardEnv['Path2D'],
  fontFamily: FONT_FAMILY,
};

const LOGO_PATH = path.join(process.cwd(), 'public/assets/EdgeWARN-2026.png');
let logo: Promise<CanvasImageSource | undefined> | null = null;

/** Decoded once per process. A missing file only drops the logo from the card. */
export function loadLogo(): Promise<CanvasImageSource | undefined> {
  logo ??= loadImage(LOGO_PATH).then(image => image as unknown as CanvasImageSource, () => undefined);
  return logo;
}
