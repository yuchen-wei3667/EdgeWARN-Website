/**
 * What the NEXRAD worker makes of a radial velocity cut: dealiased velocity and azimuthal shear. Both come back as a
 * `CutField` of raw codes, so the layer, its GPU cache and the readout treat them like any decoded cut.
 */
import { dealiasCut } from '@edgewarn/web-utils/dealias';
import type { CutField } from '@edgewarn/web-utils/nexrad';
import type { VelocityDerivation } from './velocity.ts';

const RAD = Math.PI / 180;
/** Codes 0 (no data) and 1 (range folded) are not values. */
const FIRST_VALUE_CODE = 2;
const MAX_CODE_8 = 255;
const MAX_CODE_16 = 65_535;
/** Added to 16-bit codes so a strong inbound wind stays above the two reserved codes. */
const WIDE_CODE_SHIFT = 4096;

/** Apply a job's derivation to a decoded cut. */
export function deriveVelocity(field: CutField, derive: VelocityDerivation | undefined): CutField {
    if (!derive) return field;
    const dealiased = dealiasField(field);
    return derive === 'shear' ? azimuthalShear(dealiased) : dealiased;
}

/** Nyquist velocities with the rows that carry none given a neighbour's; null when no row has one. */
function filledNyquist(nyquist: Float32Array | undefined): Float32Array | null {
    const valid = (v: number) => v > 0 && Number.isFinite(v);
    const fallback = nyquist?.find(valid);
    if (!nyquist || fallback === undefined) return null;
    let last = fallback;
    return nyquist.map((v) => (last = valid(v) ? v : last));
}

/**
 * The cut with its folds taken out. Level III velocity has no Nyquist velocity because the radar processor already
 * dealiased it, so it comes back as it is. Codes stay 8-bit while the unfolded values fit and widen to 16-bit otherwise.
 */
export function dealiasField(field: CutField): CutField {
    const nyquistMps = filledNyquist(field.nyquistMps);
    if (!nyquistMps) return field;
    const { rows, gates, data, scale } = field;
    const { folds } = dealiasCut({ ...field, nyquistMps });
    const maxCode = field.wordSize === 8 ? MAX_CODE_8 : MAX_CODE_16;
    const unfolded = new Int32Array(data.length);
    let fits = true;
    for (let r = 0; r < rows; r++) {
        const interval = 2 * nyquistMps[r] * scale;
        for (let i = r * gates, end = i + gates; i < end; i++) {
            const code = data[i];
            const value = code < FIRST_VALUE_CODE || !folds[i] ? code : code + Math.round(folds[i] * interval);
            unfolded[i] = value;
            if (code >= FIRST_VALUE_CODE && (value < FIRST_VALUE_CODE || value > maxCode)) fits = false;
        }
    }
    if (fits) return { ...field, data: field.wordSize === 8 ? Uint8Array.from(unfolded) : Uint16Array.from(unfolded) };
    const wide = new Uint16Array(data.length);
    for (let i = 0; i < wide.length; i++) {
        wide[i] = data[i] < FIRST_VALUE_CODE ? data[i] : Math.min(MAX_CODE_16, Math.max(FIRST_VALUE_CODE, unfolded[i] + WIDE_CODE_SHIFT));
    }
    return { ...field, wordSize: 16, offset: field.offset + WIDE_CODE_SHIFT, data: wide };
}

/**
 * The window the shear is fitted over: 2.5 km across the beam and 750 m along it, the size MRMS uses. Never narrower than
 * one radial and one gate each side, which is what it comes to beyond about 140 km.
 */
const SHEAR_HALF_WIDTH_M = 1_250;
const SHEAR_HALF_DEPTH_M = 375;
/** Radials each side at most; closer in than about 3.5 km the window is narrower than 2.5 km. */
const SHEAR_MAX_HALF_ROWS = 40;
/** Share of the window that must hold velocity, so echo edges and speckle give no shear. */
const SHEAR_MIN_COVERAGE = 0.6;
/** A step between neighbouring radials beyond this many times the usual one is a gap in the sweep. */
const SHEAR_GAP_FACTOR = 2.5;
/** Shear codes: 0.5 x 10^-3 /s apart, zero at 128, so +-63 x 10^-3 /s fits a byte. */
const SHEAR_SCALE = 2;
const SHEAR_OFFSET = 128;
const PER_THOUSAND = 1000;

/**
 * Azimuthal shear of a dealiased cut, in 10^-3 /s: the slope across the beam of a plane fitted by least squares to the
 * velocities around each gate (Smith and Elmore 2004). Cyclonic rotation in the northern hemisphere is positive.
 */
