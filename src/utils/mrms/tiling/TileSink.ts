import { MRMS_TILE_HALO, MRMS_TILE_SIZE } from '../../../config/mrms.ts';
import type { GridInfo, PackedRow, RowSink, SinkSignal } from '@edgewarn/web-utils/grib2';
import { packedOf } from '@edgewarn/web-utils/grib2';
import type { EncodedTile, PoolMode, TileKey } from './types.ts';

interface TileSinkOptions {
    tiles: TileKey[];
    pool: PoolMode;
    /** Physical values that mean "no data". `noCoverageValue` maps to code 0, the rest to code 1. */
    sentinels: number[];
    noCoverageValue?: number;
    tileSize?: number;
    onTile: (tile: EncodedTile) => void;
    /** Every sizeable buffer is allocated through this, so tests can account for memory. */
    alloc?: (bytes: number) => ArrayBuffer;
}

interface Pending {
    key: TileKey;
    s: number;
    rowStart: number;
    rowEnd: number;
    work: Uint8Array | Uint16Array | Uint32Array;
    acc: Float64Array;
    accD: Float64Array;
    accMiss: Float64Array;
    accBytes: number;
}

const NONE = -1;

/**
 * Receives unfiltered packed rows and copies out only the wanted tile windows. Level L stores one
 * texel per 2^L x 2^L source block, pooled in packed-integer space. Never holds more than the
 * wanted tiles plus one row of accumulators per tile.
 */
export class TileSink implements RowSink {
    stats = { allocatedBytes: 0, peakLiveBytes: 0, tilesEmitted: 0, rowsSeen: 0 };
    lastWantedRow = -1;

    private opts: TileSinkOptions;
    private T: number;
    private W: number; // tile texture width = T + 2 * halo
    private grid!: GridInfo;
    private pending: Pending[] = [];
    private live = 0;
    private known = new Set<string>();
    private closed = false;
    private xnc: number | null = null;
    private xmiss: number[] = [];
    private x0 = 0; // packed value of physical zero, for maxAbs
    private alloc: (bytes: number) => ArrayBuffer;

    constructor(opts: TileSinkOptions) {
        this.opts = opts;
        this.T = opts.tileSize ?? MRMS_TILE_SIZE;
        this.W = this.T + 2 * MRMS_TILE_HALO;
        this.alloc = opts.alloc ?? ((n) => new ArrayBuffer(n));
    }

    /** Grid of the file being decoded; set when `begin` runs, before any tile is emitted. */
    get currentGrid(): GridInfo { return this.grid; }

    private allocate(bytes: number): ArrayBuffer {
        this.stats.allocatedBytes += bytes;
        this.live += bytes;
        if (this.live > this.stats.peakLiveBytes) this.stats.peakLiveBytes = this.live;
        return this.alloc(bytes);
    }

    private release(bytes: number): void {
        this.live -= bytes;
    }

    begin(grid: GridInfo): SinkSignal {
        this.grid = grid;
        const noCov = this.opts.noCoverageValue ?? -999;
        this.xnc = packedOf(noCov, grid);
        const seen = new Set<number>();
        for (const v of this.opts.sentinels) {
            if (v === noCov) continue;
            const x = packedOf(v, grid);
            if (x !== null && x !== this.xnc && !seen.has(x)) { seen.add(x); this.xmiss.push(x); }
        }
        this.x0 = (0 - grid.R) / 2 ** grid.E;

        for (const key of this.opts.tiles) this.register(key);
        if (this.pending.length === 0) this.closed = true;
        return this.pending.length === 0 ? 'stop' : undefined;
    }

