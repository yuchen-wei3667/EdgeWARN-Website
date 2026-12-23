import type { Map as MapLibreMap } from 'maplibre-gl';

/** A press that moved further than this was a drag, not a click. */
const DRAG_TOLERANCE_PX = 5;

/**
 * Take a click on a marker before the map sees it (capture phase on its container), so no other layer, the alert
 * under it, the weather-point picker or an open popup's click-away reacts to it. `hit` finds the marker at a point
 * in canvas pixels; a click that finds none goes on to the map. Returns the way to stop.
 */
export function interceptMarkerClick<T>(map: MapLibreMap, hit: (point: { x: number; y: number }) => T | null, onHit: (marker: T) => void): () => void {
    const container = map.getCanvasContainer();
    let downAt: { x: number; y: number } | null = null;
    const onDown = (event: MouseEvent): void => { downAt = { x: event.clientX, y: event.clientY }; };
    const onClick = (event: MouseEvent): void => {
        if (event.button !== 0 || event.target !== map.getCanvas()) return;
        if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > DRAG_TOLERANCE_PX) return;
        const rect = container.getBoundingClientRect();
        const marker = hit({ x: event.clientX - rect.left, y: event.clientY - rect.top });
        if (marker === null) return;
        event.stopPropagation();
        onHit(marker);
    };
    container.addEventListener('mousedown', onDown, true);
    container.addEventListener('click', onClick, true);
    return () => {
        container.removeEventListener('mousedown', onDown, true);
        container.removeEventListener('click', onClick, true);
    };
}
