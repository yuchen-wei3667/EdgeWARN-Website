import type { CoverTheme } from './model';

/**
 * Geometry and colour of the morning card. Every size the renderer uses is named here, in card pixels.
 *
 * The warning-day feed post, "Horizon", is `CARD_COVER` and `COVER_PALETTES`. `CARD_LAYOUT` and
 * `CARD_COLORS` are the story's ("The verdict"), which sizes type from a 40 px base.
 */

const BASE = 40;

/** The follow promo, on the story's foot and over the feed cover's. */
export const FOLLOW_TEXT = 'DM to add your events | Follow for more weather updates!';

/**
 * The feed post, always 1080×1350 (4:5). The top `horizon` px are the sky at the walk in, the rest is
 * solid ground. Everything that matters sits inside `margin`, so the profile grid's 3:4 crop keeps it.
 */
export const CARD_COVER = {
  margin: 70,
  horizon: 760,
  /** Share of the ink's opacity for secondary text. */
  quietAlpha: 0.74,
  header: { logo: 84, logoRadius: 0.22, gap: 22, date: { size: 34, weight: 400, leading: 1.2 }, place: { size: 30, weight: 400, leading: 1.25 } },
  /**
   * The main element stands on the horizon, its last line's box `gap` above it. It is set at `size` and
   * shrunk to fit `measure` wide and the room under the header (`headerGap` below it). A warning's name
   * may take two lines. The kicker over it is a share of its size.
   */
  main: {
    size: 380, weight: 700, leading: 0.86, tracking: -0.04, measure: 940, gap: 34, headerGap: 60,
    kicker: { scale: 0.42, tracking: -0.025, gap: 0.08 },
  },
  /** On a quiet day the headline is the main element, wrapped to at most `maxLines`, tried at each size. */
  quietMain: { sizes: [100, 88, 76], weight: 700, leading: 1.02, tracking: -0.035, maxLines: 3 },
  land: { padTop: 52, gap: 14 },
  head: { size: 56, weight: 600, leading: 1.1, tracking: -0.02, maxLines: 2 },
  advice: { size: 38, weight: 400, leading: 1.35, maxLines: 2 },
  /** Three columns; a quiet day sets the values larger, since nothing else on the ground is big. */
  moments: {
    gap: 30,
    label: { size: 32, weight: 400, leading: 1.3 },
    value: { size: 64, weight: 600, leading: 1.1, tracking: -0.02 },
    quietValue: { size: 104, weight: 700, leading: 1.1, tracking: -0.035 },
  },
  /** A warning day's one action, under a rule, in place of the moments. */
  action: { gap: 30, rule: 6, pad: 24, size: 56, weight: 700, leading: 1.1, tracking: -0.02, maxLines: 2 },
  /** The footer line, its bottom on the bottom margin: the cover's follow promo (`FOLLOW_TEXT`). */
  footer: { size: 30, weight: 600, leading: 1.25 },
  /**
   * The swipe cue: a `landAccent` tab with chevrons, flush with the right edge, on every slide with
   * one after it. It stands in the sky, its bottom `below` under the horizon: the rain band and the
   * flagged blocks (24 px past the margin) start lower, and `width` keeps it out of the margin's text.
   * An `edge` of ground colour keeps it visible where the sky is the accent's own colour (the warning's yellow).
   */
  swipe: { width: 66, height: 160, below: 24, icon: 52, edge: 4 },
  /** Stand-ins for weather in the sky, drawn from a seed so a day always draws the same. */
  sky: {
    sun: { x: 900, y: 260, r: 76 },
    warmSun: { x: 910, y: 210, r: 104 },
    glow: { scale: 3.4, alpha: 0.75 },
    cloud: { count: 7, spreadX: 1300, offsetX: -100, top: 80, spreadY: 0.7, rx: [260, 520], ry: [50, 100], alpha: [0.04, 0.09] },
    rain: { count: 60, spreadX: 1200, length: [50, 110], slant: 0.3, width: 4, alpha: [0.2, 0.5] },
    snow: { count: 90, r: [3, 10], alpha: [0.35, 0.8] },
    wind: { count: 9, top: 60, spreadY: 0.8, spreadX: 700, offsetX: -100, length: [300, 700], lift: [30, 60], width: 5, alpha: [0.25, 0.55] },
  },
} as const;

