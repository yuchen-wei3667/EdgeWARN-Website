import type { Map as MapLibreMap } from 'maplibre-gl';

/** Recover after initial/style loading, never after an ordinary paint update.
 * Source loading can outlast style.load, so wait until the style is usable.
 * There is no polling or recurring animation frame.
 *
 * `initial: true` also runs `recover` once for the current style, as soon as it is usable (at once when it
 * already is). Use it instead of adding sources synchronously, which throws "Style is not done loading"
 * when a layer is switched on (or opened from a link) while the style or its sources are still loading.
 */
export function subscribeStyleRecovery(map: MapLibreMap, recover: () => void, options: { initial?: boolean } = {}): () => void {
    let pending = Boolean(options.initial);
    let recovered = false;
    let queued = false;
    let disposed = false;
    const check = () => {
        if (!pending || queued || disposed) return;
        queued = true;
        queueMicrotask(() => {
            queued = false;
            if (disposed || !pending || !map.isStyleLoaded()) return;
            pending = false;
            recovered = true;
            recover();
        });
    };
    const handleLoad = () => {
        pending = true;
        check();
    };
    const handleInitialLoad = () => {
        if (!recovered) handleLoad();
    };
    map.on('style.load', handleLoad);
    map.on('load', handleInitialLoad);
    map.on('styledata', check);
    map.on('sourcedata', check);
    check();
    return () => {
        disposed = true;
        map.off('style.load', handleLoad);
        map.off('load', handleInitialLoad);
        map.off('styledata', check);
        map.off('sourcedata', check);
    };
}
