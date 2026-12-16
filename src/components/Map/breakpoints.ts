/** Phones get the mobile chrome. Matches Tailwind's `md` breakpoint. The model viewer and soundings use it. */
export const MAP_PHONE_QUERY = '(max-width: 767px)';

/**
 * The interactive map's phone layout: narrow screens, and touch screens held sideways (short and coarse).
 * The 30rem height bound keeps tablets on the desktop layout in both orientations.
 */
export const MAP_COMPACT_QUERY = '(max-width: 767px), (pointer: coarse) and (max-height: 30rem)';