/**
 * Colour on the ground of all three slides. A temperature takes its colour from `temps` (°F stops,
 * blended between), so cold reads blue and warm reads orange on every slide; rain, wind and the sky
 * icons take theirs from the rest. `dark` is for the dark grounds, `light` for the white snow ground;
 * each keeps 4.5:1 on its ground, and 3:1 on the flagged rows' faint block (tinted text is 52 px bold or larger).
 */
export const SLIDE_TINTS = {
  dark: {
    temps: [[10, '#C3CCFF'], [32, '#9AD4FF'], [45, '#86E3D2'], [58, '#C9EC8E'], [68, '#FFE38A'], [78, '#FFC47E'], [88, '#FFAC8E'], [98, '#FFA0A0']],
    rain: '#7CCFFF', wind: '#7FE8D6', sun: '#FFD95E', moon: '#FFE7A3', cloud: '#C9D8F0',
  },
  light: {
    temps: [[10, '#3B4CC0'], [32, '#1D5F9E'], [45, '#0F6B5E'], [58, '#4A6512'], [68, '#7A5A00'], [78, '#8F4A08'], [88, '#A33A1C'], [98, '#A32020']],
    rain: '#1D4F80', wind: '#0F6B5E', sun: '#8A5A00', moon: '#8A5A00', cloud: '#4A5A6B',
  },
} as const satisfies Record<string, { temps: readonly (readonly [number, string])[]; rain: string; wind: string; sun: string; moon: string; cloud: string }>;

/**
 * Ground colours per theme. `sky` runs top to bottom down to the horizon; `ink` is text in the sky,
 * `landInk` text on the ground. Text keeps at least 7:1 on its ground; `accent` (rain, snow) is for
 * marks only. Yellow is the warning theme alone, so it takes no `tint`: its ground stays yellow and black.
 *
 * The slides mark the ground too: `landAccent` is the swipe cue, whose text is set in `land`, so `land`
 * keeps 7:1 on it, and, faint, the rain window and the flagged days' blocks; `landSun` is the sun drawn
 * on the ground (3:1). The sky `accent` cannot do either: on some grounds it vanishes (`#0E3A75` on `#14335A`).
 */
export const COVER_PALETTES: Record<CoverTheme, {
  sky: readonly [string, string]; ink: string; land: string; landInk: string; accent: string; flake: string; sun: string; glow: string;
  landAccent: string; landSun: string; tint: keyof typeof SLIDE_TINTS | null;
}> = {
  clearCold: { sky: ['#7FB6E6', '#CFE4F6'], ink: '#0B1F36', land: '#14335A', landInk: '#EEF5FB', accent: '#0E3A75', flake: '#0E3A75', sun: '#FFF4D2', glow: '#FFFFFF', landAccent: '#9DCCF3', landSun: '#FFE7A3', tint: 'dark' },
  clearWarm: { sky: ['#F7D58B', '#F3A261'], ink: '#2B1708', land: '#4A2410', landInk: '#FCEBD6', accent: '#9A2F0E', flake: '#9A2F0E', sun: '#FFF6D6', glow: '#FFF1C2', landAccent: '#F4B56E', landSun: '#FFE7A3', tint: 'dark' },
  overcast: { sky: ['#5C6875', '#3F4954'], ink: '#F3F6F9', land: '#2E353D', landInk: '#F3F6F9', accent: '#CFE6FA', flake: '#CFE6FA', sun: '#F3F6F9', glow: '#F3F6F9', landAccent: '#A9D4F5', landSun: '#FFE7A3', tint: 'dark' },
  rain: { sky: ['#17384A', '#0E2431'], ink: '#EAF4FA', land: '#07141C', landInk: '#EAF4FA', accent: '#5CC8FF', flake: '#5CC8FF', sun: '#EAF4FA', glow: '#EAF4FA', landAccent: '#5CC8FF', landSun: '#FFE7A3', tint: 'dark' },
  snow: { sky: ['#A9B8C6', '#BFCAD5'], ink: '#152331', land: '#FFFFFF', landInk: '#152331', accent: '#1D4F80', flake: '#FFFFFF', sun: '#FFFFFF', glow: '#FFFFFF', landAccent: '#1D4F80', landSun: '#A86E00', tint: 'light' },
  warning: { sky: ['#FBBF24', '#FBBF24'], ink: '#1A1200', land: '#1A1200', landInk: '#FBBF24', accent: '#1A1200', flake: '#1A1200', sun: '#1A1200', glow: '#1A1200', landAccent: '#FBBF24', landSun: '#FBBF24', tint: null },
};
/** White marks in the sky: clouds and wind. */
export const COVER_MARK = '#FFFFFF';

