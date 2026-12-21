'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { prefersReducedMotion } from '@/utils/helpers/dom';
import { RELIEF_CAMERA, RELIEF_CAMERA_MS } from '../layers/models/modelRelief';

/** Ease-out with no overshoot: the camera settles into the tilt rather than bouncing past it. */
const settle = (t: number) => 1 - (1 - t) ** 3;

/** Rotation and tilt by drag, touch and keys: on in the 3D view, so its relief can be looked at from any side; off on the flat map. */
function setRotation(map: MapLibreMap, on: boolean) {
    try {
        if (on) {
            map.dragRotate.enable();
            map.touchPitch.enable();
            map.touchZoomRotate.enableRotation();
            map.keyboard.enableRotation();
        } else {
            map.dragRotate.disable();
            map.touchPitch.disable();
            map.touchZoomRotate.disableRotation();
            map.keyboard.disableRotation();
        }
    } catch {
        // A map mid-teardown has no handlers left.
    }
}

/**
 * The camera of the 3D height view. Turning it on tilts the map from straight down to a low oblique view, keeping a
 * bearing the person already chose; turning it off settles back to north-up and straight down. The move starts from
 * wherever the camera is, and a drag during it takes over (MapLibre stops its own ease on input). Maps in `maps` share
 * one camera, so only the first is moved and the others follow it. Reduced motion jumps instead of easing.
 */
export function useReliefCamera(maps: readonly MapLibreMap[], on: boolean): void {
    const shownFor = useRef(new WeakMap<MapLibreMap, boolean>());
    useEffect(() => {
        for (const map of maps) setRotation(map, on);
        const lead = maps[0];
        if (!lead) return;
        // A map that already shows this view (another panel joining, a re-render) is left where the person put it.
        if (shownFor.current.get(lead) === on) return;
        const first = !shownFor.current.has(lead);
        shownFor.current.set(lead, on);
        if (first && !on) return;
        const bearing = lead.getBearing();
        const target = on
            ? { pitch: RELIEF_CAMERA.pitch, bearing: Math.abs(bearing) > 0.5 ? bearing : RELIEF_CAMERA.bearing }
            : { pitch: 0, bearing: 0 };
        if (Math.abs(lead.getPitch() - target.pitch) < 0.5 && Math.abs(bearing - target.bearing) < 0.5) return;
        const duration = prefersReducedMotion() || first ? 0 : RELIEF_CAMERA_MS;
        try {
            lead.easeTo({ ...target, duration, easing: settle, essential: false });
        } catch {
            // The map is being torn down.
        }
    }, [maps, on]);
}
