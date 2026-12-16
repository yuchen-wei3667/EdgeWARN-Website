import { GOES_SCAN_MODE } from '../../config/goes.ts';
import type { GoesListingOptions } from '@edgewarn/web-utils/goes/feed';

/** The scan mode last read from the bucket, so a later listing asks for it straight away instead of finding it again. */
let scanMode = GOES_SCAN_MODE;
export const currentScanMode = (): string => scanMode;
export const setScanModeForTests = (mode: string): void => { scanMode = mode; };

/** Listing options that start from the remembered scan mode and remember a change the listing reads from the bucket. */
export function withScanMode(opts: GoesListingOptions = {}): GoesListingOptions {
    return {
        ...opts,
        scanMode: opts.scanMode ?? scanMode,
        onScanModeChange: (mode) => { scanMode = mode; opts.onScanModeChange?.(mode); },
    };
}
