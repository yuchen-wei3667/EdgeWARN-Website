import type { Colormap } from '@/types';

/**
 * StormProb swept probability field: the share of the 20 ensemble members whose footprint covers a
 * point at any time from T+15 to T+60 minutes. Served by EdgeWARN Core at `/api/v3/stormprob-fields`.
 */
export const STORMPROB_COLORMAP: Colormap = {
    name: 'StormProb 15-60 min',
    description: 'Chance a storm passes over the point between 15 and 60 minutes from the scan (EdgeWARN StormProb)',
    type: 'stormprob_field',
    units: '%',
    // The map draws the field smoothed, so it is coloured along a ramp rather than in bands. A warm
    // ramp reads as risk; the low end is see-through so radar under a faint swath stays readable.
    interpolate: true,
    interpolateAlpha: true,
    range: [0, 100],
    // Twenty members, so the raw field moves in 5% steps; below 5% the map fades to clear.
    thresholds: [
        { value: 5, rgb: [255, 240, 150], alpha: 90 },
        { value: 20, rgb: [255, 205, 70], alpha: 170 },
        { value: 40, rgb: [255, 140, 30], alpha: 225 },
        { value: 60, rgb: [235, 60, 30], alpha: 255 },
        { value: 80, rgb: [190, 20, 60], alpha: 255 },
        { value: 100, rgb: [130, 0, 90], alpha: 255 },
    ],
};

/** The id the legend and the cursor readout know the layer by. */
export const STORMPROB_PRODUCT_ID = 'stormprob';

/** A field is shown for a frame only when it was published within this long of that frame. */
export const STORMPROB_MATCH_TOLERANCE_MS = 10 * 60 * 1000;

/** Shown in the layer picker while the connected EdgeWARN Core publishes no StormProb fields. */
export const STORMPROB_COMING_SOON = 'Coming soon. This EdgeWARN server does not publish StormProb fields yet.';
