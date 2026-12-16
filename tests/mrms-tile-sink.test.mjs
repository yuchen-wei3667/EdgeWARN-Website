import test from 'node:test';
import assert from 'node:assert/strict';
import { TileSink } from '../src/utils/mrms/tiling/TileSink.ts';
import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import { buildPngGrib, chunkedStream, seededValues } from './fixtures/mrms/grib2-builder.mjs';

// Physical = X + R with R = -1000, so X=1 is -999 (no coverage), X=901 is -99 and X=997 is -3.
const R = -1000, XNC = 1, XMISS = 901, XMISS3 = 997;
const SENTINELS = [-999, -99, -3];
const grid = (ni, nj, nbits = 16) => ({
    ni, nj, lat1: 55, lon1: 230, lat2: 20, lon2: 300, di: 0.01, dj: 0.01, scanMode: 0, R, E: 0, D: 0, nbits, template: 41, refTime: '',
});

/** Gradient + hash noise, with sentinel patches placed so blocks mix real and sentinel pixels. */
function makeField(ni, nj, { lo = 1100, span = 50000 } = {}) {
    const f = new Uint32Array(ni * nj);
    let h = 7;
    for (let y = 0; y < nj; y++) {
        for (let x = 0; x < ni; x++) {
            h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
            let v = lo + Math.floor(((x * 31 + y * 17) % span) * 0.9) + (h >>> 28);
            const r = h >>> 20 & 0xff;
            if (r < 6) v = XNC; else if (r < 12) v = XMISS; else if (r < 16) v = XMISS3;
            if (x > ni * 0.6 && y > nj * 0.6 && x < ni * 0.7) v = XNC; // an all-no-coverage patch
            f[y * ni + x] = v;
        }
    }
    return f;
}

function runSink(field, ni, nj, sinkOpts, nbits = 16) {
    const tiles = new Map();
    const order = [];
    const sink = new TileSink({ sentinels: SENTINELS, onTile: (t) => { tiles.set(`${t.key.level}/${t.key.tx}/${t.key.ty}`, t); order.push(t.key); }, ...sinkOpts });
    const g = grid(ni, nj, nbits);
    let sig = sink.begin(g);
    let stoppedAt = -1;
    const row = new Uint32Array(ni);
    for (let y = 0; y < nj && sig !== 'stop'; y++) {
        row.set(field.subarray(y * ni, (y + 1) * ni));
        sig = sink.row(y, row);
        if (sig === 'stop') stoppedAt = y;
    }
    sink.finish({ stopped: sig === 'stop', rowsRead: 0 });
    return { tiles, order, sink, stoppedAt };
}

const kindOf = (x) => (x === XNC ? 'none' : x === XMISS || x === XMISS3 ? 'miss' : 'real');

/** Direct definition of one texel on the full grid. */
function refTexel(field, ni, nj, T, pool, level, tx, ty, i, j) {
    const s = 2 ** level;
    const xs = (tx * T + i) * s, ys = (ty * T + j) * s;
    if (xs < 0 || xs >= ni || ys < 0 || ys >= nj) return { kind: 'none' };
    if (pool === 'nearest') {
        const x = field[Math.min(ys + (s >> 1), nj - 1) * ni + Math.min(xs + (s >> 1), ni - 1)];
        return kindOf(x) === 'real' ? { kind: 'real', x } : { kind: kindOf(x) };
    }
    let best = null, anyMiss = false, bestD = -1;
    for (let y = ys; y < Math.min(ys + s, nj); y++) {
        for (let x = xs; x < Math.min(xs + s, ni); x++) {
            const v = field[y * ni + x];
            const k = kindOf(v);
            if (k === 'miss') anyMiss = true;
            if (k !== 'real') continue;
            if (pool === 'max') { if (best === null || v > best) best = v; }
            else {
                const d = Math.abs(v - -R); // zero code is X = -R
                if (d > bestD || (d === bestD && v > best)) { bestD = d; best = v; }
            }
        }
    }
    return best !== null ? { kind: 'real', x: best } : { kind: anyMiss ? 'miss' : 'none' };
}

