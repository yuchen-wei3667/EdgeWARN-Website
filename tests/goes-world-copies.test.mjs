import assert from 'node:assert/strict';
import test from 'node:test';
import { pyramidFromWire } from '@edgewarn/web-utils/goes';
import { buildMesh, gridFootprint, viewportTiles } from '@edgewarn/web-utils/goes/feed';
import { footprintInView, worldShifts } from '../src/components/Map/layers/goes/goesWorldCopies.ts';
import { GOES_VERTEX_SHADER } from '../src/components/Map/maplibre/goesShader.ts';

const EAST = -75, WEST = -137;
const view = (west, east) => ({ west, east, south: -20, north: 20 });
/** GOES-18's Full Disk grid, read from CMIPF C13 on 2026-12-22. */
const DISK = pyramidFromWire({
    x0: -0.15184399485588074, y0: 0.15184399485588074, dx: 0.000056000000768108293, dy: -0.000056000000768108293, width: 5424, height: 5424,
    perspectivePointHeight: 35786023, semiMajorAxis: 6378137, semiMinorAxis: 6356752.31414, lon0: WEST,
});

test('a view over the United States draws one copy', () => {
    assert.deepEqual(worldShifts(EAST, view(-130, -60)), [0]);
    assert.deepEqual(worldShifts(WEST, view(-130, -60)), [0]);
});

test('a view on the far side of the antimeridian draws the copy one world over', () => {
    // MapLibre keeps the centre within +-180, so panning west past it turns -190 into 170.
    assert.deepEqual(worldShifts(WEST, view(160, 178)), [1]);
    assert.deepEqual(worldShifts(WEST, view(-200, -170)), [0]);
    assert.deepEqual(worldShifts(WEST, view(-300, 40)), [0], 'the disk one world east starts at 141');
    assert.deepEqual(worldShifts(WEST, view(-180, 180)), [0, 1], 'a whole-world view has the disk\'s two ends');
});

test('a view the satellite cannot see draws nothing', () => {
    assert.deepEqual(worldShifts(EAST, view(60, 100)), []);
});

test('the shifted mesh of GOES-West lands inside a view west of the antimeridian', () => {
    const bounds = view(160, 178);
    const [shift] = worldShifts(DISK.lon0, bounds);
    const tiles = viewportTiles(bounds, 0, DISK, 0);
    assert.ok(tiles.length > 0, 'tiles are chosen for the view');
    const inView = tiles.some((tile) => {
        const { vertices, indices } = buildMesh(DISK, tile);
        return [...indices].some((i) => { const lon = (vertices[i * 4] + shift) * 360 - 180; return lon > bounds.west && lon < bounds.east; });
    });
    assert.ok(inView);
    assert.match(GOES_VERTEX_SHADER, /a_pos\.x \+ u_worldShift/);
});

test('a footprint across the antimeridian is in view from either side of it', () => {
    const ring = gridFootprint(DISK);
    assert.ok(Math.min(...ring.map((p) => p.lon)) < -200);
    assert.ok(footprintInView(ring, view(160, 178)));
    assert.ok(footprintInView(ring, view(-179, -160)));
    assert.ok(!footprintInView(ring, view(60, 100)));
});
