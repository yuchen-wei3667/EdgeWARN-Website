import test from 'node:test';
import assert from 'node:assert/strict';
import { GoesTileSink } from '../src/utils/goes/tiling/GoesTileSink.ts';

// A synthetic 2000 x 1000 source with a few fill pixels; tiles are 64 texels so several fit.
const W = 2000, H = 1000, FILL = 65535, T = 64;
const code = (x, y) => ((x === 7 && y === 3) || (x >= 1504 && x < 1512 && y >= 600 && y < 608) ? FILL : (x * 13 + y * 7) % 4000);

function feed(sink, chunkRows = 13) {
    const [r0, r1] = sink.rowRange;
    const buf = new Uint16Array(chunkRows * W);
    // Stream every row of the file like readRows would: whole chunks, ascending.
    for (let y0 = 0; y0 < H; y0 += chunkRows) {
        const count = Math.min(chunkRows, H - y0);
        if (y0 + count <= r0 || y0 >= r1) continue;
        for (let k = 0; k < count; k++) for (let x = 0; x < W; x++) buf[k * W + x] = code(x, y0 + k);
        sink.rows(y0, buf.subarray(0, count * W), W, count);
    }
    sink.finish();
}

function cut(level, ty, txs) {
    const tiles = new Map();
    const sink = new GoesTileSink({ width: W, height: H, level, ty, txs, fill: FILL, tileSize: T, onTile: (t) => tiles.set(t.key.tx, t) });
    feed(sink);
    return { tiles, sink };
}

/** Reference: rounded mean of the non-fill codes in a 2^level block, or fill. */
function pooled(level, u, t) {
    const s = 2 ** level;
    let sum = 0, n = 0;
    for (let y = t * s; y < Math.min(H, (t + 1) * s); y++) {
        for (let x = u * s; x < Math.min(W, (u + 1) * s); x++) { const c = code(x, y); if (c !== FILL) { sum += c; n++; } }
    }
    return n ? Math.round(sum / n) : FILL;
}

const texel = (tile, i, j) => new Uint16Array(tile.data)[(j + 1) * tile.width + (i + 1)]; // interior (i, j), past the halo

test('a level-0 interior equals the matching window, and the halo equals the neighbour edge', () => {
    const { tiles } = cut(0, 2, [3, 4]);
    const a = tiles.get(3), b = tiles.get(4);
    assert.deepEqual([a.width, a.height], [T + 2, T + 2]);
    for (let j = 0; j < T; j += 5) for (let i = 0; i < T; i += 3) assert.equal(texel(a, i, j), code(3 * T + i, 2 * T + j));
    for (let j = -1; j <= T; j++) {
        assert.equal(texel(a, T, j), texel(b, 0, j), `right halo row ${j}`);
        assert.equal(texel(b, -1, j), texel(a, T - 1, j), `left halo row ${j}`);
    }
    assert.equal(texel(a, 0, -1), code(3 * T, 2 * T - 1), 'top halo is the row above');
});

test('pooled levels equal the reference mean, ignore fill, and keep all-fill blocks as fill', () => {
    for (const level of [1, 2, 3]) {
        const { tiles } = cut(level, 0, [0, 1, 2]);
        for (const [tx, tile] of tiles) {
            for (let j = -1; j <= T; j += 7) {
                for (let i = -1; i <= T; i += 5) {
                    const u = tx * T + i, t = j;
                    if (u < 0 || t < 0) { assert.equal(texel(tile, i, j), FILL, 'outside the grid is fill'); continue; }
                    assert.equal(texel(tile, i, j), pooled(level, u, t), `level ${level} texel (${u}, ${t})`);
                }
            }
        }
    }
    // One fill pixel in a 2x2 block never drags the mean down.
    const { tiles } = cut(1, 0, [0]);
    assert.equal(texel(tiles.get(0), 3, 1), Math.round((code(6, 2) + code(6, 3) + code(7, 2)) / 3));
    // The 8x8 fill block becomes fill at level 3.
    const l3 = cut(3, Math.floor(75 / T), [Math.floor(188 / T)]);
    assert.equal(texel(l3.tiles.get(Math.floor(188 / T)), 188 % T, 75 % T), FILL);
});

test('edge tiles are padded with fill and every tile is emitted exactly once', () => {
    const level = 2, s = 4;
    const wL = Math.ceil(W / s), hL = Math.ceil(H / s);
    const lastTx = Math.ceil(wL / T) - 1, lastTy = Math.ceil(hL / T) - 1;
    let count = 0;
    const tiles = new Map();
    const sink = new GoesTileSink({ width: W, height: H, level, ty: lastTy, txs: [lastTx, lastTx], fill: FILL, tileSize: T, onTile: (t) => { count++; tiles.set(t.key.tx, t); } });
    feed(sink);
    sink.finish();
    assert.equal(count, 1, 'duplicate columns and a second finish() emit nothing more');
    const tile = tiles.get(lastTx);
    assert.equal(texel(tile, wL - lastTx * T, 0), FILL, 'past the right edge');
    assert.equal(texel(tile, 0, hL - lastTy * T), FILL, 'past the bottom edge');
    assert.equal(texel(tile, wL - lastTx * T - 1, hL - lastTy * T - 1), pooled(level, wL - 1, hL - 1), 'the last texel pools a partial block');
});

test('memory stays within the wanted tiles plus one accumulator row, and rows out of order are refused', () => {
    const { sink } = cut(2, 1, [0, 1]);
    const tiles = 2 * (T + 2) ** 2 * 2;
    const accumulator = (2 * T + 2) * (4 + 2);
    assert.ok(sink.allocatedBytes <= tiles + accumulator, `${sink.allocatedBytes} bytes`);
    const s = new GoesTileSink({ width: W, height: H, level: 0, ty: 0, txs: [0], fill: FILL, tileSize: T, onTile: () => {} });
    const row = new Uint16Array(W);
    s.rows(10, row, W, 1);
    assert.throws(() => s.rows(5, row, W, 1), /ascending/);
});

test('a tile is emitted as soon as its last row is in, before finish()', () => {
    const emitted = [];
    const sink = new GoesTileSink({ width: W, height: H, level: 0, ty: 0, txs: [0], fill: FILL, tileSize: T, onTile: (t) => emitted.push(t) });
    assert.deepEqual(sink.rowRange, [0, T + 1]);
    const row = new Uint16Array(W);
    for (let y = 0; y <= T; y++) sink.rows(y, row, W, 1);
    assert.equal(emitted.length, 1);
    assert.ok(sink.done);
});
