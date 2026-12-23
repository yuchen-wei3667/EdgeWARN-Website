import type { GoesSectorId } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '@/config/goes';
import { isMrmsProduct, listingDir } from './mrms/mrmsSource';
import { fetchMrmsLiveFrames, MRMS_LIVE_CLOCK_PRODUCT, refreshMrmsLiveFrames } from './mrms/mrmsLiveTimeline';
import { isGoesS3Product } from './goes/goesSource';
import { goesViewKey } from './goes/goesView';
import { fetchGoesLiveFrames, refreshGoesLiveFrames } from './goes/goesLiveTimeline';

/**
 * Whose scan times are the live timeline when the map runs without EdgeWARN Core: the product on the map. Each layer
 * then lists its own scans for those frames as it does for Core's, so the product drawn finds a scan of its own at
 * every frame, the newest included, whatever its cadence or delay.
 */
export type LiveClock =
    | { kind: 'mrms'; product: string }
    | { kind: 'goes'; product: string; satellite: GoesSatellite; sector: GoesSectorId };

/** With nothing from NOAA shown, the frames are the composite reflectivity Core itself runs on. */
export const DEFAULT_LIVE_CLOCK: LiveClock = { kind: 'mrms', product: MRMS_LIVE_CLOCK_PRODUCT };

/**
 * One string per set of scans, to tell when the clock changed. MRMS products that list the same directory (PTYPE
 * radar and the composite it is made from) share one, so switching between them lists nothing.
 */
export const liveClockKey = (clock: LiveClock): string => (clock.kind === 'goes' ? `goes:${goesViewKey(clock.product, clock.satellite, clock.sector)}` : `mrms:${listingDir(clock.product)}`);

/**
 * The clock for the layers shown: the MRMS product (radar leads when radar and satellite are both on), else the GOES
 * product from the chosen satellite and sector, else the default.
 */
export function liveClockFor(activeLayers: Readonly<Record<string, { visible: boolean }>>, goesSatellite: GoesSatellite, goesSector: GoesSectorId): LiveClock {
    const visible = Object.keys(activeLayers).filter((id) => activeLayers[id].visible);
    const mrms = visible.find((id) => isMrmsProduct(id));
    if (mrms) return { kind: 'mrms', product: mrms };
    const goes = visible.find((id) => isGoesS3Product(id));
    return goes ? { kind: 'goes', product: goes, satellite: goesSatellite, sector: goesSector } : DEFAULT_LIVE_CLOCK;
}

/** The last 6 hours of the clock product's scans. Throws when NOAA lists none. */
export function fetchLiveClockFrames(clock: LiveClock, now = new Date()): Promise<string[]> {
    return clock.kind === 'goes' ? fetchGoesLiveFrames(clock.product, clock.satellite, clock.sector, now) : fetchMrmsLiveFrames(clock.product, now);
}

/**
 * List the clock product's hours ahead of need. The answers are shared (`utils/helpers/listingFetch.ts`), so whichever
 * of the frame list and the layer asks for them next finds them there. A failure is left to that caller to report.
 */
export function warmLiveClock(clock: LiveClock): void {
    void fetchLiveClockFrames(clock).catch(() => {});
}

/** The 30 s refresh: newer scans added, frames older than 6 hours dropped. */
export function refreshLiveClockFrames(clock: LiveClock, existing: readonly string[], now = new Date()): Promise<string[]> {
    return clock.kind === 'goes'
        ? refreshGoesLiveFrames(clock.product, clock.satellite, clock.sector, existing, now)
        : refreshMrmsLiveFrames(clock.product, existing, now);
}
