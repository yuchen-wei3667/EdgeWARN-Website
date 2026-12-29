import { GOES_MESO_STALE_MS, type GoesSatellite } from '../../../../config/goes.ts';
import { getGoesSector, GOES_SECTORS } from '@edgewarn/web-utils/goes';
import type { GoesSectorId } from '@edgewarn/web-utils/goes';
import { timestampToDate } from '@edgewarn/web-utils/goes/feed';
import type { LonLatBounds } from '@edgewarn/web-utils/goes/feed';
import type { GoesFootprint, GoesSectorStatus, GoesSectorStatuses } from './goesSectorStore.ts';
import { footprintInView } from './goesWorldCopies.ts';

/** GOES-West's sector in the CONUS products is NOAA's PACUS: the same size, over the Pacific and the western U.S. */
const isPacus = (satellite: GoesSatellite, sector: GoesSectorId): boolean => satellite === 'west' && sector === 'C';

const sectorLabel = (satellite: GoesSatellite, sector: GoesSectorId): string =>
    (isPacus(satellite, sector) ? 'PACUS' : getGoesSector(sector).label);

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
export function sectorOptions(satellite: GoesSatellite, status: GoesSectorStatuses): GoesSectorOption[] {
    return GOES_SECTORS.map((sector) => {
        const s = status[sector.id];
        const label = sectorLabel(satellite, sector.id);
        if (sector.meso && s?.paused) {
            return { id: sector.id, label: `${label} · paused, no scans in ${GOES_MESO_STALE_MS / 60_000} min`, disabled: true };
        }
        const where = isPacus(satellite, sector.id) ? 'Pacific U.S.' : sector.meso ? s?.region : null;
        return { id: sector.id, label: `${label} · every ${sector.cadenceMin} min${where ? ` · ${where}` : ''}`, disabled: false };
    });
}

/** The sector to use: a paused mesoscale selection falls back to the satellite's CONUS or PACUS sector. */
export function effectiveSector(selected: GoesSectorId, status: GoesSectorStatuses): GoesSectorId {
    return getGoesSector(selected).meso && status[selected]?.paused ? 'C' : selected;
}

/** Text for the off-screen notice, or null when the selected sector's frame is in view (or not drawn yet). */
export function offscreenNotice(
    satellite: GoesSatellite,
    selected: GoesSectorId,
    footprint: GoesFootprint | null,
    view: LonLatBounds | null,
): string | null {
    if (!footprint || !view || footprint.satellite !== satellite || footprint.sector !== selected || footprint.ring.length < 3) return null;
    return footprintInView(footprint.ring, view) ? null : `${sectorLabel(satellite, selected)} is outside this view`;
}
