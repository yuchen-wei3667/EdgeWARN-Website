import test from 'node:test';
import assert from 'node:assert/strict';
import { WindowSink } from '../src/utils/mrms/volume/WindowSink.ts';
import { decodeGrib2 } from '@edgewarn/web-utils/grib2';
import { buildPngGrib, chunkedStream, seededValues } from './fixtures/mrms/grib2-builder.mjs';

const NI = 120, NJ = 400;
const GRID = { lat1: 54.995, lon1: 230.005, di: 0.01, dj: 0.01, lat2: 51, lon2: 231.2 };

// 16 bit: Y = (R + X) / 10, so X=1 → -99.9... use R=-1000 /D=1: X=0 → -100, X=1 → -99.9; make sentinels explicit.
// Physical -999 → X = -999*10 - R = -8990 (negative, so use R = -9990): X=0 → -999, X=9000 → -99, X>=9900 real values.
const R16 = -9990, D16 = 1;
const toX16 = (physical) => Math.round(physical * 10 - R16);

function field16() {
    const values = new Array(NI * NJ);
    for (let y = 0; y < NJ; y++) for (let x = 0; x < NI; x++) {
        let phys = ((x * 7 + y * 3) % 80) - 10; // -10..69
        if ((x + y) % 11 === 0) phys = -99; // missing
        if ((x * y) % 17 === 0) phys = -999; // no coverage
        values[y * NI + x] = toX16(phys);
    }
    return values;
}
const expectedPhys = (v) => (R16 + v) / 10 ** D16;

test('keeps exactly the window, converts to physical values and turns sentinels into NaN (16 bit)', async () => {
    const values = field16();
    const file = buildPngGrib({ values, ni: NI, nj: NJ, depth: 16, ctype: 0, R: R16, D: D16, grid: GRID });
    const sink = new WindowSink({ rows: [100, 139], cols: [30, 89], sentinels: [-999, -99], expected: null });
    const { stream } = chunkedStream(file, 2048);
    const result = await decodeGrib2(stream, { mode: 'mrms', sink });
    assert.equal(result.stopped, true);
    assert.equal(sink.rowsKept, 40);
    assert.equal(sink.data.length, 40 * 60);
    for (let r = 0; r < 40; r++) for (let c = 0; c < 60; c++) {
        const x = values[(100 + r) * NI + 30 + c];
        const phys = expectedPhys(x);
        const got = sink.data[r * 60 + c];
        if (phys === -99 || phys === -999) assert.ok(Number.isNaN(got), `NaN at ${r},${c}`);
        else assert.ok(Math.abs(got - phys) < 1e-4, `value at ${r},${c}: ${got} vs ${phys}`);
    }
});

test('decodes 24-bit RhoHV style packing as Uint32 rows', async () => {
    const ni = 40, nj = 60;
    // Y = (R + X) / 100 with R = 0: X = 100 → 1.00; X=0 → 0
    const values = Array.from({ length: ni * nj }, (_, i) => 60 + (i % 41));
    values[5 * ni + 7] = 0;
    const file = buildPngGrib({ values, ni, nj, depth: 8, ctype: 2, R: 0, D: 2, grid: GRID });
    const sink = new WindowSink({ rows: [4, 9], cols: [5, 12], sentinels: [0], expected: null });
    await decodeGrib2(chunkedStream(file, 512).stream, { mode: 'mrms', sink });
    assert.ok(Number.isNaN(sink.data[(5 - 4) * 8 + (7 - 5)]));
    assert.ok(Math.abs(sink.data[0] - values[4 * ni + 5] / 100) < 1e-6);
});

test('answers stop right after the last row and reads fewer bytes than the whole file', async () => {
    const ni = 300, nj = 1600;
    const values = seededValues(ni * nj, 16, 3);
    const file = buildPngGrib({ values, ni, nj, R: -1000, grid: GRID });
    const sink = new WindowSink({ rows: [100, 119], cols: [10, 59], sentinels: [-999], expected: null });
    const signals = [];
    const original = sink.row.bind(sink);
    sink.row = (y, src) => { const s = original(y, src); signals.push([y, s]); return s; };
    const { stream, state } = chunkedStream(file, 4096);
    const result = await decodeGrib2(stream, { mode: 'mrms', sink });
    assert.equal(result.stopped, true);
    assert.deepEqual(signals.at(-1), [119, 'stop']);
    assert.equal(signals.filter(([, s]) => s === 'stop').length, 1);
    assert.equal(state.cancelled, true);
    assert.ok(state.bytesDelivered < file.length / 4, `${state.bytesDelivered} of ${file.length}`);
});

test('rejects a grid that is not the CONUS mosaic grid', async () => {
    const file = buildPngGrib({ values: new Array(20 * 10).fill(5), ni: 20, nj: 10, R: 0, grid: GRID });
    const sink = new WindowSink({ rows: [0, 3], cols: [0, 3], sentinels: [] });
    await assert.rejects(() => decodeGrib2(chunkedStream(file).stream, { mode: 'mrms', sink }), /grid differs/i);
});

test('rejects a window outside the grid', async () => {
    const file = buildPngGrib({ values: new Array(20 * 10).fill(5), ni: 20, nj: 10, R: 0, grid: GRID });
    const sink = new WindowSink({ rows: [0, 30], cols: [0, 3], sentinels: [], expected: null });
    await assert.rejects(() => decodeGrib2(chunkedStream(file).stream, { mode: 'mrms', sink }), /outside the grid/);
});
