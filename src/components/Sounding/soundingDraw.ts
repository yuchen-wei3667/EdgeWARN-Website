import type { Pt } from '@edgewarn/web-utils/met/plot';
import type { BarbSymbol } from '@edgewarn/web-utils/met/plot';

/**
 * Drawing arithmetic for the sounding charts, kept apart from React so tests can check it: path strings for SVG and the
 * geometry of a wind barb. Lengths here are viewBox units; colours and sizes of the strokes come from the stylesheet.
 */

const D2R = Math.PI / 180;

/** `M x y L x y ...` for one run of points. */
export const pathOf = (points: readonly Pt[]): string =>
    points.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');

/** Several runs as one path; a run of one point draws nothing. */
export const runsPath = (runs: readonly (readonly Pt[])[]): string => runs.filter((run) => run.length > 1).map(pathOf).join('');

export const polygonPath = (points: readonly Pt[]): string => (points.length > 2 ? `${pathOf(points)}Z` : '');

/* ---- wind barbs ---- */

interface BarbSize { staff: number; barb: number; gap: number; calmRadius: number }
/** viewBox units; a barb is a staff with half, full and pennant marks on the side the wind turns toward in the northern hemisphere. */
export const BARB_SIZE: BarbSize = { staff: 34, barb: 15, gap: 5.5, calmRadius: 3.5 };
const PENNANT_ALONG = 1.6;
const BARB_LEAN = 0.4;

interface BarbGeometry {
    /** Staff and barbs as open lines. */
    lines: string;
    /** Pennants as closed triangles. */
    pennants: string;
    calm: boolean;
}

/** A barb at (x, y) for a wind from `dirDeg`: the staff points toward where the wind comes from. */
export function barbGeometry(x: number, y: number, dirDeg: number, symbol: BarbSymbol, size: BarbSize = BARB_SIZE): BarbGeometry {
    if (symbol.calm) return { lines: '', pennants: '', calm: true };
    const ax = Math.sin(dirDeg * D2R);
    const ay = -Math.cos(dirDeg * D2R);
    // The side marks lean to: the staff turned a quarter turn clockwise on screen.
    const px = -ay;
    const py = ax;
    const at = (along: number, across = 0, lean = 0): string => `${(x + ax * (along + lean) + px * across).toFixed(1)} ${(y + ay * (along + lean) + py * across).toFixed(1)}`;
    let lines = `M${at(0)}L${at(size.staff)}`;
    let pennants = '';
    let along = size.staff;
    // A half barb alone sits one gap in from the end so it does not read as a stub of the staff.
    if (symbol.pennants === 0 && symbol.full === 0) along -= size.gap;
    for (let k = 0; k < symbol.pennants; k++) {
        const width = size.gap * PENNANT_ALONG;
        pennants += `M${at(along)}L${at(along, size.barb, BARB_LEAN * size.barb)}L${at(along - width)}Z`;
        along -= width;
    }
    for (let k = 0; k < symbol.full; k++) {
        lines += `M${at(along)}L${at(along, size.barb, BARB_LEAN * size.barb)}`;
        along -= size.gap;
    }
    if (symbol.half) lines += `M${at(along)}L${at(along, size.barb / 2, BARB_LEAN * size.barb / 2)}`;
    return { lines, pennants, calm: false };
}
