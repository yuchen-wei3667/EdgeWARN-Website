import type { ChipStyle, HeaderStyle, LadderStyle, MapWindowStyle, TextStyle } from '../shared/cardChrome';
import { CARD_FORMATS, CARD_WIDTH, type CardFormat } from '../shared/cardFormat';

/**
 * Geometry and colour of the `/automation/outlooks` and `/automation/mds` cards: a dark poster with the words
 * first, a rounded window onto the map, then the scale. Card pixels. The MD card reads
 * the same poster tokens and adds its own (`MD_CARD_LAYOUT`).
 *
 * One spacing scale: `gap` between blocks, `stackGap` inside a text stack, `tightGap` between a label and
 * what it labels. Nothing is set under `minText` (about 11 pt on a phone).
 */

export const POSTER_COLORS = {
  /** The field: a vertical gradient from `fieldTop` to `field`. */
  field: '#0b1220',
  fieldTop: '#121b2d',
  ink: '#f3f6fa',
  /** Unlit ladder rungs, chip and tile backgrounds, the ring's track. */
  stepOff: 'rgba(255, 255, 255, 0.14)',
  windowGround: '#0f1724',
  /** The accent and swatches when nothing is outlined. */
  quietAccent: '#3a4558',
  homeFill: '#ffffff',
  homeRing: '#000000',
} as const;

const title = (sizes: readonly number[]) => ({ sizes, weight: 800, leading: 0.96, tracking: -0.025, maxLines: 2 });

/** What changes between the post and the story: the height, the safe areas and the title sizes. */
const FORMATS = {
  post: { ...CARD_FORMATS.post, outlookTitle: title([128, 112, 96]), mdTitle: title([104, 96, 88]) },
  story: { ...CARD_FORMATS.story, outlookTitle: title([144, 128, 112]), mdTitle: title([116, 104, 96]) },
} as const satisfies Record<CardFormat, unknown>;

const HEADER: HeaderStyle = {
  logo: 72,
  logoRadius: 0.22,
  gap: 16,
  brand: { size: 34, weight: 600, leading: 1.15, tracking: -0.01 },
  secondary: { size: 30, weight: 500, leading: 1.25, tracking: 0 },
  secondaryMaxLines: 2,
};

const WINDOW: MapWindowStyle = {
  radius: 24,
  edge: 2,
  ground: POSTER_COLORS.windowGround,
  marker: { radius: 11, ring: 5 },
  chip: { size: 30, weight: 500, leading: 1.3, tracking: 0, inset: 20, padX: 18, padY: 8, radius: 12 },
  chipAt: 'top',
};

const LADDER: LadderStyle = {
  bar: 22,
  gap: 8,
  labelGap: 10,
  label: { size: 30, weight: 500, leading: 1.25, tracking: 0 },
  labelOnWeight: 700,
  off: POSTER_COLORS.stepOff,
  pastOpacity: 0.45,
};

const CHIPS: ChipStyle = {
  text: { size: 30, weight: 600, leading: 1.25, tracking: 0 },
  valueWeight: 800,
  padX: 20,
  padY: 10,
  radius: 14,
  gap: 16,
  swatch: 26,
  swatchRadius: 6,
  swatchGap: 10,
  hatch: { line: 4, spacing: 10, color: POSTER_COLORS.ink },
  background: POSTER_COLORS.stepOff,
};

export const POSTER_LAYOUT = {
  width: CARD_WIDTH,
  pad: 64,
  gap: 36,
  stackGap: 16,
  tightGap: 10,
  minText: 30,
  /** Opacity of secondary text. */
  quiet: 0.72,
  header: HEADER,
  kicker: { size: 32, weight: 700, leading: 1.2, tracking: 0.08 } satisfies TextStyle,
  accent: { w: 120, h: 10 },
  lead: { size: 44, weight: 600, leading: 1.18, tracking: -0.01, maxLines: 2 },
  body: { size: 34, weight: 400, leading: 1.28, tracking: 0, maxLines: 2 },
  window: { ...WINDOW, minHeight: 380, labelScale: 2 },
  ladder: LADDER,
  chips: CHIPS,
  foot: { size: 30, weight: 400, leading: 1.25, tracking: 0 } satisfies TextStyle,
  /** The home point's dot before the footer's left line. */
  footDot: { radius: 9, ring: 5, gap: 10 },
  post: FORMATS.post,
  story: FORMATS.story,
} as const;

/** The map windows' framing. */
export const OUTLOOK_MAP = {
  /** The lower 48, always shown whole in the national mode. */
  conus: { west: -125, south: 24, east: -66.5, north: 49.5 },
  maxZoom: 9,
  fillOpacity: 0.5,
  /** Each level's outline, in card pixels. */
  line: 3,
} as const;

/** JPEG quality (0-100) of both cards. */
export const POSTER_JPEG_QUALITY = 92;

/** What the MD card adds to the poster: the watch ring, the post's metric list and the story's tiles. */
export const MD_CARD_LAYOUT = {
  ring: { size: 150, stroke: 18, number: { size: 44, weight: 800, leading: 1.1, tracking: -0.01 } satisfies TextStyle },
  /** The post: one line per metric, label left, value right, under "Chance of a watch". */
  list: {
    label: { size: 34, weight: 400, leading: 1.28, tracking: 0 } satisfies TextStyle,
    value: { size: 34, weight: 700, leading: 1.28, tracking: 0 } satisfies TextStyle,
    lineGap: 4,
  },
  /** The story: tiles three across. */
  tiles: {
    columns: 3,
    padX: 22,
    padY: 18,
    radius: 14,
    label: { size: 30, weight: 500, leading: 1.25, tracking: 0 } satisfies TextStyle,
    value: { size: 38, weight: 700, leading: 1.2, tracking: -0.01 } satisfies TextStyle,
  },
  map: {
    /** Share of the window kept clear round the MD's outline. */
    padding: 0.25,
    maxZoom: 8,
    fillOpacity: 0.16,
    halo: 11,
    line: 6,
    dash: [18, 10],
  },
  /** The SPC MD red the map uses, for a concern with no watch colour of its own. */
  fallbackAccent: '#ef4444',
} as const;
