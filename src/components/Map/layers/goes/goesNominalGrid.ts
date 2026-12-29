import { pyramidFromWire } from '@edgewarn/web-utils/goes';
import type { GoesSectorId, PyramidGrid } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '../../../../config/goes.ts';

/** The 2 km pixel step and earth of every GOES file, exactly as the files give them. */
const STEP = 0.000056000000768108293;
const EARTH = { dx: STEP, dy: -STEP, perspectivePointHeight: 35786023, semiMajorAxis: 6378137, semiMinorAxis: 6356752.31414 };
const DISK = { ...EARTH, x0: -0.15184399485588074, y0: 0.15184399485588074, width: 5424, height: 5424 };
const CONUS = { ...EARTH, y0: 0.12821200489997864, width: 2500, height: 1500 };

/**
 * The fixed 2 km grids of the sectors that never move, the same whichever satellite holds the slot (GOES-16 files from
 * 2021 and GOES-19 files today; GOES-17 files from 2022 and GOES-18 files today). West's CONUS sector is centred under
 * the satellite, East's is not.
 */
const FIXED: Record<GoesSatellite, Partial<Record<GoesSectorId, Parameters<typeof pyramidFromWire>[0]>>> = {
    east: { C: { ...CONUS, x0: -0.10133200138807297, lon0: -75 }, F: { ...DISK, lon0: -75 } },
    west: { C: { ...CONUS, x0: -0.06997200101613998, lon0: -137 }, F: { ...DISK, lon0: -137 } },
};

/**
 * The pyramid grid of a sector at `nativeKm` per pixel, or null for a mesoscale box, which moves. Used to choose tiles
 * before any of a scan's files has been read; the file's own grid replaces it if it ever differs.
 */
export function nominalGoesGrid(satellite: GoesSatellite, sector: GoesSectorId, nativeKm: number): PyramidGrid | null {
    const grid = FIXED[satellite][sector];
    return grid ? pyramidFromWire(grid, Math.log2(2 / nativeKm)) : null;
}
