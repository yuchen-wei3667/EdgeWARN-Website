/**
 * What each river gauge draws, as map features: the tube's image, its drawing order and its label. Pure, so
 * the rules for a past, present and future map time are tested without a map.
 */
import { RIVER_STAGE_COLORS } from '@/components/Map/constants';
import type { RiverHorizon } from '@/utils/api/nwps';
import {
    formatStage, RIVER_CATEGORIES, RIVER_TUBE_FLOOD, RIVER_TUBE_LEVELS, riverRank, worstCategory,
    type RiverCategory, type RiverGauge, type RiverReading,
} from '@/utils/rivers/riverStage';
import type { RiverTube } from './spriteImages';

const DAY_MS = 24 * 60 * 60 * 1000;
/** NOAA's per-day layers run out here; later than this the whole forecast stands in. */
const LAST_DAY = 14;

/** The forecast days either side of a map time ahead of now: gauges reach at least `before` and at most `after`. */
export function horizonDays(aheadMs: number): { before: number; after: number } {
    const after = Math.min(LAST_DAY, Math.max(1, Math.ceil(aheadMs / DAY_MS)));
    return { before: after - 1, after };
}

/** A map time ahead of now, with the day layers around it (missing while they load). */
export interface RiverCursor {
    t: number;
    before: RiverHorizon | null;
    after: RiverHorizon | null;
}

/**
 * The tube's two levels. `now` is the current category, or at a map time ahead of now the highest one the
 * official forecast is known to have reached by then. `peak` is the forecast's highest, when it is still higher.
 */
export function gaugeLevels(gauge: RiverGauge, cursor: RiverCursor | null): { now: RiverReading | null; peak: RiverReading | null } {
    let now = gauge.observed;
    if (cursor) {
        const after = cursor.after?.get(gauge.lid);
        const reached = [
            gauge.peak && gauge.peak.t <= cursor.t ? gauge.peak : null,
            // The day layer gives its highest level's own time, so a crest later that day is not claimed early.
            after && after.t <= cursor.t ? after : null,
            cursor.before?.get(gauge.lid) ?? null,
        ];
        for (const reading of reached) {
            if (reading && (now === null || riverRank(reading.category) > riverRank(now.category))) now = reading;
        }
    }
    const peak = gauge.peak && riverRank(gauge.peak.category) > (now === null ? 0 : riverRank(now.category)) ? gauge.peak : null;
    return { now, peak };
}

export const riverImageId = (now: RiverCategory | null, peak: RiverCategory | null): string => `river-tube-${now ?? 'unknown'}-${peak ?? 'flat'}`;

const water = (category: RiverCategory) => ({ level: RIVER_TUBE_LEVELS[category], color: RIVER_STAGE_COLORS[category] });

/** Every tube the map can ask for. */
export function riverTubes(): Array<{ id: string; tube: RiverTube }> {
    return [null, ...RIVER_CATEGORIES].flatMap((now) => [null, ...RIVER_CATEGORIES]
        .filter((peak) => peak === null || riverRank(peak) > (now === null ? 0 : riverRank(now)))
        .map((peak) => ({
            id: riverImageId(now, peak),
            tube: { now: now && water(now), peak: peak && water(peak), flood: RIVER_TUBE_FLOOD },
        })));
}

/** Gauges at or forecast to action stage or more; the rest only fill in once the map is close. */
export const isElevated = (gauge: RiverGauge): boolean => worstCategory(gauge) !== 'none';

export function riverFeature(gauge: RiverGauge, cursor: RiverCursor | null, when: (t: number) => string): GeoJSON.Feature {
    const { now, peak } = gaugeLevels(gauge, cursor);
    // A forecast level carries its time; the current one needs none.
    const forecast = peak ?? (now === gauge.observed ? null : now);
    const label = forecast ? `${formatStage(forecast.value, gauge.units)} ${when(forecast.t)}` : now ? formatStage(now.value, gauge.units) : '';
    return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [gauge.lon, gauge.lat] },
        properties: {
            lid: gauge.lid,
            _icon: riverImageId(now?.category ?? null, peak?.category ?? null),
            _rank: Math.max(now ? riverRank(now.category) : 0, peak ? riverRank(peak.category) : 0),
            _label: label,
        },
    };
}
