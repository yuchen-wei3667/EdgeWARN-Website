/** Every number the isobars are drawn with. Screen sizes are CSS pixels, as MapLibre expects. */
export const MODEL_CONTOUR_STYLE = {
    line: '#ffffff',
    casing: 'rgba(2, 6, 16, 0.4)',
    lineOpacity: 1,
    /** [width at z3, width at z8] */
    minorWidth: [0.8, 1.6],
    majorWidth: [1.4, 2.6],
    casingExtra: 1.6,
    labelSize: 11,
    labelSpacing: 360,
    labelHalo: 'rgba(2, 6, 16, 0.85)',
    labelHaloWidth: 1.4,
    high: '#7cc4ff',
    low: '#ff8a80',
    centerSize: 26,
    pressureScale: 0.5,
    centerHalo: 'rgba(2, 6, 16, 0.9)',
    centerHaloWidth: 2,
    zoomNear: 3,
    zoomFar: 8,
    /** Line width factors for Settings › Contours and wind › Line weight. */
    weights: { thin: 0.65, normal: 1, bold: 1.6 },
    /** Contour lines a panel draws of its own field (first) and of each layer over it, in order. */
    fieldLines: ['#ffffff', '#ffd166', '#8ee3c8', '#f4a6ff'],
} as const;

export type ContourWeight = keyof typeof MODEL_CONTOUR_STYLE.weights;

