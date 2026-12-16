export type MapRenderQuality = 'performance' | 'native';

/**
 * Performance mode caps MapLibre's drawing buffer at one physical pixel per
 * CSS pixel. Native mode preserves the display's full device pixel ratio.
 */
const PERFORMANCE_PIXEL_RATIO_CAP = 1;

export function resolveMapPixelRatio(
    quality: MapRenderQuality,
    devicePixelRatio: number,
): number {
    const nativeRatio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
        ? devicePixelRatio
        : 1;

    return quality === 'native'
        ? nativeRatio
        : Math.min(nativeRatio, PERFORMANCE_PIXEL_RATIO_CAP);
}
