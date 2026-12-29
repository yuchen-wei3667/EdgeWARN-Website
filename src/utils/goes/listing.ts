import { GOES_SATELLITE_NAMES, GOES_SCAN_MODE, type GoesSatellite } from '../../config/goes.ts';
import { goesSatelliteFor } from '@edgewarn/web-utils/goes/feed';
import type { GoesArchiveFrame, GoesFrame, GoesListingOptions } from '@edgewarn/web-utils/goes/feed';
import { listingFetch } from '../helpers/listingFetch.ts';

/** The scan mode last read from each satellite's bucket, so a later listing asks for it straight away instead of finding it again. */
const scanModes: Record<GoesSatellite, string> = { east: GOES_SCAN_MODE, west: GOES_SCAN_MODE };
export const currentScanMode = (satellite: GoesSatellite): string => scanModes[satellite];
export const setScanModeForTests = (satellite: GoesSatellite, mode: string): void => { scanModes[satellite] = mode; };

/** The satellite now flying as GOES-East or GOES-West. */
export function liveSatellite(satellite: GoesSatellite, nowMs = Date.now()) {
    const live = goesSatelliteFor(satellite, nowMs);
    if (!live) throw new Error(`No satellite is operating as ${GOES_SATELLITE_NAMES[satellite]}`);
    return live;
}

/**
 * Options that list the bucket of the satellite now in that position, starting from the scan mode remembered for it and
 * remembering a change the listing reads from the bucket. Listings are shared: the bands of a composite all list the
 * same MCMIP hours.
 */
export function liveListing(satellite: GoesSatellite, opts: GoesListingOptions = {}): GoesListingOptions {
    const { origin, tag } = liveSatellite(satellite);
    return {
        ...opts,
        baseUrl: origin,
        satellite: tag,
        fetcher: opts.fetcher ?? listingFetch,
        scanMode: opts.scanMode ?? scanModes[satellite],
        onScanModeChange: (mode) => { scanModes[satellite] = mode; opts.onScanModeChange?.(mode); },
    };
}

/** Frames listed with `liveListing(satellite)`, with the bucket their keys belong to. */
export function inLiveBucket(satellite: GoesSatellite, frames: readonly GoesFrame[]): GoesArchiveFrame[] {
    const { origin, tag } = liveSatellite(satellite);
    return frames.map((frame) => ({ ...frame, satellite: tag, baseUrl: origin }));
}