export function azimuthalShear(field: CutField): CutField {
    const { rows, gates, data, azimuths, scale, offset, firstGateMeters, gateSpacingMeters } = field;
    const out = new Uint8Array(rows * gates);
    const shear: CutField = { ...field, wordSize: 8, scale: SHEAR_SCALE, offset: SHEAR_OFFSET, data: out };
    if (rows < 3) return shear;

    // Work in azimuth order: rows arrive from wherever the antenna started.
    const order = Array.from({ length: rows }, (_, r) => r).sort((a, b) => azimuths[a] - azimuths[b]);
    const velocity = new Float32Array(rows * gates);
    order.forEach((from, to) => {
        for (let g = 0; g < gates; g++) {
            const code = data[from * gates + g];
            velocity[to * gates + g] = code < FIRST_VALUE_CODE ? NaN : (code - offset) / scale;
        }
    });
    const steps = order.map((r, i) => (azimuths[order[(i + 1) % rows]] - azimuths[r] + 360) % 360);
    const step = [...steps].sort((a, b) => a - b)[rows >> 1];
    if (!step) return shear;

    const halfGates = Math.max(1, Math.round(SHEAR_HALF_DEPTH_M / gateSpacingMeters - 0.5));
    const maxHalfRows = Math.min(SHEAR_MAX_HALF_ROWS, (rows - 1) >> 1);
    const halfRowsAt = Int32Array.from({ length: gates }, (_, g) => {
        const range = firstGateMeters + g * gateSpacingMeters;
        return Math.min(maxHalfRows, Math.max(1, Math.round(SHEAR_HALF_WIDTH_M / (range * step * RAD))));
    });

    // The window's rows around the current one: where each starts, and its angle from the centre row.
    const rowStart = new Int32Array(2 * maxHalfRows + 1);
    const angle = new Float64Array(2 * maxHalfRows + 1);
    for (let r = 0; r < rows; r++) {
        // Walk out from the centre row each way and stop at a gap in the sweep.
        let before = 0;
        let after = 0;
        rowStart[maxHalfRows] = r * gates;
        angle[maxHalfRows] = 0;
        for (let k = 1, at = r, turned = 0; k <= maxHalfRows; k++) {
            const next = (at + 1) % rows;
            if (steps[at] > step * SHEAR_GAP_FACTOR) break;
            turned += steps[at];
            at = next;
            rowStart[maxHalfRows + k] = at * gates;
            angle[maxHalfRows + k] = turned * RAD;
            after = k;
        }
        for (let k = 1, at = r, turned = 0; k <= maxHalfRows; k++) {
            at = (at + rows - 1) % rows;
            if (steps[at] > step * SHEAR_GAP_FACTOR) break;
            turned -= steps[at];
            rowStart[maxHalfRows - k] = at * gates;
            angle[maxHalfRows - k] = turned * RAD;
            before = k;
        }
        const outRow = order[r] * gates;
        for (let g = halfGates; g < gates - halfGates; g++) {
            const centre = velocity[r * gates + g];
            if (centre !== centre) continue;
            const half = halfRowsAt[g];
            const from = maxHalfRows - Math.min(half, before);
            const to = maxHalfRows + Math.min(half, after);
            let n = 0, sx = 0, sy = 0, sv = 0, sxx = 0, syy = 0, sxy = 0, sxv = 0, syv = 0;
            for (let k = from; k <= to; k++) {
                const x = angle[k];
                const start = rowStart[k] + g;
                for (let y = -halfGates; y <= halfGates; y++) {
                    const v = velocity[start + y];
                    if (v !== v) continue;
                    n++;
                    sx += x; sy += y; sv += v;
                    sxx += x * x; syy += y * y; sxy += x * y;
                    sxv += x * v; syv += y * v;
                }
            }
            if (n < SHEAR_MIN_COVERAGE * (2 * half + 1) * (2 * halfGates + 1)) continue;
            const cxx = sxx - (sx * sx) / n;
            const cyy = syy - (sy * sy) / n;
            const cxy = sxy - (sx * sy) / n;
            const cxv = sxv - (sx * sv) / n;
            const cyv = syv - (sy * sv) / n;
            const det = cxx * cyy - cxy * cxy;
            // The window lies along one line: no plane to fit.
            if (det <= 1e-9 * cxx * cyy) continue;
            const perRadian = (cxv * cyy - cyv * cxy) / det;
            const range = firstGateMeters + g * gateSpacingMeters;
            const code = Math.round((perRadian / range) * PER_THOUSAND * SHEAR_SCALE + SHEAR_OFFSET);
            out[outRow + g] = Math.min(MAX_CODE_8, Math.max(FIRST_VALUE_CODE, code));
        }
    }
    return shear;
}
