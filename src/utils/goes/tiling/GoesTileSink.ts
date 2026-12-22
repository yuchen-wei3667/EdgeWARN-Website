import { GOES_TILE_HALO, GOES_TILE_SIZE } from '../../../config/goes.ts';
import type { AbiRowSink } from '@edgewarn/web-utils/goes';
import type { GoesTileKey } from '../protocol.ts';

interface GoesSinkTile {
    key: GoesTileKey;
    /** Includes the halo on each side. */
    width: number;
    height: number;
    /** Uint16 codes, row-major, north row first. */
    data: ArrayBuffer;
}

interface GoesTileSinkOptions {
    /** Size of the source variable in its own pixels. */
    width: number;
    height: number;
    /** Level in the source's pyramid: one texel per 2^level x 2^level source pixels. */
    level: number;
    /** The tile row and the tile columns wanted in it. */
    ty: number;
    txs: number[];
    /** Missing-data code: ignored when pooling, and written where a texel has no data. */
    fill: number;
    onTile: (tile: GoesSinkTile) => void;
    tileSize?: number;
    halo?: number;
}

/**
 * Cuts one tile row of one pyramid level out of rows streamed in ascending order. Level 0 copies
 * codes straight into the wanted tiles; coarser levels mean-pool `2^level` blocks in code space,
 * ignoring fill (an all-fill block stays fill), which is how MCMIP's 2 km bands are built from the
 * finer ones, so every level agrees. Only the wanted tiles and one accumulator row are allocated;
 * tiles are handed to `onTile` as soon as their last texel row is done.
 */
export class GoesTileSink implements AbiRowSink {
    readonly rowRange: [number, number];
    private readonly opts: Required<Omit<GoesTileSinkOptions, 'onTile'>> & Pick<GoesTileSinkOptions, 'onTile'>;
    private readonly s: number;
    private readonly texW: number;
    private readonly tiles: Array<{ tx: number; buf: Uint16Array; u0: number; u1: number }>;
    /** Texel columns [uMin, uMax) covered by any wanted tile. */
    private readonly uMin: number;
    private readonly uMax: number;
    private readonly sum: Uint32Array | null;
    private readonly cnt: Uint16Array | null;
    private readonly t0: number;
    private readonly tLast: number;
    private lastRow = -1;
    private emitted = false;

    constructor(options: GoesTileSinkOptions) {
        const T = options.tileSize ?? GOES_TILE_SIZE, halo = options.halo ?? GOES_TILE_HALO;
        this.opts = { tileSize: T, halo, ...options };
        this.s = 2 ** options.level;
        const wL = Math.ceil(options.width / this.s), hL = Math.ceil(options.height / this.s);
        this.texW = T + 2 * halo;
        this.t0 = Math.max(0, options.ty * T - halo);
        this.tLast = Math.min(hL - 1, options.ty * T + T + halo - 1);
        this.rowRange = [this.t0 * this.s, Math.min(options.height, (this.tLast + 1) * this.s)];
        this.tiles = [...new Set(options.txs)].sort((a, b) => a - b).map((tx) => ({
            tx,
            buf: new Uint16Array(this.texW * this.texW).fill(options.fill),
            u0: Math.max(0, tx * T - halo),
            u1: Math.min(wL, tx * T + T + halo),
        }));
        this.uMin = Math.min(...this.tiles.map((t) => t.u0));
        this.uMax = Math.max(...this.tiles.map((t) => t.u1));
        this.sum = this.s > 1 ? new Uint32Array(Math.max(0, this.uMax - this.uMin)) : null;
        this.cnt = this.s > 1 ? new Uint16Array(Math.max(0, this.uMax - this.uMin)) : null;
    }

    /** Bytes held by tile buffers and accumulators (for budget checks). */
    get allocatedBytes(): number {
        return this.tiles.reduce((a, t) => a + t.buf.byteLength, 0) + (this.sum?.byteLength ?? 0) + (this.cnt?.byteLength ?? 0);
    }

    get done(): boolean { return this.emitted; }

    rows(y0: number, codes: Uint16Array, width: number, count: number): void {
        if (this.emitted || this.tiles.length === 0) return;
        for (let k = 0; k < count; k++) {
            const row = y0 + k;
            if (row < this.rowRange[0] || row >= this.rowRange[1]) continue;
            if (row <= this.lastRow) throw new Error(`GoesTileSink: rows must arrive in ascending order (${row} after ${this.lastRow})`);
            this.lastRow = row;
            const line = codes.subarray(k * width, (k + 1) * width);
            const t = Math.floor(row / this.s);
            if (this.s === 1) {
                this.copyTexelRow(t, line);
            } else {
                this.accumulate(line);
                if (row % this.s === this.s - 1 || row === this.opts.height - 1) this.flushPooled(t);
            }
            if (t === this.tLast && (this.s === 1 || row % this.s === this.s - 1 || row === this.opts.height - 1)) this.emit();
        }
    }

    /** Hand over whatever is held (rows never delivered stay fill). Safe to call twice. */
    finish(): void {
        this.emit();
    }

    private accumulate(line: Uint16Array): void {
        const { fill, width } = this.opts;
        const s = this.s, sum = this.sum!, cnt = this.cnt!, uMin = this.uMin;
        for (let k = 0, x = uMin * s; k < sum.length; k++) {
            const x1 = Math.min(width, x + s);
            let acc = 0, n = 0;
            for (; x < x1; x++) {
                const c = line[x];
                if (c !== fill) { acc += c; n++; }
            }
            sum[k] += acc;
            cnt[k] += n;
        }
    }

    /** Turns the accumulators into one row of means, in place, and copies it into the tiles. */
    private flushPooled(t: number): void {
        const sum = this.sum!, cnt = this.cnt!, fill = this.opts.fill;
        for (let k = 0; k < sum.length; k++) sum[k] = cnt[k] ? Math.round(sum[k] / cnt[k]) : fill;
        this.copyTexelRow(t, sum, this.uMin);
        sum.fill(0);
        cnt.fill(0);
    }

    /** Copies texel row `t` into every tile that holds it. `row[0]` is texel `from`. */
    private copyTexelRow(t: number, row: Uint16Array | Uint32Array, from = 0): void {
        const { tileSize: T, halo, ty } = this.opts;
        const r = t - (ty * T - halo);
        if (r < 0 || r >= this.texW) return;
        for (const tile of this.tiles) tile.buf.set(row.subarray(tile.u0 - from, tile.u1 - from), r * this.texW - (tile.tx * T - halo) + tile.u0);
    }

    private emit(): void {
        if (this.emitted) return;
        this.emitted = true;
        for (const tile of this.tiles) {
            this.opts.onTile({
                key: { level: this.opts.level, tx: tile.tx, ty: this.opts.ty },
                width: this.texW, height: this.texW, data: tile.buf.buffer as ArrayBuffer,
            });
        }
    }
}