function decodeTexel(t, i, j) {
    const W = t.width;
    const code = new (t.codeBits === 8 ? Uint8Array : t.codeBits === 16 ? Uint16Array : Uint32Array)(t.data)[(j + 1) * W + (i + 1)];
    return code === 0 ? { kind: 'none' } : code === 1 ? { kind: 'miss' } : { kind: 'real', x: code - 2 + t.base };
}

function assertTileMatches(field, ni, nj, T, pool, t) {
    const { level, tx, ty } = t.key;
    assert.equal(t.width, T + 2);
    assert.equal(t.height, T + 2);
    assert.equal(t.data.byteLength, (T + 2) * (T + 2) * (t.codeBits / 8));
    for (let j = -1; j <= T; j++) {
        for (let i = -1; i <= T; i++) {
            assert.deepEqual(decodeTexel(t, i, j), refTexel(field, ni, nj, T, pool, level, tx, ty, i, j), `L${level} tile ${tx},${ty} texel ${i},${j}`);
        }
    }
}

const NI = 2000, NJ = 1000, T = 64;
const field = makeField(NI, NJ);

test('level 0 interiors equal the full-grid window and the halo equals the neighbour edge', () => {
    const keys = [];
    for (let ty = 0; ty <= 15; ty += 5) for (let tx = 0; tx <= 31; tx += 6) keys.push({ level: 0, tx, ty });
    const { tiles } = runSink(field, NI, NJ, { tiles: keys, pool: 'max', tileSize: T });
    assert.equal(tiles.size, keys.length);
    for (const t of tiles.values()) assertTileMatches(field, NI, NJ, T, 'max', t);
    // Spot-check the halo against the neighbour's interior directly.
    const a = tiles.get('0/6/5'), x0 = 6 * T;
    const codes = new Uint16Array(a.data);
    const leftHalo = codes[(10 + 1) * (T + 2)];
    assert.equal(leftHalo === 0 ? 'none' : leftHalo === 1 ? 'miss' : 'real', kindOf(field[(5 * T + 10) * NI + x0 - 1]));
});

for (const pool of ['max', 'nearest', 'maxAbs']) {
    test(`pooled levels 1-3 match the reference (${pool}), edge tiles padded with no-coverage`, () => {
        const keys = [];
        for (let level = 1; level <= 3; level++) {
            const span = T * 2 ** level;
            for (let ty = 0; ty * span < NJ + span; ty++) for (let tx = 0; tx * span < NI + span; tx++) keys.push({ level, tx, ty });
        }
        const { tiles } = runSink(field, NI, NJ, { tiles: keys, pool, tileSize: T });
        assert.equal(tiles.size, keys.length);
        for (const t of tiles.values()) assertTileMatches(field, NI, NJ, T, pool, t);
        // The last column/row tile at level 3 is partial: its far texels must be no-coverage.
        const edge = tiles.get('3/3/1');
        assert.deepEqual(decodeTexel(edge, T - 1, T - 1), { kind: 'none' });
    });
}

test('sentinels never win a pooled cell over real data, and missing beats no-coverage', () => {
    const ni = 8, nj = 8, f = new Uint32Array(ni * nj).fill(XNC);
    f[0] = XMISS; f[9] = 5000;      // block (0,0): missing + real -> real
    f[2] = XMISS;                    // block (1,0): missing + no-coverage -> missing
    // block (0,1) rows 2-3 cols 0-1 stays all no-coverage
    const { tiles } = runSink(f, ni, nj, { tiles: [{ level: 1, tx: 0, ty: 0 }], pool: 'max', tileSize: 4 });
    const t = tiles.get('1/0/0');
    assert.deepEqual(decodeTexel(t, 0, 0), { kind: 'real', x: 5000 });
    assert.deepEqual(decodeTexel(t, 1, 0), { kind: 'miss' });
    assert.deepEqual(decodeTexel(t, 0, 1), { kind: 'none' });
});

