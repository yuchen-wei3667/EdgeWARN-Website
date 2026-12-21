/**
 * The model viewer's cross-section plot. It is drawn on a canvas, so its colours and sizes live here as plain values
 * (CSS custom properties do not reach a canvas); they follow the Instrument palette in `styling/tokens.md`.
 */
export const CROSS_SECTION_PLOT = {
    /** Plot margins inside the canvas, CSS px: room for the pressure and distance labels and the colour bar. */
    margin: { left: 44, right: 72, top: 22, bottom: 28 },
    colorBarWidth: 12,
    colorBarGap: 12,
    /** Closest two colour bar labels may sit, CSS px; edges between them keep their tick. */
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
    /** Lines on the band edges: dark over bright bands and light over dark ones; the major ones white in a dark halo. */
    lineOnBright: 'rgba(6, 12, 26, 0.75)',
    lineOnDark: 'rgba(203, 213, 225, 0.75)',
    lineBrightLuminance: 0.14,
    lineWidth: 1,
    ink: '#f8fafc',
    halo: '#060c1a',
    haloWidth: 1.75,
    lineMajorWidth: 1.25,
    lineStrongWidth: 2,
    /** CSS px between labels along a major line, and how close a label may sit to another. */
    lineLabelSpacing: 200,
    lineLabelMargin: 28,
    lineLabelClearance: 38,
    /** Glyphs on a grid this far apart, CSS px, whatever the zoom; the barb's staff, marks and calm circle. */
    glyphPitch: { x: 48, y: 36 },
    glyphWidth: 1.5,
    glyphHaloWidth: 1.75,
    /** An up or down arrow's length in the weakest band that has one, what each stronger band adds, and its head. */
    arrow: { length: 10, perBand: 2, head: 4 },
    barb: { staff: 24, barb: 9, gap: 4, calmRadius: 2.5 },
} as const;

/**
 * One colour per band, lowest first: a scale with N edges has N + 1, the end ones open. Each runs through hues whose
 * neighbours stay apart for colour-blind readers and none glares on the dark page, which the map's own scales do at
 * their pale ends. Temperature turns green at freezing, as on the map.
 */
export const SECTION_PALETTES = {
    temperature: [
        '#a9cfc8', '#86b3ae', '#659796', '#4a7a7e', '#355e66', '#28434f', '#46407c', '#5f4d86', '#8259a8', '#a87cc6', '#c4b2e6', '#4a86e0',
        '#1c4fb8', '#5aaaf8', '#1b6630', '#2f9a40', '#78d050', '#e2e24a', '#f0a834', '#e0662c', '#a82424', '#d0508c', '#f0a4d0',
    ],
    /** Theta-E and theta: the map's theta-E scale to 340 K, then brighter than its near-black top. */
    potential: [
        '#7644a9', '#8d61ba', '#5785d0', '#4696da', '#32aae6', '#1ebef2', '#0ad2e0', '#5ad26e', '#96e632', '#c8e60a',
        '#d2a032', '#e67846', '#e65046', '#d23232', '#be1e1e', '#8c2a62', '#b8489c', '#dc88d0', '#f2c8ee',
    ],
    humidity: ['#b07c40', '#90622f', '#6f4a28', '#523824', '#352a28', '#1f3f42', '#1f5c50', '#26805c', '#42aa70', '#8ae0a0'],
    /** Dewpoint and mixing ratio: dry browns, then green, blue and violet as the air gets humid. */
    moisture: ['#3f2e26', '#5e4330', '#7d5c3a', '#9c7847', '#bd985c', '#dcc07e', '#f0e2a8', '#1f6b4a', '#34945a', '#74c86c', '#1f6796', '#46a4dc', '#6e48c8', '#dc84dc'],
    /** Wind along or across the line: blue one way and orange the other, light winds dark. */
    windPart: ['#dcf2fc', '#a4d8f8', '#6fb4f0', '#3f8ad8', '#2a62ab', '#1f3f6e', '#232b3a', '#67301f', '#9c4420', '#d0642a', '#ee9444', '#f8c078', '#fde8c4'],
    wind: ['#1c2a44', '#2f4468', '#35649c', '#3f8bd0', '#6fc0ee', '#1f8a78', '#46b45a', '#a4d24a', '#f0dc50', '#f0a23c', '#dc5a2c', '#a8243c', '#d0509c', '#eca6dc'],
    /** Sinking blue, rising orange, the calm middle dark. */
    vertical: [
        '#e0f4fd', '#b2def8', '#86c6f4', '#5ca8ee', '#3b88dc', '#2a68b8', '#1f4c8c', '#1b3560', '#232b3a',
        '#542a22', '#7c3420', '#a8441e', '#d25c22', '#ec8034', '#f6a658', '#fac88c', '#fdebcc',
    ],
} as const;
