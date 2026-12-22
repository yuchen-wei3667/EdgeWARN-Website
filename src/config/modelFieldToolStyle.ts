/** Every number the model viewer's streamlines and drawn areas are drawn with. Screen sizes are CSS pixels, as MapLibre expects. */
export const MODEL_STREAMLINE_STYLE = {
    line: '#f8fafc',
    casing: 'rgba(2, 6, 16, 0.55)',
    lineOpacity: 0.9,
    /** Line width at a mean speed of 0 and of `fastMs` m/s. */
    width: [0.7, 2],
    fastMs: 40,
    casingExtra: 1.4,
    /** Distance between neighbouring lines on screen; the separation in km follows the zoom. */
    spacingPx: 36,
    /** Bounds of the separation, km. */
    minSeparationKm: 4,
    maxSeparationKm: 400,
    /** Arrowheads along each line. */
    arrowSpacingPx: 110,
    arrowSizePx: 9,
    arrowPixelRatio: 2,
    arrowFill: [248, 250, 252, 255],
    arrowOutline: [2, 6, 16, 200],
    /** Wait after the map stops moving before tracing the new view. */
    settleMs: 300,
} as const;

/** Settings › Contours and wind › Barbs and streamlines: CSS pixels between neighbouring wind barbs and streamlines. */
export const MODEL_WIND_SPACING = {
    sparse: { barbPx: 72, streamlinePx: 56 },
    normal: { barbPx: 48, streamlinePx: MODEL_STREAMLINE_STYLE.spacingPx },
    dense: { barbPx: 36, streamlinePx: 24 },
} as const;
export type WindSpacing = keyof typeof MODEL_WIND_SPACING;

export const MODEL_AREA_STYLE = {
    line: '#22d3ee',
    lineWidth: 2,
    casing: 'rgba(2, 6, 16, 0.7)',
    casingWidth: 4,
    fill: 'rgba(34, 211, 238, 0.12)',
    vertexRadius: 4,
    vertexFill: '#0a1224',
    /** A click this close to the first vertex (CSS pixels) closes the outline. */
    closePx: 12,
    /** Dashes of the edge still being drawn, in line widths. */
    draftDash: [2, 2],
} as const;
