'use client';

import { useEffect } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { pointHold } from './pointHold';
import type { AnalysisPoint } from './pointAnalysis';
import { mapToolActive } from '../UI/MapControls/activeMapTool';

export function usePointHold(map: MapLibreMap | null, onSelect: (point: AnalysisPoint) => void) {
    useEffect(() => {
        if (!map) return;
        const canvas = map.getCanvas();
        let touchPress = false;
        const gesture = pointHold((x, y) => {
            // A drawing tool (distance, range ring, storm path) owns presses on the map while it is on.
            if (mapToolActive()) return;
            const bounds = canvas.getBoundingClientRect();
            const location = map.unproject([x - bounds.left, y - bounds.top]);
            onSelect({ lat: location.lat, lng: ((location.lng + 180) % 360 + 360) % 360 - 180 });
        }, { schedule: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) });
        // PointerEvent properties live on the prototype: copy explicitly for the recognizer.
        const eventData = (e: PointerEvent) => ({ pointerId: e.pointerId, button: e.button, clientX: e.clientX, clientY: e.clientY });
        const down = (e: PointerEvent) => { touchPress = e.pointerType === 'touch'; gesture.down(eventData(e)); };
        const move = (e: PointerEvent) => gesture.move(eventData(e));
        const up = (e: PointerEvent) => gesture.up(e);
        const cancel = () => gesture.cancel();
        const click = (e: MouseEvent) => { if (gesture.consumeClick()) { e.preventDefault(); e.stopImmediatePropagation(); } };
        const context = (e: MouseEvent) => { if (touchPress) e.preventDefault(); };
        const blur = () => gesture.dispose();
        canvas.addEventListener('pointerdown', down, true);
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        canvas.addEventListener('pointerleave', cancel);
        canvas.addEventListener('click', click, true);
        canvas.addEventListener('contextmenu', context);
        window.addEventListener('blur', blur);
        map.on('dragstart', cancel);
        map.on('zoomstart', cancel);
        return () => {
            gesture.dispose();
            canvas.removeEventListener('pointerdown', down, true);
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
            canvas.removeEventListener('pointerleave', cancel);
            canvas.removeEventListener('click', click, true);
            canvas.removeEventListener('contextmenu', context);
            window.removeEventListener('blur', blur);
            map.off('dragstart', cancel);
            map.off('zoomstart', cancel);
        };
    }, [map, onSelect]);
}