test('maxAbs keeps the value furthest from zero, so negative extremes survive', () => {
    const ni = 4, nj = 4, f = new Uint32Array(ni * nj).fill(1000); // X=1000 is physical 0
    f[1] = 1000 + 30; f[2] = 1000 - 80; f[5] = 1000 + 10; // block (0,0) = {0,+30,-80,+10}: -80 wins
    const { tiles } = runSink(f, ni, nj, { tiles: [{ level: 2, tx: 0, ty: 0 }], pool: 'maxAbs', tileSize: 1 });
    // level 2 block is 4x4, T=1 -> texel (0,0) pools the whole grid
    assert.deepEqual(decodeTexel(tiles.get('2/0/0'), 0, 0), { kind: 'real', x: 920 });
});

test('code encoding is exact and picks the smallest codeBits (8/16/24-bit sources)', () => {
    const ni = 40, nj = 40;
    const cases = [
        { name: 'tight range -> 8', nbits: 8, make: (i) => 100 + (i % 150), bits: 8, base: 100 },
        { name: 'wide 16-bit range -> 16', nbits: 16, make: (i) => 1100 + ((i * 977) % 60000), bits: 16 },
        { name: '24-bit with small range -> 16', nbits: 24, make: (i) => 8_000_000 + (i % 3000), bits: 16, base: 8_000_000 },
        { name: '24-bit with huge range -> 32', nbits: 24, make: (i) => i % 2 ? 20 + i : 16_000_000 - i, bits: 32 },
    ];
    for (const c of cases) {
        const f = new Uint32Array(ni * nj);
        for (let i = 0; i < f.length; i++) f[i] = c.make(i);
        const { tiles } = runSink(f, ni, nj, { tiles: [{ level: 0, tx: 0, ty: 0 }], pool: 'max', tileSize: 40 }, c.nbits);
        const t = tiles.get('0/0/0');
        assert.equal(t.codeBits, c.bits, c.name);
        if (c.base !== undefined) assert.equal(t.base, c.base, c.name);
        assertTileMatches(f, ni, nj, 40, 'max', t);
    }
});

test('a tile with only sentinels encodes as 0/1 codes at 8 bits', () => {
    const f = new Uint32Array(16).fill(XNC); f[5] = XMISS;
    const { tiles } = runSink(f, 4, 4, { tiles: [{ level: 0, tx: 0, ty: 0 }], pool: 'max', tileSize: 4 });
    const t = tiles.get('0/0/0');
    assert.equal(t.codeBits, 8);
    assert.deepEqual(decodeTexel(t, 1, 1), { kind: 'miss' });
    assert.deepEqual(decodeTexel(t, 0, 0), { kind: 'none' });
});

test('reports the last wanted row, emits tiles as soon as they complete, and stops after it', () => {
    const keys = [{ level: 0, tx: 1, ty: 2 }, { level: 0, tx: 0, ty: 0 }, { level: 1, tx: 0, ty: 0 }];
    const { order, sink, stoppedAt, tiles } = runSink(field, NI, NJ, { tiles: keys, pool: 'max', tileSize: T });
    // tile (1,2) level 0 spans rows 2T-1 .. 3T ; level 1 tile (0,0) spans rows 0 .. 2T+1
    assert.equal(sink.lastWantedRow, 3 * T);
    assert.equal(stoppedAt, 3 * T);
    assert.equal(sink.stats.rowsSeen, 3 * T + 1);
    assert.equal(tiles.size, 3);
    assert.deepEqual(order.map((k) => `${k.level}/${k.tx}/${k.ty}`), ['0/0/0', '1/0/0', '0/1/2']);
});

