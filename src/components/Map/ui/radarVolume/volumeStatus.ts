import type { VolumeRegion } from '../../layers/mrmsVolume/VolumeDataClient';
import type { RadarVolumeApi, RangeNote, TimeNote } from '../../hooks/useRadarVolume';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { formatClock, formatClockTime, UTC_CLOCK, type ClockUnits } from '@/utils/units/displayUnits';

interface VolumeStatus {
    text: string;
    busy: boolean;
    warn: boolean;
    /** A fixed phrase for screen readers, when this state is worth announcing. The text itself changes with the cursor. */
    announce?: string;
}

/** One line for the chip over the plot: what is loading, what is missing, or why there is no data. */
export function volumeStatus(region: VolumeRegion | null, scanKnown: boolean, note: TimeNote): VolumeStatus {
    if (note?.kind === 'none') return { text: `No radar scan within 5 min of ${note.at}`, busy: false, warn: true };
    if (!region) return { text: scanKnown ? 'Outside the radar mosaic' : 'Finding the radar scan', busy: !scanKnown, warn: scanKnown };
    const total = region.levels.length;
    if (!region.done) return { text: `Loading ${region.loaded + region.failed}/${total} levels`, busy: true, warn: false };
    if (region.failed === total) return { text: region.error ?? 'No radar data for this scan', busy: false, warn: true };
    const first = region.levels[0].levelKm, last = region.levels[total - 1].levelKm;
    if (region.failed > 0) {
        const lost = region.levels.filter((_, i) => region.missing[i]).map((l) => `${l.levelKm} km`);
        return { text: `${region.loaded} levels · missing ${lost.join(', ')}`, busy: false, warn: true };
    }
    return { text: `${total} levels · ${first}–${last} km`, busy: false, warn: false };
}

/** `20:04:37Z` from a `YYYYMMDD-HHMMSS` stamp; with settings, in their zone and clock (`3:04:37 PM EST`). */
export const clockOf = (stamp: string, units: ClockUnits = UTC_CLOCK): string => {
    const ms = timestampToMs(stamp);
    if (ms === null) return '';
    return units.timeZone === 'utc' ? `${formatClockTime(ms, units, true)}Z` : formatClock(ms, units, true);
};

/** The chip text when the tools read a NEXRAD station: out of range first, then what is loading, then the result. */
export function polarStatus(
    volume: Pick<RadarVolumeApi, 'station' | 'polar' | 'timeNote'>, range: RangeNote | null, scanKnown: boolean, shape: 'line' | 'box',
): VolumeStatus {
    const id = volume.station?.siteId ?? 'The radar';
    if (range?.verdict === 'outside') {
        return { text: `Out of range of ${id}: this ${shape} is ${Math.round(range.nearMi)} mi away, the radar sees ${Math.round(range.limitMi)} mi`, busy: false, warn: true, announce: `Out of range of ${id}` };
    }
    if (volume.timeNote?.kind === 'none') return { text: `No ${id} volume at ${volume.timeNote.at}`, busy: false, warn: true };
    const polar = volume.polar;
    if (!polar) return { text: scanKnown ? `Reading ${id}` : `Finding the ${id} volume`, busy: true, warn: false };
    if (polar.error) return { text: polar.error, busy: false, warn: true };
    if (!polar.done) return { text: polar.detail ?? `Reading ${id}`, busy: true, warn: false };
    if (range?.verdict === 'partial') {
        return { text: `Part of the ${shape} is beyond ${id}'s ${Math.round(range.limitMi)} mi range`, busy: false, warn: true };
    }
    const count = polar.field.length;
    return { text: `${id} · ${count} elevation${count === 1 ? '' : 's'}`, busy: false, warn: count === 0 };
}
