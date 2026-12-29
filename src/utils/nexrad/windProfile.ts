/**
 * The radar's vertical wind profile (VWP): the wind at each height around the station, which the NWS works out from every
 * volume and publishes as the Level III product `NVW`. `@edgewarn/web-utils` decodes the table; this picks the winds the
 * NWS itself charts, and works out the shear and helicity a forecaster reads from them.
 */
import { decodeVadWindProfile } from '@edgewarn/web-utils/nexrad';
import type { VadLevel, VadWindProfile } from '@edgewarn/web-utils/nexrad';
import { level3Key, level3ObjectUrl, VAD_WIND_PROFILE_PRODUCT } from '@edgewarn/web-utils/nexrad/feed';
import { bulkShear, bunkersMotion, helicity } from '@edgewarn/web-utils/met';
import type { Column, Vec2 } from '@edgewarn/web-utils/met';
import { ExpiringMap } from '../helpers/expiringMap.ts';

export interface WindLevel {
    /** Height above the radar, m. */
    aglM: number;
    /** Wind toward the east and the north, m/s. */
    u: number;
    v: number;
    fromDeg: number;
    knots: number;
    /** How far the measured velocities scatter about this wind, knots. */
    rmsKt: number;
}

export interface WindProfile {
    /** Start of the volume, `YYYYMMDD-HHMMSS`. */
    volumeId: string;
    /** Lowest first; empty when the radar saw too little echo. */
    levels: WindLevel[];
}

/**
 * The winds of the NWS chart, plus the one or two below it. The product also lists the fits along a fixed 30 km circle,
 * which are the rows with a divergence and are left out of the chart. Where two rows share a height the chart has the one
 * from the longer range.
 */
export function chartLevels({ levels, radarHeightM }: Pick<VadWindProfile, 'levels' | 'radarHeightM'>): WindLevel[] {
    const byHeight = new Map<number, VadLevel>();
    for (const level of levels) {
        if (level.divergence !== null || level.altitudeM <= radarHeightM) continue;
        const held = byHeight.get(level.altitudeM);
        if (!held || level.slantRangeM > held.slantRangeM) byHeight.set(level.altitudeM, level);
    }
    return [...byHeight.values()].sort((a, b) => a.altitudeM - b.altitudeM).map((level) => ({
        aglM: level.altitudeM - radarHeightM, u: level.u, v: level.v, fromDeg: level.directionDeg, knots: level.speedKt, rmsKt: level.rmsKt,
    }));
}

/** The US Standard Atmosphere's pressure (hPa) at a height (m): the wind maths places its levels by pressure. */
const standardPressure = (z: number): number => 1013.25 * (1 - 2.25577e-5 * z) ** 5.25588;

/**
 * The profile as a sounding column with winds only. The radar measures nothing in the lowest few hundred feet, so the
 * lowest wind is carried down to the ground. Null with fewer than two winds.
 */
export function profileColumn({ levels }: Pick<WindProfile, 'levels'>): Column | null {
    if (levels.length < 2) return null;
    const rows = [{ ...levels[0], aglM: 0 }, ...levels];
    const field = (of: (row: WindLevel) => number) => Float32Array.from(rows, of);
    const missing = new Float32Array(rows.length).fill(NaN);
    const [z, p, u, v] = [field((r) => r.aglM), field((r) => standardPressure(r.aglM)), field((r) => r.u), field((r) => r.v)];
    return { validMs: 0, p, z, t: missing, td: missing, u, v, surface: { p: p[0], z: 0, t: NaN, td: NaN, u: u[0], v: v[0] } };
}

interface ProfileNumbers {
    /** Bulk shear from the ground, m/s. */
    shear1Km: number | null;
    shear6Km: number | null;
    /** Storm-relative helicity from the ground, m2/s2. */
    helicity1Km: number | null;
    helicity3Km: number | null;
    /** Where a right-moving and a left-moving supercell would go (Bunkers et al. 2000), m/s. */
    rightMover: Vec2 | null;
    leftMover: Vec2 | null;
    /** The motion the helicity is relative to: the one given, else the right mover. */
    motion: Vec2 | null;
}

/** A layer with a hole deeper than this has no shear or helicity: the wind in between is not known. */
const MAX_GAP_M = 1000;

/** Whether the winds cover the layer from the ground to `topM` without a deep hole. */
function covers(levels: readonly WindLevel[], topM: number): boolean {
    let below = 0;
    for (const { aglM } of levels) {
        if (aglM - below > MAX_GAP_M) return false;
        if (aglM >= topM) return true;
        below = aglM;
    }
    return false;
}

/** Shear, helicity and supercell motion of a profile, each null where the winds do not reach. */
export function profileNumbers(profile: Pick<WindProfile, 'levels'>, stormMotion: Vec2 | null): ProfileNumbers {
    const column = profileColumn(profile);
    const upTo = <T>(topM: number, value: (column: Column) => T | null): T | null => (column && covers(profile.levels, topM) ? value(column) : null);
    const movers = upTo(6000, bunkersMotion);
    const rightMover = movers?.right ?? null;
    const motion = stormMotion ?? rightMover;
    return {
        shear1Km: upTo(1000, (c) => bulkShear(c, 1000)),
        shear6Km: upTo(6000, (c) => bulkShear(c, 6000)),
        helicity1Km: motion && upTo(1000, (c) => helicity(c, 0, 1000, motion)),
        helicity3Km: motion && upTo(3000, (c) => helicity(c, 0, 3000, motion)),
        rightMover,
        leftMover: movers?.left ?? null,
        motion,
    };
}

/** Profiles by object key: a published product never changes. */
const CACHE_LIMIT = 200;
const cache = new ExpiringMap<string, WindProfile>();

/** The profile of one volume, or null when it has none (yet). */
export async function readWindProfile(
    site: string, volumeId: string, { signal, fetcher = globalThis.fetch }: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<WindProfile | null> {
    const key = level3Key(site, VAD_WIND_PROFILE_PRODUCT, volumeId);
    const held = cache.get(key);
    if (held) return held;
    const response = await fetcher(level3ObjectUrl(key), { signal });
    if (response.status === 404 || response.status === 403) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const profile = { volumeId, levels: chartLevels(decodeVadWindProfile(new Uint8Array(await response.arrayBuffer()))) };
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(key, profile);
    return profile;
}
