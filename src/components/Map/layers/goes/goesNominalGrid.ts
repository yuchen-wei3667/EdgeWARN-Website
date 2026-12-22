import { pyramidFromWire } from '@edgewarn/web-utils/goes';
import type { GoesSectorId, PyramidGrid } from '@edgewarn/web-utils/goes';

/** The 2 km pixel step and sub-satellite geometry of every GOES-East file, exactly as the files give them. */
const STEP = 0.000056000000768108293;
const EARTH = { dx: STEP, dy: -STEP, perspectivePointHeight: 35786023, semiMajorAxis: 6378137, semiMinorAxis: 6356752.31414, lon0: -75 };

/** The fixed 2 km grids of the sectors that never move (the same in GOES-16 files from 2021 and GOES-19 files today). */
const FIXED: Partial<Record<GoesSectorId, Parameters<typeof pyramidFromWire>[0]>> = {
    C: { ...EARTH, x0: -0.10133200138807297, y0: 0.12821200489997864, width: 2500, height: 1500 },
    F: { ...EARTH, x0: -0.15184399485588074, y0: 0.15184399485588074, width: 5424, height: 5424 },
};

/**
 * The pyramid grid of a sector at `nativeKm` per pixel, or null for a mesoscale box, which moves. Used to choose tiles
 * before any of a scan's files has been read; the file's own grid replaces it if it ever differs.
 */
export function nominalGoesGrid(sector: GoesSectorId, nativeKm: number): PyramidGrid | null {
    const grid = FIXED[sector];
    return grid ? pyramidFromWire(grid, Math.log2(2 / nativeKm)) : null;
}
