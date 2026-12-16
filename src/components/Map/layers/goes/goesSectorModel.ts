import { GOES_MESO_STALE_MS } from '../../../../config/goes.ts';
import { getGoesSector, GOES_SECTORS } from '@edgewarn/web-utils/goes';
import type { GoesSectorId, LonLat } from '@edgewarn/web-utils/goes';
import { timestampToDate } from '@edgewarn/web-utils/goes/feed';
import { footprintIntersectsView } from '@edgewarn/web-utils/goes/feed';
import type { LonLatBounds } from '@edgewarn/web-utils/goes/feed';
import type { GoesSectorStatus } from './goesSectorStore.ts';

/** Status of a mesoscale sector from its newest scan: paused once that scan is older than GOES_MESO_STALE_MS. */
export function sectorStatus(newest: string | null, now: number, region: string | null): GoesSectorStatus {
    const paused = newest !== null && now - timestampToDate(newest).getTime() > GOES_MESO_STALE_MS;
    return { newest, paused, region };
}

interface GoesSectorOption {
    id: GoesSectorId;
    label: string;
    disabled: boolean;
}

/**
 * The menu's options, in order: `<Name> · every <N> min[ · <where>]`. A paused mesoscale sector is
 * disabled and says why. Before the first listing there is no location, and none is shown when no
 * region fits the box.
 */
export function sectorOptions(status: Partial<Record<GoesSectorId, GoesSectorStatus>>): GoesSectorOption[] {
    return GOES_SECTORS.map((sector) => {
        const s = status[sector.id];
        if (sector.meso && s?.paused) {
            return { id: sector.id, label: `${sector.label} · paused, no scans in ${GOES_MESO_STALE_MS / 60_000} min`, disabled: true };
        }
        const where = sector.meso && s?.region ? ` · ${s.region}` : '';
        return { id: sector.id, label: `${sector.label} · every ${sector.cadenceMin} min${where}`, disabled: false };
    });
}

/** The sector to use: a paused mesoscale selection falls back to CONUS. */
export function effectiveSector(selected: GoesSectorId, status: Partial<Record<GoesSectorId, GoesSectorStatus>>): GoesSectorId {
    return getGoesSector(selected).meso && status[selected]?.paused ? 'C' : selected;
}

/** Text for the off-screen notice, or null when the selected sector's frame is in view (or not drawn yet). */
export function offscreenNotice(
    selected: GoesSectorId,
    footprint: { sector: GoesSectorId; ring: LonLat[] } | null,
    view: LonLatBounds | null,
): string | null {
    if (!footprint || !view || footprint.sector !== selected || footprint.ring.length < 3) return null;
    return footprintIntersectsView(footprint.ring, view) ? null : `${getGoesSector(selected).label} is outside this view`;
}
