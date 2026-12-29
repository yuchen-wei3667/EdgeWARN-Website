import { getGoesBand, getGoesComposite, getGoesSector, type GoesSectorId } from '@edgewarn/web-utils/goes';
import { listScans, type GoesListingOptions } from '@edgewarn/web-utils/goes/feed';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { liveListing } from '../../../../utils/goes/listing.ts';
import { LIVE_LISTED_HOURS_AFTER, LIVE_LISTED_HOURS_BEFORE, liveListedHours, trimToLiveWindow } from '../liveWindow.ts';
import { joinCompositeFrames } from './goesSource.ts';
import { GOES_SATELLITE_NAMES, type GoesSatellite } from '../../../../config/goes.ts';

/**
 * The map's live timeline from a GOES product's own scans in one sector, for when EdgeWARN Core is not there and
 * satellite is the product on the map (`liveClock.ts`). A composite's frames are the scans every one of its bands has.
 */

/** Scan start times of the product in [from, to], oldest first. */
async function listProductScans(productId: string, satellite: GoesSatellite, sectorId: GoesSectorId, from: Date, to: Date, opts: GoesListingOptions): Promise<string[]> {
    const sector = getGoesSector(sectorId);
    const composite = getGoesComposite(productId);
    const perBand = await Promise.all((composite?.bands ?? [productId]).map(async (id) => {
        const band = getGoesBand(id);
        return band ? listScans(sector, band, from, to, liveListing(satellite, opts)) : [];
    }));
    opts.signal?.throwIfAborted();
    const frames = composite ? joinCompositeFrames(perBand, sector.cadenceMin) : perBand[0] ?? [];
    return frames.map((frame) => frame.timestamp);
}

/** The end of the last UTC hour listed around `now`. */
const listedUntil = (now: Date): Date => new Date((Math.floor(now.getTime() / 3_600_000) + LIVE_LISTED_HOURS_AFTER + 1) * 3_600_000 - 1);

/** The last 6 hours of the product's scans in the sector. Throws when NOAA lists none, so the map can say so. */
export async function fetchGoesLiveFrames(productId: string, satellite: GoesSatellite, sectorId: GoesSectorId, now = new Date(), opts: GoesListingOptions = {}): Promise<string[]> {
    const frames = trimToLiveWindow(await listProductScans(productId, satellite, sectorId, liveListedHours(now)[0], listedUntil(now), opts));
    if (frames.length === 0) throw new Error(`No ${productId} scans from ${GOES_SATELLITE_NAMES[satellite]} for sector ${sectorId} in the last ${LIVE_LISTED_HOURS_BEFORE} hours`);
    return frames;
}

/**
 * The frames with any newer scans added and the ones older than 6 hours dropped: the 30 s refresh. Only the hours
 * from the newest frame on are listed; an empty list lists the whole window again.
 */
export async function refreshGoesLiveFrames(productId: string, satellite: GoesSatellite, sectorId: GoesSectorId, existing: readonly string[], now = new Date(), opts: GoesListingOptions = {}): Promise<string[]> {
    const lastMs = existing.length > 0 ? timestampToMs(existing[existing.length - 1]) : null;
    if (lastMs === null) return fetchGoesLiveFrames(productId, satellite, sectorId, now, opts);
    const fresh = await listProductScans(productId, satellite, sectorId, new Date(lastMs), listedUntil(now), opts);
    return trimToLiveWindow([...existing, ...fresh]);
}
