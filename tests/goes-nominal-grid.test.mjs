import assert from 'node:assert/strict';
import test from 'node:test';
import { pyramidFromWire } from '@edgewarn/web-utils/goes';
import { nominalGoesGrid } from '../src/components/Map/layers/goes/goesNominalGrid.ts';

const EARTH = { perspectivePointHeight: 35786023, semiMajorAxis: 6378137, semiMinorAxis: 6356752.31414, lon0: -75 };
const grid = (x0, y0, step, width, height) => ({ x0, y0, dx: step, dy: -step, width, height, ...EARTH });
/** Grids read from NOAA files: GOES-19, 2026-12-21, and GOES-16, 2021-07-19, which match to the last bit. */
const FILES = [
    ['C', 2, grid(-0.10133200138807297, 0.12821200489997864, 0.000056000000768108293, 2500, 1500), 'CMIPC C13'],
    ['C', 1, grid(-0.10134600102901459, 0.12822599709033966, 0.000028000000384054147, 5000, 3000), 'CMIPC C01'],
    ['C', 0.5, grid(-0.1013529971241951, 0.12823300063610077, 0.000014000000192027073, 10000, 6000), 'CMIPC C02'],
    ['F', 2, grid(-0.15184399485588074, 0.15184399485588074, 0.000056000000768108293, 5424, 5424), 'CMIPF C13'],
];

test('the fixed grids are the ones in the files, so tiles chosen on them need no correction', () => {
    for (const [sector, km, wire, name] of FILES) {
        const file = pyramidFromWire(wire), nominal = nominalGoesGrid(sector, km);
        assert.equal(nominal.id, file.id, name);
        // Within a thousandth of a pixel: the 1 and 0.5 km files round their own offsets to float32.
        for (const axis of ['x0', 'y0']) assert.ok(Math.abs(nominal[axis] - file[axis]) < file.dx / 1000, `${name} ${axis}`);
    }
});

test('a mesoscale box moves, so it has no fixed grid', () => {
    assert.equal(nominalGoesGrid('M1', 2), null);
    assert.equal(nominalGoesGrid('M2', 0.5), null);
});
