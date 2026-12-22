/**
 * The model viewer's cross-section plot. It is drawn on a canvas, so its colours and sizes live here as plain values
 * (CSS custom properties do not reach a canvas); they follow the Instrument palette in `styling/tokens.md`.
 */
export const CROSS_SECTION_PLOT = {
    /** Plot margins inside the canvas, CSS px: room for the pressure and distance labels and the colour bar. */
    margin: { left: 44, right: 72, top: 22, bottom: 28 },
    colorBarWidth: 12,
    colorBarGap: 12,
    /** Steps the colour bar's gradient follows the ramp in. */
    colorBarStops: 128,
    /** Closest two colour bar labels may sit, CSS px; marks between them keep their tick. */
    colorBarLabelGap: 14,
    font: '500 12px Sora, system-ui, sans-serif',
    lineLabelFont: '600 11px Sora, system-ui, sans-serif',
    text: '#e2e8f0',
    unit: '#94a3b8',
    /** Opaque plot ground, under gaps in the field. */
    background: '#0a1224',
    frame: 'rgba(148, 163, 184, 0.32)',
    tick: 'rgba(148, 163, 184, 0.6)',
    tickLength: 4,
    /** Closest two pressure labels and two distance labels may sit, CSS px. */
    pressureLabelGap: 17,
    distanceLabelGap: 88,
    /** Pressure labels in the order they claim room: the standard levels first, then finer ones as the plot allows. */
    pressureTicks: [[850, 700, 500, 300, 200, 100], [1000, 925, 400, 250, 150], [50, 70], [600, 800, 900, 950, 750, 650, 550, 450, 350]],
    /** The A and B ends of the line, as the map marks them. */
    end: { radius: 9, fill: '#22d3ee', ink: '#04101c', font: '600 11px Sora, system-ui, sans-serif', clearance: 40 },
    /** The ground under the surface pressure: hatched, so it does not read as missing data. */
    terrain: '#060c1a',
    terrainHatch: '#334155',
    terrainHatchGap: 6,
    terrainEdge: '#cbd5e1',
    terrainEdgeWidth: 1.5,
    /** Lines, their labels and the glyphs: white in a dark halo, so they show on every colour. */
    ink: '#f8fafc',
    halo: '#060c1a',
    haloWidth: 1.75,
    lineWidth: 1.25,
    lineStrongWidth: 2,
    /** CSS px between labels along a line, and how close a label may sit to another. */
    lineLabelSpacing: 200,
    lineLabelMargin: 28,
    lineLabelClearance: 38,
    /** A glyph whose middle is this close to a line's label is left out, CSS px. */
    glyphLabelClearance: { x: 26, y: 18 },
    /** Glyphs on a grid this far apart, CSS px, whatever the zoom; the barb's staff, marks and calm circle. */
    glyphPitch: { x: 48, y: 36 },
    glyphWidth: 1.5,
    glyphHaloWidth: 1.75,
    /** An up or down arrow's length in the slowest air that has one, what each faster mark of the scale adds, and its head. */
    arrow: { length: 10, perMark: 2, head: 4 },
    barb: { staff: 24, barb: 9, gap: 4, calmRadius: 2.5 },
} as const;