    /** Start collecting one tile. Returns false when the tile's rows have already passed. */
    private register(key: TileKey, minRow = 0): boolean {
        const grid = this.grid;
        const id = `${key.level}/${key.tx}/${key.ty}`;
        if (this.known.has(id)) return this.pending.some((p) => p.key.level === key.level && p.key.tx === key.tx && p.key.ty === key.ty);
        const s = 2 ** key.level;
        const rowStart = Math.max(0, (key.ty * this.T - MRMS_TILE_HALO) * s);
        const rowEnd = Math.min(grid.nj - 1, ((key.ty + 1) * this.T + MRMS_TILE_HALO) * s - 1);
        const colStart = Math.max(0, (key.tx * this.T - MRMS_TILE_HALO) * s);
        if (rowStart > rowEnd || colStart > grid.ni - 1) {
            this.known.add(id);
            this.emitEmpty(key);
            return true;
        }
        if (rowStart < minRow) return false;
        this.known.add(id);
        const bytesPer = grid.nbits <= 8 ? 1 : grid.nbits <= 16 ? 2 : 4;
        const n = this.W * this.W;
        const work = bytesPer === 1 ? new Uint8Array(this.allocate(n))
            : bytesPer === 2 ? new Uint16Array(this.allocate(n * 2)) : new Uint32Array(this.allocate(n * 4));
        // One row of accumulators, only for pooled levels (nearest and level 0 copy straight in).
        const pooled = s > 1 && this.opts.pool !== 'nearest';
        const accRow = () => new Float64Array(this.allocate(pooled ? this.W * 8 : 0)).fill(NONE);
        const acc = accRow(), accMiss = accRow();
        const accD = new Float64Array(this.allocate(pooled && this.opts.pool === 'maxAbs' ? this.W * 8 : 0)).fill(NONE);
        this.pending.push({
            key, s, rowStart, rowEnd, work, acc, accD, accMiss,
            accBytes: acc.byteLength + accD.byteLength + accMiss.byteLength,
        });
        if (rowEnd > this.lastWantedRow) this.lastWantedRow = rowEnd;
        return true;
    }

    /**
     * Join a running pass. A tile is accepted only if none of its rows have been delivered yet;
     * the rest are returned so the caller can decode them in a new pass.
     */
    addTiles(keys: TileKey[]): { accepted: TileKey[]; rejected: TileKey[] } {
        if (this.closed) return { accepted: [], rejected: [...keys] };
        if (!this.grid) {
            this.opts.tiles.push(...keys);
            return { accepted: [...keys], rejected: [] };
        }
        const accepted: TileKey[] = [];
        const rejected: TileKey[] = [];
        for (const key of keys) (this.register(key, this.stats.rowsSeen) ? accepted : rejected).push(key);
        return { accepted, rejected };
    }

    row(y: number, src: PackedRow): SinkSignal {
        this.stats.rowsSeen++;
        const done: Pending[] = [];
        for (const p of this.pending) {
            if (y < p.rowStart || y > p.rowEnd) continue;
            this.consume(p, y, src);
            if (y === p.rowEnd) done.push(p);
        }
        for (const p of done) {
            this.pending.splice(this.pending.indexOf(p), 1);
            this.finalize(p);
        }
        if (this.pending.length === 0) this.closed = true;
        return this.pending.length === 0 ? 'stop' : undefined;
    }

    finish(): void {
        this.closed = true;
        // Rows ended before a tile completed (corrupt or stopped stream): drop partial tiles.
        for (const p of this.pending) this.release(p.work.byteLength + p.accBytes);
        this.pending = [];
    }

    private consume(p: Pending, y: number, src: PackedRow): void {
        const g = this.grid;
        const { T, W } = this;
        const s = p.s;
        const b = Math.floor(y / s);
        const j = b - p.key.ty * T;
        if (j < -MRMS_TILE_HALO || j > T) return;
        const rowBase = (j + MRMS_TILE_HALO) * W + MRMS_TILE_HALO;
        const work = p.work;
        const x0Tile = p.key.tx * T;

        if (s === 1) {
            for (let i = -MRMS_TILE_HALO; i <= T; i++) {
                const x = x0Tile + i;
                if (x >= 0 && x < g.ni) work[rowBase + i] = src[x];
            }
            return;
        }

        if (this.opts.pool === 'nearest') {
            if (y !== Math.min(b * s + (s >> 1), g.nj - 1)) return;
            for (let i = -MRMS_TILE_HALO; i <= T; i++) {
                const xs = (x0Tile + i) * s;
                if (xs < 0 || xs >= g.ni) continue;
                work[rowBase + i] = src[Math.min(xs + (s >> 1), g.ni - 1)];
            }
            return;
        }

        const { acc, accD, accMiss } = p;
        const abs = this.opts.pool === 'maxAbs';
        const xnc = this.xnc ?? -2;
        const miss = this.xmiss;
        const x0 = this.x0;
        for (let i = -MRMS_TILE_HALO; i <= T; i++) {
            const xs = (x0Tile + i) * s;
            if (xs < 0 || xs >= g.ni) continue;
            const xe = Math.min(xs + s, g.ni);
            const k = i + MRMS_TILE_HALO;
            let m = acc[k], d = abs ? accD[k] : NONE, ms = accMiss[k];
            for (let x = xs; x < xe; x++) {
                const v = src[x];
                if (v === xnc) continue;
                let isMiss = false;
                for (let q = 0; q < miss.length; q++) if (v === miss[q]) { isMiss = true; break; }
                if (isMiss) { if (ms < 0) ms = v; continue; }
                if (abs) {
                    const dv = Math.abs(v - x0);
                    if (dv > d || (dv === d && v > m)) { d = dv; m = v; }
                } else if (v > m) {
                    m = v;
                }
            }
            acc[k] = m; accMiss[k] = ms;
            if (abs) accD[k] = d;
        }

        if (y % s === s - 1 || y === g.nj - 1) {
            const fill = this.xnc ?? 0;
            for (let i = -MRMS_TILE_HALO; i <= T; i++) {
                const xs = (x0Tile + i) * s;
                if (xs < 0 || xs >= g.ni) continue;
                const k = i + MRMS_TILE_HALO;
                work[rowBase + i] = acc[k] >= 0 ? acc[k] : accMiss[k] >= 0 ? accMiss[k] : fill;
                acc[k] = NONE; accMiss[k] = NONE;
                if (abs) accD[k] = NONE;
            }
        }
    }

