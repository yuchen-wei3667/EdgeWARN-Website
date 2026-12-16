import type { GridInfo, PackedRow, RowSink, SinkSignal } from '@edgewarn/web-utils/grib2';
import { packedOf, physicalOf } from '@edgewarn/web-utils/grib2';
import { CONUS_VOLUME_GRID, type VolumeGrid } from '@edgewarn/web-utils/mrms';

interface WindowSinkOptions {
    /** Inclusive rows and columns to keep. */
    rows: [number, number];
    cols: [number, number];
    /** Physical values that mean "no data"; they come out as NaN. */
    sentinels: number[];
    /** The grid the rows and columns were computed on. The file's own Sections 3/5 must agree. */
    expected?: VolumeGrid | null;
}

const NEAR = 1e-6;

/**
 * Keeps only a rectangle of one level: converts its columns to physical values, ignores the rows
 * before it and answers 'stop' right after its last row, which ends the decode and the download.
 * Never holds more than the rectangle.
 */
export class WindowSink implements RowSink {
    readonly rowsN: number;
    readonly colsN: number;
    data: Float32Array;
    grid: GridInfo | null = null;
    rowsKept = 0;

    private opts: WindowSinkOptions;
    private missing: number[] = [];
    private g!: GridInfo;

    constructor(opts: WindowSinkOptions) {
        this.opts = opts;
        this.rowsN = opts.rows[1] - opts.rows[0] + 1;
        this.colsN = opts.cols[1] - opts.cols[0] + 1;
        if (this.rowsN < 1 || this.colsN < 1) throw new Error('Empty volume window');
        this.data = new Float32Array(this.rowsN * this.colsN).fill(NaN);
    }

    begin(grid: GridInfo): SinkSignal {
        if (grid.scanMode !== 0) throw new Error(`Unsupported scan mode ${grid.scanMode}`);
        const want = this.opts.expected === undefined ? CONUS_VOLUME_GRID : this.opts.expected;
        if (want) {
            const lon1 = grid.lon1 > 180 ? grid.lon1 - 360 : grid.lon1;
            const same = grid.ni === want.ni && grid.nj === want.nj
                && Math.abs(grid.di - want.di) < NEAR && Math.abs(grid.dj - want.dj) < NEAR
                && Math.abs(grid.lat1 - want.lat1) < NEAR && Math.abs(lon1 - want.lon1) < NEAR;
            if (!same) throw new Error('Grid differs from the CONUS 3D mosaic grid');
        }
        if (this.opts.rows[1] >= grid.nj || this.opts.cols[1] >= grid.ni) throw new Error('Volume window is outside the grid');
        this.g = grid;
        this.grid = grid;
        const seen = new Set<number>();
        for (const v of this.opts.sentinels) {
            const x = packedOf(v, grid);
            if (x !== null && !seen.has(x)) { seen.add(x); this.missing.push(x); }
        }
        return undefined;
    }

    row(y: number, src: PackedRow): SinkSignal {
        const [r0, r1] = this.opts.rows;
        if (y < r0) return undefined;
        if (y > r1) return 'stop';
        const [c0, c1] = this.opts.cols;
        const base = (y - r0) * this.colsN;
        const miss = this.missing;
        const g = this.g;
        for (let x = c0; x <= c1; x++) {
            const packed = src[x];
            let isMissing = false;
            for (let q = 0; q < miss.length; q++) if (packed === miss[q]) { isMissing = true; break; }
            this.data[base + x - c0] = isMissing ? NaN : physicalOf(packed, g);
        }
        this.rowsKept++;
        return y === r1 ? 'stop' : undefined;
    }
}
