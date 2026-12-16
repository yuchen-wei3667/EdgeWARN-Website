import type { ModelGrid } from '@edgewarn/web-utils/grib2';
import type { GridProjection } from '../../../../utils/models/projection/types.ts';
import type { ModelTileKey } from '../../../../utils/models/protocol.ts';
import { allTiles, levelLayout } from '@edgewarn/web-utils/models';
import { visibleModelTiles, type ViewBounds } from './modelGeometry.ts';

/** Everything of a decoded grid that places it on the globe, as a cache key. Two frames of a moving grid share one only when they share a corner. */
export function movingGridKey(g: ModelGrid): string {
    return g.projection === 'latlon'
        ? `${g.nx}x${g.ny}:${g.lat1}:${g.lon1}:${g.dlat}:${g.dlon}:${g.scanMode}:${JSON.stringify(g.rotation ?? null)}`
        : `${g.nx}x${g.ny}:${g.lat1}:${g.lon1}:${'lov' in g ? g.lov : g.latD}:${g.dx}:${g.dy}:${g.scanMode}`;
}

/**
 * The tiles of a level to request for a frame. A fixed grid asks for the ones in view. A moving grid cannot: where its
 * cells lie is only known once the frame is decoded, so the plan is every tile of the level (a storm nest is a few
 * tiles, and one decode serves them all). The tile indices only count cells, so they do not depend on the corner.
 */
export function planModelTiles(
    moving: boolean, proj: GridProjection, bounds: ViewBounds, level: number, factors: readonly number[], ring: number,
): ModelTileKey[] {
    return moving ? allTiles(levelLayout(level, proj.nx, proj.ny, factors)) : visibleModelTiles(proj, bounds, level, factors, ring);
}