test('tiles outside the grid are emitted empty; all-outside requests stop immediately', () => {
    const { tiles, stoppedAt, sink } = runSink(field, NI, NJ, { tiles: [{ level: 0, tx: 500, ty: 500 }], pool: 'max', tileSize: T });
    const t = tiles.get('0/500/500');
    assert.ok(new Uint8Array(t.data).every((c) => c === 0));
    assert.equal(sink.stats.rowsSeen, 0);
    assert.equal(stoppedAt, -1);
});

test('duplicate keys produce one tile', () => {
    const k = { level: 0, tx: 0, ty: 0 };
    const { order } = runSink(field, NI, NJ, { tiles: [k, { ...k }], pool: 'max', tileSize: T });
    assert.equal(order.length, 1);
});

test('memory: live bytes never exceed the wanted tiles plus accumulators and one transient tile', () => {
    const mk = (level, tx, ty) => ({ level, tx, ty });
    for (const [pool, keys] of [
        ['max', [mk(0, 0, 0), mk(0, 1, 0), mk(0, 2, 1), mk(0, 3, 1), mk(0, 4, 2), mk(0, 5, 2)]],
        ['max', [mk(1, 0, 0), mk(1, 1, 0), mk(1, 2, 1)]],
        ['maxAbs', [mk(2, 0, 0), mk(2, 1, 0)]],
    ]) {
        const { sink } = runSink(field, NI, NJ, { tiles: keys, pool, tileSize: T });
        const tileBytes = (T + 2) * (T + 2) * 2; // 16-bit working type
        const acc = (T + 2) * 8 * (pool === 'maxAbs' ? 3 : 2);
        const pooled = keys[0].level > 0;
        const bound = keys.length * (tileBytes + (pooled ? acc : 0)) + (T + 2) * (T + 2) * 4;
        assert.ok(sink.stats.peakLiveBytes <= bound, `peak ${sink.stats.peakLiveBytes} > ${bound}`);
        // For 16-bit sources whose codes fit 16 bits the working buffers are reused outright.
        assert.ok(sink.stats.allocatedBytes <= keys.length * (tileBytes + (pooled ? acc : 0)) + keys.length * (T + 2) * (T + 2) * 4);
    }
    // No full-grid allocation: a single-tile run allocates far less than the grid.
    const { sink } = runSink(field, NI, NJ, { tiles: [mk(0, 0, 0)], pool: 'max', tileSize: T });
    assert.ok(sink.stats.allocatedBytes < NI * NJ * 2 / 100);
});

test('routes every sizeable allocation through the alloc hook', () => {
    let hooked = 0;
    const { sink } = runSink(field, NI, NJ, { tiles: [{ level: 1, tx: 0, ty: 0 }], pool: 'max', tileSize: T, alloc: (n) => { hooked += n; return new ArrayBuffer(n); } });
    assert.equal(hooked, sink.stats.allocatedBytes);
});

test('end to end: decodeGrib2 -> TileSink delivers tiles and cancels the download after the last wanted row', async () => {
    const ni = 300, nj = 600;
    const values = seededValues(ni * nj, 16, 99); // noise keeps the PNG large enough to see the early stop
    const buf = buildPngGrib({ values, ni, nj, R, filterFor: () => 1 });
    const { stream, state } = chunkedStream(buf, 700);
    const tiles = [];
    const sink = new TileSink({ tiles: [{ level: 0, tx: 1, ty: 0 }], pool: 'max', sentinels: SENTINELS, tileSize: 100, onTile: (t) => tiles.push(t) });
    const res = await decodeGrib2(stream, { mode: 'mrms', sink });
    assert.equal(res.stopped, true);
    assert.equal(res.rowsRead, 101);
    assert.equal(state.cancelled, true);
    assert.ok(state.bytesDelivered < buf.length / 2);
    assert.equal(tiles.length, 1);
    assertTileMatches(Uint32Array.from(values), ni, nj, 100, 'max', tiles[0]);
});
