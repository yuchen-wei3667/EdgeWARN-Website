/**
 * The velocity products' shared terms: which derivation a job runs, how frames are named, and the storm motion.
 *
 * Storm-relative velocity needs no cut of its own: the shader and the readout take the storm motion's share along the
 * beam off the dealiased velocity. The maths that does make new cuts is in `velocityCuts.ts`, which only the worker loads.
 */
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';

/** What a job makes of a velocity cut. Without one the cut is left as decoded. */
export type VelocityDerivation = 'dealias' | 'shear';

/** Storm motion as forecasters write it: the direction it comes from (degrees) and its speed. */
export interface StormMotion {
    fromDeg: number;
    knots: number;
}

/** The fastest storm motion that can be set by hand. */
export const STORM_MOTION_MAX_KNOTS = 100;

const RAD = Math.PI / 180;
const MPS_PER_KNOT = 1852 / 3600;

/** The name a frame goes by in keys: its moment, and what was made of it. */
export const frameMoment = (moment: string, derive?: VelocityDerivation): string => (derive ? `${moment}~${derive}` : moment);

/**
 * The same volumes read from Level II where a file or chunks exist: the only place velocity is still as the radar
 * measured it, folds and all. A volume without either stays on Level III.
 */
export const preferLevelTwo = (volumes: readonly NexradVolume[]): NexradVolume[] => volumes.map((v) => {
    if (v.source !== 'level3') return v;
    if (v.archiveKey) return { ...v, source: 'archive' };
    return v.chunks?.length ? { ...v, source: 'chunks' } : v;
});

/** The motion as metres per second toward the east and the north. */
export function motionVector({ fromDeg, knots }: StormMotion): [number, number] {
    const speed = knots * MPS_PER_KNOT;
    return [-speed * Math.sin(fromDeg * RAD), -speed * Math.cos(fromDeg * RAD)];
}

/** The part of the storm motion a beam sees (m/s, away from the radar is positive), at an azimuth and elevation in degrees. */
export function motionAlongBeam([east, north]: readonly [number, number], azimuthDeg: number, elevationDeg: number): number {
    return (east * Math.sin(azimuthDeg * RAD) + north * Math.cos(azimuthDeg * RAD)) * Math.cos(elevationDeg * RAD);
}
