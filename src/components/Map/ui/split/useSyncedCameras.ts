'use client';

import { useEffect } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Keep two maps on one camera: moving either moves the other. The panes are the same size. */
export function useSyncedCameras(a: MapLibreMap | null, b: MapLibreMap | null): void {
    useEffect(() => {
        if (!a || !b) return;
        // The jump below fires `move` on the target; ignore it so the maps don't echo each other.
        let syncing = false;
        const follow = (source: MapLibreMap, target: MapLibreMap) => () => {
            if (syncing) return;
            syncing = true;
            try {
                target.jumpTo({ center: source.getCenter(), zoom: source.getZoom(), bearing: source.getBearing(), pitch: source.getPitch() });
            } catch {
                // A map may be mid-teardown.
            } finally {
                syncing = false;
            }
        };
        const aToB = follow(a, b);
        const bToA = follow(b, a);
        aToB();
        a.on('move', aToB);
        b.on('move', bToA);
        return () => {
            a.off('move', aToB);
            b.off('move', bToA);
        };
    }, [a, b]);
}