/**
 * The five cover layouts on the adaptive sky (sky ribbon, range, dial, sentence, timetable). Sizes are in
 * container units: `unit` px is 1% of the card's width. A block without its own `leading` takes the page's.
 */
export const CARD_VARIETY = {
  unit: 10.8,
  pad: 6.5,
  leading: 1.55,
  /** WCAG AA for the footer's size: the sky's ends are pulled until the ink reaches it. */
  minContrast: 4.5,
  /** The sun disc: `x` share of the width, `y` percent of the height less `climb` per degree of altitude; disc, edge and glow radii. */
  sun: { x: 0.82, y: 34, climb: 0.8, disc: 3.2, edge: 0.2, glow: 26 },
  header: { logo: 7.8, radius: 1.7, gap: 2, size: 3.1, leading: 1.2, placeAlpha: 0.74 },
  footer: { size: 2.5, weight: 600, gap: 3, chevronTracking: -0.3 },
  /** A: the day's sky 6 AM to 9 PM as one band, the moments' figures on it. */
  ribbon: {
    head: { top: 9, size: 9.2, weight: 700, leading: 1.02, tracking: -0.035, maxLines: 3 },
    height: 31, radius: 2.2, edge: 0.2, wash: 0.1,
    tick: {
      top: 2,
      temp: { size: 6, weight: 700, leading: 1, tracking: -0.03 },
      label: { size: 2.5, weight: 600, gap: 0.9 },
      sub: { size: 2.3, weight: 400, gap: 0.2, alpha: 0.88 },
      shadow: { y: 0.15, blur: 0.9, alpha: 0.3 },
    },
    hours: { size: 2.4, alpha: 0.7, gap: 1.2, below: 4 },
  },
  /** B: the high and low set huge, today's range against yesterday's and tomorrow's. */
  range: {
    top: 6,
    high: { size: 31, weight: 800, leading: 0.86, tracking: -0.05 },
    low: { size: 13, weight: 300, tracking: -0.04, alpha: 0.8, gap: 4 },
    scale: { top: 7, gap: 2.2, label: 19, labelGap: 2, track: 4.4, todayTrack: 6.6, trackAlpha: 0.14, otherAlpha: 0.34 },
    row: { size: 2.8, weight: 400 },
    today: { size: 3.2, weight: 700 },
    end: { size: 2.6, weight: 700, inset: 1.4 },
    axis: { size: 2.3, alpha: 0.6 },
    head: { top: 7, size: 6.4, weight: 700, leading: 1.08, tracking: -0.025, maxLines: 2 },
    advice: { top: 2, size: 3.4, leading: 1.35, alpha: 0.82, maxLines: 2 },
  },
  /** C: the day as a dial, one segment an hour, drawn in its own 1000-unit box. */
  dial: {
    top: 4,
    head: { top: 3, size: 7.2, weight: 700, leading: 1.06, tracking: -0.03, maxLines: 2 },
    advice: { top: 2, size: 3.4, leading: 1.35, alpha: 0.8, maxLines: 2 },
  },
  /** D: one sentence set large, three numbers at its foot; the marks are kept faint behind it. */
  sentence: {
    top: 11, sizes: [10.4, 9.2, 8, 7], weight: 600, bold: 800, leading: 1.04, tracking: -0.04, marks: 0.45,
    strip: { rule: 0.3, pad: 3, gap: 3, below: 4, label: 2.8, value: { size: 6, weight: 700, tracking: -0.03 } },
  },
  /** E: the school day as planner rows; likely rain is a band behind the rows it covers. */
  timetable: {
    head: { top: 5.5, size: 7.6, weight: 700, leading: 1.05, tracking: -0.03, maxLines: 2 },
    rows: { top: 4, leading: 1.2, radius: 2, wash: 0.09, rule: 0.2, ruleAlpha: 0.16, pad: 2, gap: 2, time: 15, icon: 8, temp: 13, wetRadius: 1.6 },
    time: { size: 3, weight: 600 },
    label: { size: 3.4, weight: 600 },
    sub: { size: 2.5, weight: 400, alpha: 0.72 },
    temp: { size: 5.6, weight: 700, tracking: -0.03 },
    icon: 6.4,
    note: { top: 3, size: 3.2, leading: 1.35, below: 2, maxLines: 2 },
  },
} as const;

