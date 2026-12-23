import type { LonLat } from '@edgewarn/web-utils/goes';
import { footprintIntersectsView } from '@edgewarn/web-utils/goes/feed';
import type { LonLatBounds } from '@edgewarn/web-utils/goes/feed';

/**
 * GOES imagery is placed at longitudes unwrapped around its satellite, so a disk that crosses the antimeridian runs past
 * -180 (GOES-West's reaches -208). The map's view is unwrapped around its own centre, up to half a world the other way,
 * so the two meet only once the imagery is moved by whole worlds.
 */
const COPIES = [-1, 0, 1] as const;

/** A geostationary satellite sees at most 81.3 degrees of longitude to either side of its own. */
const REACH_DEG = 82;

/** Offsets, in worlds, at which a satellite over `lon0` can have imagery in the view. */
export function worldShifts(lon0: number, view: Pick<LonLatBounds, 'west' | 'east'>): number[] {
    return COPIES.filter((k) => lon0 + REACH_DEG + 360 * k > view.west && lon0 - REACH_DEG + 360 * k < view.east);
}

/** True when a footprint is in the view, in any copy of the world. */
export function footprintInView(ring: LonLat[], view: LonLatBounds): boolean {
    return COPIES.some((k) => footprintIntersectsView(ring, { ...view, west: view.west - 360 * k, east: view.east - 360 * k }));
}
