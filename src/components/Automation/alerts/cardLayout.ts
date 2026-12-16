/**
 * Geometry and colour of the `/automation/alerts` card (the alert's colour edge to edge with a dark radar
 * window), in card pixels. Every size and canvas colour the renderer uses is named here.
 *
 * Type follows one rule: the larger the size, the tighter the tracking and the leading (the uppercase
 * title at 0.98, body at 1.2 to 1.36), and capitals set small (the band) are opened up instead. Every
 * gap is one of three steps: `gap` between blocks, `stackGap` inside the text stack, `detailsGap` under
 * the window.
 */

import type { TextStyle } from '../shared/cardChrome';
import { CARD_FORMATS, CARD_WIDTH } from '../shared/cardFormat';
import { MAP_WINDOW_COLORS } from '../shared/mapWindowStyle';

interface FormatLayout {
  height: number;
  /** Kept clear for Instagram's own chrome (the story's top and bottom 250 px, less the padding). */
  safeTop: number;
  safeBottom: number;
  gap: number;
  /** Tried in order until the title fits `title.maxLines`. */
  titleSizes: readonly number[];
  action: number;
  when: number;
  hazard: number;
  areas: number;
}

const POST: FormatLayout = {
  ...CARD_FORMATS.post, gap: 36,
  titleSizes: [140, 118, 96], action: 44, when: 44, hazard: 34, areas: 30,
};

const STORY: FormatLayout = {
  ...CARD_FORMATS.story, gap: 48,
  titleSizes: [156, 132, 108], action: 50, when: 52, hazard: 38, areas: 32,
};

export const ALERT_CARD_LAYOUT = {
  width: CARD_WIDTH,
  pad: 64,
  /** Inner stroke of the edge colour round the whole card (visible only where the edge differs from the field). */
  edgeWidth: 10,
  /** Opacity of secondary text: the place line and the counties. */
  quiet: 0.78,
  stackGap: 16,
  detailsGap: 10,
  /** Nothing on the card is set smaller than this (about 11 pt on a phone). */
  minText: 30,
  head: {
    logo: 72,
    logoRadius: 0.22,
    gap: 22,
    brand: { size: 34, weight: 600, leading: 1.15, tracking: -0.01 } satisfies TextStyle,
    place: { size: 30, weight: 400, leading: 1.3, tracking: 0 } satisfies TextStyle,
  },
  band: { size: 40, weight: 800, leading: 1.2, tracking: 0.06, padY: 16 },
  /**
   * Two lines at the largest size that fits them. A name that needs three at every size ("Severe
   * Thunderstorm Warning") takes three at the smallest.
   */
  title: { weight: 800, leading: 0.98, tracking: -0.01, maxLines: 2, smallestMaxLines: 3 },
  lead: { weight: 600, leading: 1.2, tracking: -0.005, maxLines: 2 },
  when: { weight: 500, leading: 1.2, tracking: 0 },
  action: { weight: 600, leading: 1.2, tracking: -0.005, maxLines: 3 },
  hazard: { weight: 600, leading: 1.3, tracking: 0, maxLines: 2 },
  areas: { weight: 400, leading: 1.36, tracking: 0.005, maxLines: 2 },
  map: {
    minHeight: 320,
    radius: 16,
    edge: 2,
    /** The basemap is drawn at this pixel ratio, so its place labels read on a phone. Tune by eye. */
    labelScale: 2,
    /** Fixed zoom for an alert without geometry, centred on the point it was asked for. */
    pointZoom: 8,
    maxZoom: 9,
    /** Share of the window kept clear round the alert's outline. */
    padding: 0.1,
    radarOpacity: 0.82,
    polygon: { fillOpacity: 0.12, halo: 11, line: 6 },
    marker: { radius: 12, ring: 6 },
    chip: { size: 30, weight: 500, leading: 1.3, tracking: 0, inset: 20, padX: 18, padY: 8, radius: 12 },
    chipAt: 'bottom',
  },
  post: POST,
  story: STORY,
} as const;

/** Canvas colours (styling rule 4: they live here, not in CSS). The alert's own colours come from the model. */
export const ALERT_CARD_COLORS = {
  ...MAP_WINDOW_COLORS,
  black: '#000000',
  white: '#ffffff',
  /** The flash flood field is too dark to separate from a dark feed; the Severe page edges it in this. */
  flashFloodEdge: '#d9534f',
  /** The window before the basemap draws, and where it shows no land. */
  windowGround: '#141c29',
} as const;

/** JPEG quality (0-100) of the card. */
export const ALERT_JPEG_QUALITY = 92;