/**
 * What slides 2 and 3 share with each other:
 * the cover's margin and palette, a one-line header (date left, the slide's name right), and one
 * sentence in a sky band that ends `below` under it. Three type sizes: 34, 52 and 80.
 */
export const CARD_SLIDE = {
  header: { size: 34, weight: 600, nameWeight: 400, leading: 1.25 },
  headline: { size: 80, weight: 700, leading: 1.05, tracking: -0.03, maxLines: 2, gap: 30, below: 40 },
} as const;

/** Slide 2: five rows, the rain window as one tinted band behind its rows, then the heads-up line. */
export const CARD_HOURLY = {
  top: 40,
  /** Each row's height, and its parts' tops inside it. */
  row: {
    height: 128,
    label: { top: 14, size: 52, weight: 600, leading: 1.1, tracking: -0.015 },
    sub: { top: 72, size: 34, weight: 400, leading: 1.25 },
    temp: { top: 20, size: 80, weight: 700, leading: 1.05, tracking: -0.03 },
    /** The icon's left edge is `fromRight` in from the right margin. */
    icon: { top: 22, size: 72, fromRight: 250, stroke: 2 },
  },
  /** The band reaches `inset` past the margins; its last line names the window and peak. */
  band: { pad: 10, inset: 24, radius: 24, alpha: 0.16, line: { height: 72, size: 52, weight: 600, leading: 1.1, tracking: -0.015 } },
  headsUp: { gap: 24, size: 34, weight: 400, leading: 1.35 },
} as const;

/**
 * Slide 3: one row per day, its name, sky and high on one baseline. A flagged row is `flagRows` rows
 * tall on a faint `landAccent` block (the hourly rain band's), with the reason in place of the high
 * and one line of what to do under it.
 */
export const CARD_WEEK = {
  top: 30,
  /** Room kept over the footer. */
  bottomGap: 40,
  /** A quiet row's most height; rows share what the slide leaves. */
  maxRow: 124,
  flagRows: 1.75,
  /** The baseline sits this share of the type size under the line's middle, so the caps centre on it. */
  capDrop: 0.36,
  /** The note's middle, in quiet-row heights under the line's. */
  noteDrop: 0.66,
  /** Name and figure share one size, so the headline stays the slide's largest type. */
  name: { size: 52, weight: 600, leading: 1.1, tracking: -0.015 },
  figure: { size: 52, weight: 700, leading: 1.1, tracking: -0.02 },
  sub: { size: 34, weight: 400, leading: 1.25, gap: 14 },
  note: { size: 34, weight: 400, leading: 1.25 },
  block: { inset: 24, pad: 6, radius: 24, alpha: 0.16 },
  /** "Weekend" and "Back to school", each with a rule to the right margin. */
  separator: { height: 64, size: 34, weight: 400, leading: 1.25, gap: 24, rule: 2, alpha: 0.25, labelTop: 16 },
  calm: { size: 52, weight: 600, leading: 1.1, tracking: -0.015 },
  /** Filled weather marks centred `x` from the left margin, past the longest day name; shape ratios are shares of `size`. */
  mark: {
    x: 340,
    size: 26,
    lift: 4,
    /** The moon is a disc with a bite of the row's ground taken out of it. */
    moon: { bite: { dx: 0.48, dy: -0.32, r: 0.84 } },
    /** A cloud is three lobes on a rounded base: `[dx, dy, rx, ry]` each. */
    cloud: {
      scale: 1.1,
      lobes: [[-0.62, 0.22, 0.66, 0.5], [0.05, -0.12, 0.82, 0.72], [0.78, 0.26, 0.6, 0.46]],
      base: { dx: -1.1, dy: 0.1, w: 2.3, h: 0.62, r: 0.3 },
      alpha: 0.6,
    },
    /** Cloud with sun: the sun up and right, the cloud over it. */
    cloudSun: { sun: { dx: 0.55, dy: -0.45, r: 0.62 }, cloud: { dx: -0.1, dy: 0.2, scale: 0.92 } },
    /**
     * Rain is `columns` even, slanted drops `gap` apart under a lifted cloud, starting `top` under the
     * centre with the middle one `stagger` lower, so they read as falling rather than as a comb. Snow
     * is the same columns as two staggered rows of dots, `rows` apart.
     */
    rain: { cloud: { dy: -0.3, scale: 1.05 }, columns: 3, gap: 0.78, top: 0.6, stagger: 0.24, length: 0.62, slant: 0.32, width: 6 },
    snow: { r: 0.16, rows: 0.46 },
  },
} as const;

