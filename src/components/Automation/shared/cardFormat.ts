/**
 * The two Instagram formats every server-drawn automation card comes in (the alert, outlook and MD cards),
 * in card pixels. The story's top and bottom 250 px sit under Instagram's own chrome; with the cards' 64 px
 * padding, 186 px more is kept clear at each end.
 */

export type CardFormat = 'post' | 'story';

export const CARD_WIDTH = 1080;

export const CARD_FORMATS = {
  post: { height: 1350, safeTop: 0, safeBottom: 0 },
  story: { height: 1920, safeTop: 186, safeBottom: 186 },
} as const satisfies Record<CardFormat, { height: number; safeTop: number; safeBottom: number }>;

/** `-story` on a story's file name, nothing on a post's. */
export const formatSuffix = (format: CardFormat) => (format === 'story' ? '-story' : '');
