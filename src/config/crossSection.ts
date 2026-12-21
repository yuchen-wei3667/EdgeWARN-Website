/**
 * The model viewer's cross-section plot. It is drawn on a canvas, so its colours and sizes live here as plain values
 * (CSS custom properties do not reach a canvas); they follow the Instrument palette in `styling/tokens.md`.
 */
export const CROSS_SECTION_PLOT = {
    /** Plot margins inside the canvas, CSS px: room for the pressure and distance labels and the colour bar. */
    margin: { left: 44, right: 56, top: 10, bottom: 26 },
    colorBarWidth: 10,
    colorBarGap: 10,
    font: '500 11px Sora, system-ui, sans-serif',
    text: '#94a3b8',
    grid: 'rgba(148, 163, 184, 0.22)',
    /** The ground under the surface pressure: the page's deep navy, opaque, so no field colour shows through it. */
    terrain: '#060c1a',
    terrainEdge: '#8a9bb0',
    /** Isentropes over the field, every `thetaInterval` K, with every `thetaMajorEvery`-th line heavier and labelled. */
    theta: 'rgba(226, 232, 240, 0.75)',
    thetaHalo: 'rgba(6, 12, 26, 0.55)',
    thetaHaloWidth: 1.5,
    thetaWidth: 0.75,
    thetaMajorWidth: 1.5,
    thetaInterval: 4,
    thetaMajorEvery: 5,
    /** No isentropes above this (K): in the stratosphere they crowd into stripes that hide the field. */
    thetaMax: 380,
    cursor: '#22d3ee',
    /** Pressure labels drawn on the left axis when inside the section's range. */
    pressureTicks: [1000, 925, 850, 700, 500, 400, 300, 250, 200, 150, 100, 70, 50],
} as const;