    private emitEmpty(key: TileKey): void {
        const data = this.allocate(this.W * this.W);
        this.release(this.W * this.W);
        this.stats.tilesEmitted++;
        this.opts.onTile({ key, width: this.W, height: this.W, codeBits: 8, base: 0, data });
    }

    private finalize(p: Pending): void {
        const g = this.grid;
        const { T, W } = this;
        const s = p.s;
        const work = p.work;
        const xnc = this.xnc ?? -2;
        const miss = this.xmiss;
        const isMissX = (v: number) => { for (let q = 0; q < miss.length; q++) if (v === miss[q]) return true; return false; };
        const covered = (i: number, j: number) => {
            const xs = (p.key.tx * T + i) * s, ys = (p.key.ty * T + j) * s;
            return xs >= 0 && xs < g.ni && ys >= 0 && ys < g.nj;
        };

        // Pass 1: range of real values.
        let min = Infinity, max = -Infinity;
        for (let j = -MRMS_TILE_HALO; j <= T; j++) {
            const rb = (j + MRMS_TILE_HALO) * W + MRMS_TILE_HALO;
            for (let i = -MRMS_TILE_HALO; i <= T; i++) {
                if (!covered(i, j)) continue;
                const v = work[rb + i];
                if (v === xnc || isMissX(v)) continue;
                if (v < min) min = v;
                if (v > max) max = v;
            }
        }
        const hasReal = min <= max;
        const base = hasReal ? min : 0;
        const maxCode = hasReal ? max - min + 2 : 1;
        const codeBits: 8 | 16 | 32 = maxCode <= 0xff ? 8 : maxCode <= 0xffff ? 16 : 32;
        const workBits = work.BYTES_PER_ELEMENT * 8;

        // Reuse the working buffer when the code width matches it; otherwise allocate the exact width.
        const n = W * W;
        let out: Uint8Array | Uint16Array | Uint32Array;
        let buffer: ArrayBuffer;
        let reuse = false;
        if (codeBits === workBits) {
            out = work;
            buffer = work.buffer as ArrayBuffer;
            reuse = true;
        } else {
            buffer = this.allocate(n * (codeBits / 8));
            out = codeBits === 8 ? new Uint8Array(buffer) : codeBits === 16 ? new Uint16Array(buffer) : new Uint32Array(buffer);
        }
        for (let j = -MRMS_TILE_HALO; j <= T; j++) {
            const rb = (j + MRMS_TILE_HALO) * W + MRMS_TILE_HALO;
            for (let i = -MRMS_TILE_HALO; i <= T; i++) {
                const idx = rb + i;
                let code: number;
                if (!covered(i, j)) code = 0;
                else {
                    const v = work[idx];
                    code = v === xnc ? 0 : isMissX(v) ? 1 : v - base + 2;
                }
                out[idx] = code;
            }
        }
        this.release(p.accBytes);
        if (!reuse) this.release(work.byteLength);
        this.live -= reuse ? work.byteLength : buffer.byteLength; // the tile leaves the sink
        this.stats.tilesEmitted++;
        this.opts.onTile({ key: p.key, width: W, height: W, codeBits, base, data: buffer });
    }
}