export const CARD_LAYOUT = {
  width: 1080,
  height: 1350,
  pad: { top: 70, side: 70, bottom: 54 },
  /** Space between the stacked blocks. */
  gap: 38,
  radius: 28,
  glassBlur: 24,
  edgeWidth: 1.2,

  /** The logo, left of the date and place and as tall as both; its corner radius is a share of its side. */
  logo: { gap: 22, radius: 0.22 },

  /** Date and temperatures share one weight and one cap line. */
  top: {
    date: { size: BASE, weight: 600 },
    place: { size: Math.round(BASE * 0.82), weight: 400, gap: 8 },
    high: { size: 84, weight: 600, tracking: -0.03 },
    low: { size: Math.round(BASE * 0.95), weight: 400, gap: 18 },
  },

  chip: { size: Math.round(BASE * 0.72), weight: 600, padX: 30, height: 62, icon: 34, iconGap: 14 },

  verdict: {
    /** Tried in order until the title fits in `maxLines`. */
    sizes: [78, 64, 54],
    weight: 700,
    leading: 1.08,
    tracking: -0.025,
    maxLines: 3,
  },
  sub: { size: Math.round(BASE * 0.85), weight: 400, leading: 1.4, maxLines: 3, gap: 16 },
  /** What to wear and bring, right under the description and brighter than it. */
  advice: { size: Math.round(BASE * 0.85), weight: 600, leading: 1.4, maxLines: 2, gap: 10 },

  strip: {
    padTop: 30,
    padSide: 36,
    padBottom: 26,
    head: { size: Math.round(BASE * 0.66), weight: 600, noteWeight: 400 },
    headGap: 18,
    /** Hours already gone are drawn this faint. */
    pastAlpha: 0.4,
    columnGap: 7,
    barRadius: 8,
    /** A dry hour is a stub this tall, not nothing. */
    stubHeight: 6,
    /** A thunder hour carries a bolt above its bar. */
    bolt: { size: 24, gap: 6 },
    /**
     * Temperature bars stand on a baseline this many °F under the day's coolest hour, so the
     * coolest bar is still a bar; every `tickEvery`th one carries its value above it.
     */
    temp: { floorF: 10, value: { size: Math.round(BASE * 0.55), weight: 600 } },
    /** Each band is a bracket under the bars: a line with turned-up ends, inset so neighbours never touch. */
    bracket: { gap: 12, width: 2, tick: 8, inset: 4 },
    label: { size: Math.round(BASE * 0.55), weight: 400, gap: 8 },
    tick: { size: Math.round(BASE * 0.55), weight: 400, gap: 8 },
    /** Hour slots that carry a tick label. */
    tickEvery: 3,
    /**
     * Wind bars are sustained speed on a scale that tops out at the day's strongest gust but never under
     * `scaleMph`, so a calm day is not drawn as a gale; a gust is a cap this thick over its bar. The arrows
     * under the bars point where the air is going.
     */
    wind: { scaleMph: 20, gustCap: 4, arrow: 22, arrowGap: 10, head: 0.3 },
  },
  /** The story's bottom panel: the sun's arc over the day on the left, tomorrow on the right. */
  sky: {
    height: 200,
    padY: 18,
    padSide: 36,
    /** Share of the inner width the sun's arc takes; tomorrow gets the rest. */
    split: 0.54,
    /** Space either side of the hairline between the two halves. */
    gap: 30,
    divider: { width: 1.2, inset: 20 },
    /** The arc is a half ellipse `height` tall, drawn `inset` in from each end of the horizon line; the part of the day still ahead is dashed. */
    arc: { height: 82, width: 3, inset: 10, dash: [2, 9], dot: 9, dotRing: 7, endDot: 5 },
    horizon: { width: 1.5, gap: 8 },
    /** Under the horizon: a small label over a bold time at each end, `gap` below the line. */
    label: { size: Math.round(BASE * 0.55), weight: 400 },
    time: { size: Math.round(BASE * 0.7), weight: 600, gap: 12 },
    daylight: { size: Math.round(BASE * 0.6), weight: 400 },
    tomorrow: {
      icon: 72,
      stroke: 2.4,
      gap: 22,
      label: { size: Math.round(BASE * 0.7), weight: 600 },
      temp: { size: 50, weight: 600, lowWeight: 400, tracking: -0.02, lowGap: 14, leading: 1.15 },
      text: { size: Math.round(BASE * 0.65), weight: 400 },
    },
  },
  /** The scroll cue replaces the footer: a glass panel as wide as the strip above it, so it is seen but never louder than the verdict. */
  scroll: { size: Math.round(BASE * 0.7), weight: 600, height: 88, icon: 30, iconGap: 12, promoGap: 22 },
  /** The follow promo, centred: under the strip, or under the scroll cue when there is one. */
  footer: { size: Math.round(BASE * 0.7), weight: 600 },

  icon: { viewBox: 24, stroke: 2 },

  /**
   * The Instagram story (`/automation/daily/story`): the same card, centred between the bands
   * Instagram's progress bar and profile row (top) and reply bar (bottom) cover, its sky filling the frame.
   * It uses all of that room for the feed's strip, a wind strip and the sky panel; the bars are shorter than the feed's.
   */
  /** The bars take the height the verdict leaves, between `barsHeight`. */
  story: { height: 1920, safe: { top: 250, bottom: 250 }, barsHeight: { min: 64, max: 200 } },
} as const;

