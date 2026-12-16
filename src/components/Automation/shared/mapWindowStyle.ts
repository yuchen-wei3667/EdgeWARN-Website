/**
 * Canvas colours every card's map window shares (styling rule 4: they live here, not in CSS): the glass
 * chip, the outline's halo, the roads redrawn over the radar and the home point's dot. Each card names its own
 * window ground and radius.
 */
export const MAP_WINDOW_COLORS = {
  windowEdge: 'rgba(255, 255, 255, 0.16)',
  chipGlass: 'rgba(10, 22, 40, 0.72)',
  chipInk: '#eef3f8',
  /** The dark line under an outline, so a yellow or pink outline reads on any radar colour. */
  polygonHalo: '#0a111d',
  /** Main roads redrawn over the radar: the basemap's own road colours are near black and vanish under it. */
  roadOverRadar: 'rgba(226, 232, 240, 0.55)',
  markerFill: '#ffffff',
  markerRing: '#000000',
} as const;
