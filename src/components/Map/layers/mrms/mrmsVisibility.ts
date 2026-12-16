import type { MrmsProduct } from '@edgewarn/web-utils/mrms';
import type { WireGridInfo } from '@/utils/mrms/protocol';

/** Per-tile shader inputs, in packed-integer space so the shader compares integers only. */
interface TileUniforms {
    /** Packed integer X of code 2. */
    base: number;
    /** value = offset + scale * X */
    scale: number;
    offset: number;
    /** Codes below this are hidden (always at least 2, so the no-data codes 0 and 1 never draw). */
    minCode: number;
    /** Up to four exact codes to hide; 0 marks an unused slot (code 0 is already hidden). */
    hide: [number, number, number, number];
}

const EPS = 1e-6;

/** Physical value to packed integer, or null when no integer X maps to it. */
export function packedForValue(value: number, grid: Pick<WireGridInfo, 'R' | 'E' | 'D'>): number | null {
    const scale = 2 ** grid.E * 10 ** -grid.D;
    const x = (value - grid.R * 10 ** -grid.D) / scale;
    const r = Math.round(x);
    return Math.abs(x - r) < EPS * Math.max(1, Math.abs(x)) ? r : null;
}

export function tileUniforms(
    product: Pick<MrmsProduct, 'hideBelow' | 'hideValues' | 'displayScale'>,
    grid: Pick<WireGridInfo, 'R' | 'E' | 'D'>,
    base: number,
): TileUniforms {
    const shown = product.displayScale ?? 1;
    const scale = 2 ** grid.E * 10 ** -grid.D * shown;
    const offset = grid.R * 10 ** -grid.D * shown;
    let minCode = 2;
    if (product.hideBelow !== undefined) {
        const xMin = Math.ceil((product.hideBelow - offset) / scale - EPS);
        minCode = Math.max(2, xMin - base + 2);
    }
    const hide: [number, number, number, number] = [0, 0, 0, 0];
    (product.hideValues ?? []).slice(0, 4).forEach((value, index) => {
        const x = packedForValue(value / shown, grid);
        if (x !== null) hide[index] = Math.max(0, x - base + 2);
    });
    return { base, scale, offset, minCode, hide };
}

/** Physical value of a code, or null for the no-coverage and missing codes. */
export function valueOfCode(code: number, grid: Pick<WireGridInfo, 'R' | 'E' | 'D'>, base: number, displayScale = 1): number | null {
    if (code < 2) return null;
    return (grid.R * 10 ** -grid.D + 2 ** grid.E * 10 ** -grid.D * (code - 2 + base)) * displayScale;
}
