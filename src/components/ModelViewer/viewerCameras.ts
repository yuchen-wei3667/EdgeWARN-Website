import type { Map as MapLibreMap } from 'maplibre-gl';

export type ViewerCamera = { center: [number, number]; zoom: number; bearing: number; pitch: number };
export function readCamera(map: MapLibreMap): ViewerCamera {
    const center = map.getCenter();
    return { center: [center.lng, center.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

/** One guard covers the entire group, including synchronous move events from jumpTo. */
export function syncViewerCameras(maps: readonly MapLibreMap[], initial: ViewerCamera | null, onCamera: (camera: ViewerCamera) => void) {
    let syncing = false;
    let camera = initial ?? (maps[0] ? readCamera(maps[0]) : null);
    const follow = (source: MapLibreMap) => {
        if (syncing) return;
        syncing = true;
        try {
            camera = readCamera(source);
            for (const target of maps) if (target !== source) target.jumpTo(camera);
            onCamera(camera);
        } finally { syncing = false; }
    };
    if (camera) for (const map of maps) map.jumpTo(camera);
    const listeners = maps.map(map => {
        const move = () => follow(map);
        map.on('move', move);
        return () => map.off('move', move);
    });
    return () => listeners.forEach(stop => stop());
}
