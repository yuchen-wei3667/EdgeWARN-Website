/**
 * The model viewer's cross-section plot. It is drawn on a canvas, so its colours and sizes live here as plain values
 * (CSS custom properties do not reach a canvas); they follow the Instrument palette in `styling/tokens.md`.
 */
export const CROSS_SECTION_PLOT = {
    /** Plot margins inside the canvas, CSS px: room for the pressure and distance labels and the colour bar. */
    margin: { left: 66, right: 88, top: 16, bottom: 36 },
    colorBarWidth: 12,
    colorBarGap: 10,
    /** Value labels on the colour bar (intervals, plus the two ends): at least four so the scale reads at a glance. */
    colorBarTicks: 4,
    font: '500 12px Sora, system-ui, sans-serif',
    thetaLabelFont: '600 11px Sora, system-ui, sans-serif',
    text: '#e2e8f0',
    grid: 'rgba(148, 163, 184, 0.16)',
    /** Opaque plot ground: the map behind the glass sheet must not show through the field or its gaps. */
    background: '#0a1224',
    frame: 'rgba(148, 163, 184, 0.32)',
    /** Minimum vertical gap between pressure labels, CSS px, so ticks never collide on shorter plots. */
    pressureLabelGap: 22,
    /** The ground under the surface pressure: the page's deep navy, opaque, so no field colour shows through it. */
    terrain: '#060c1a',
    terrainEdge: '#8a9bb0',
    /** Isentropes over the field, every `thetaInterval` K, with every `thetaMajorEvery`-th line heavier and labelled. */
    theta: 'rgba(226, 232, 240, 0.78)',
    thetaHalo: 'rgba(6, 12, 26, 0.6)',
    thetaLabel: '#e2e8f0',
    thetaLabelHalo: '#0a1224',
    thetaHaloWidth: 1.75,
    thetaWidth: 1,
    thetaMajorWidth: 1.75,
    thetaInterval: 4,
    thetaMajorEvery: 5,
    /** CSS px between labels along a major isentrope, and how close a label may sit to another. */
    thetaLabelSpacing: 200,
    thetaLabelMargin: 28,
    thetaLabelClearance: 38,
    /** No isentropes above this (K): in the stratosphere they crowd into stripes that hide the field. */
    thetaMax: 380,
    cursor: '#22d3ee',
    /** Pressure labels drawn on the left axis when inside the section's range. */
    pressureTicks: [1000, 925, 850, 700, 500, 400, 300, 250, 200, 150, 100, 70, 50],
} as const;