export const CARD_COLORS = {
  glass: 'rgb(15 31 54 / 0.52)',
  glassEdge: 'rgb(255 255 255 / 0.16)',
  ink: '#eaf2ff',
  inkSoft: 'rgb(234 242 255 / 0.72)',
  inkFaint: 'rgb(234 242 255 / 0.5)',
  /** One hue for every wet bar; its opacity rises with the chance, from `rainAlpha.min` at 20% to 1 at 100%. */
  rainRgb: '56 189 248',
  rainAlpha: { min: 0.5, max: 1 },
  /** Wind bars share rain's idea (one hue, more opaque as it strengthens) in a teal that is neither rain nor warning. */
  windRgb: '94 234 212',
  windAlpha: { min: 0.45, max: 1 },
  dry: 'rgb(234 242 255 / 0.16)',
  /** The sky panel is the card's one warm spot: a gold sun and the path it has travelled, and a weather icon tinted by its kind. */
  sun: '#ffd95e',
  /** Tomorrow's high and low lean warm and cool, kept close to the ink. */
  tempHigh: '#ffb4a8',
  tempLow: '#a8d4ff',
  sunGlowRgb: '255 190 70',
  sunGlowAlpha: 0.5,
  /** Tomorrow's icon colour by icon; anything not listed reads as plain cloud. */
  iconTint: {
    sun: '#ffd95e',
    'cloud-sun': '#ffd95e',
    'cloud-rain': '#5cc8ff',
    'cloud-drizzle': '#5cc8ff',
    'cloud-lightning': '#ffc93c',
    'cloud-snow': '#bfe6ff',
    'cloud-hail': '#9fd8ff',
    cloud: '#c9d8f0',
    'cloud-fog': '#c9d8f0',
  } as Record<string, string>,
  /** Yellow means a warning is in force, so only the warning chip and its tile use it. */
  storm: '#fbbf24',
  stormWash: 'rgb(251 191 36 / 0.14)',
  stormEdge: 'rgb(251 191 36 / 0.45)',
  /** Over the sky, heavier at the top and bottom where the type sits. */
  scrim: [
    { at: 0, color: 'rgb(7 18 37 / 0.55)' },
    { at: 0.5, color: 'rgb(7 18 37 / 0.25)' },
    { at: 1, color: 'rgb(7 18 37 / 0.55)' },
  ],
} as const;
