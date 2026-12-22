'use client';

import { useEffect, useRef } from 'react';
import type { MapMouseEvent } from 'maplibre-gl';
import { getModelField } from '@edgewarn/web-utils/models';
import { openMapPopup, type MapPopupHandle } from '@/components/Map/popups/mapPopup';
import { popActionButton, popActionLink, popCard, popFoot, popHeader, popReadings, type PopupReading } from '@/components/Map/popups/popupHtml';
import { escapeHtml } from '@/utils/helpers/html';
import { rootFontSizePx } from '@/utils/helpers/dom';
import type { ModelSample } from '../Map/maplibre/useModelFieldLayer';
import { mapToolActive } from '../UI/MapControls/activeMapTool';
import { clockText, localTimeText } from './forecastStepBar';
import { coordinateText } from './locations/viewerLocations';
import type { AnalysisPoint } from './pointAnalysis';
import { viewerSounding } from './viewerSounding';
import { RAOB_HIT_LAYER } from './raob/useRaobMapLayer';
import { STORM_DOTS_LAYER } from './tracks/useStormTrackLayer';
import type { useModelViewer } from './useModelViewer';
import styles from './ModelViewer.module.css';

type Viewer = ReturnType<typeof useModelViewer>;

/** Layers whose own click opens something, so a click on them is not a point readout. */
const CLICKABLE_LAYERS = [STORM_DOTS_LAYER, RAOB_HIT_LAYER];
/** Decimals kept when a clicked point is saved as a location. */
const SAVED_DECIMALS = 4;

function sampleReading(label: string, sample: ModelSample | null): PopupReading {
    if (!sample || !Number.isFinite(sample.value)) return { label, value: 'No data', small: true };
    const note = sample.directionDegrees !== undefined ? `From ${Math.round(sample.directionDegrees)}°` : null;
    if (sample.text) return { label, value: sample.text, small: true, dot: sample.color ?? undefined, note };
    return { label, value: String(Number(sample.value.toFixed(1))), unit: sample.units, dot: sample.color ?? undefined, note };
}

/** The values under a point: the panel's field, then each filled layer over it, top first. Contour lines carry no value of their own. */
function readings(viewer: Viewer, point: AnalysisPoint): PopupReading[] {
    const out: PopupReading[] = [sampleReading(getModelField(viewer.field)?.label ?? viewer.field, viewer.layer.getValueAt(point))];
    for (const slot of [...viewer.layerStack.overlays].reverse()) {
        if (!slot.layer || slot.layer.hidden || slot.draw === 'lines') continue;
        out.push(sampleReading(slot.def?.label ?? slot.layer.field, slot.fill.getValueAt(point)));
    }
    return out;
}

function popupHtml(viewer: Viewer, point: AnalysisPoint, saved: string | null): string {
    const { time } = clockText(viewer.validMs);
    const day = viewer.validMs === null ? null : new Date(viewer.validMs).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const sounding = viewer.activeCompare ? null : viewerSounding({ model: viewer.model, run: viewer.runPin, field: viewer.field, initMs: viewer.selected?.initMs ?? null }, point, viewer.validMs);
    // The model, run and forecast hour stay off the card: the viewer's own chrome already shows them.
    return popCard(
        popHeader({
            title: coordinateText(point),
            subtitle: day ? [day, time, localTimeText(viewer.validMs, viewer.localClock)].filter(Boolean).join(' · ') : null,
        })
        + popReadings(readings(viewer, point), { ruled: true })
        + popFoot(
            popActionButton('Meteogram', 'meteogram', { primary: true })
            + (sounding?.ok ? popActionLink('Sounding', 'sounding') : '')
            + (saved ? `<span class="ew-pop__link" aria-live="polite">${escapeHtml(saved === 'saved' ? 'Saved' : saved)}</span>` : popActionLink('Save', 'save')),
        ),
    );
}

/**
 * A click on the active panel's map opens the values under it, the same card the main map uses: the field and each filled layer,
 * with the meteogram, the sounding and saving the point one press away. Drawing tools and clickable dots keep their clicks.
 */
export function usePointPopup(viewer: Viewer, enabled: boolean) {
    const viewerRef = useRef(viewer);
    const openRef = useRef<{ handle: MapPopupHandle; point: AnalysisPoint; saved: string | null; html: string } | null>(null);
    useEffect(() => {
        viewerRef.current = viewer;
        const open = openRef.current;
        // The step or a layer changed under an open card: its values follow.
        if (!open?.handle.isOpen()) return;
        const html = popupHtml(viewer, open.point, open.saved);
        if (html !== open.html) { open.html = html; open.handle.setHtml(html); }
    });

    const map = enabled ? viewer.map : null;
    useEffect(() => {
        if (!map) return;
        let closed = false;
        const click = (event: MapMouseEvent) => {
            const current = viewerRef.current;
            if (mapToolActive() || current.areaStats.drawing || event.defaultPrevented) return;
            const root = map.getContainer().closest(`.${styles.root}`);
            const hit = root ? parseFloat(getComputedStyle(root).getPropertyValue('--mv-dot-hit')) * rootFontSizePx() / 2 : 0;
            const layers = CLICKABLE_LAYERS.filter(id => map.getLayer(id));
            const { x, y } = event.point;
            if (layers.length && map.queryRenderedFeatures([[x - hit, y - hit], [x + hit, y + hit]], { layers }).length) return;
            const { lng, lat } = event.lngLat.wrap();
            const point = { lat, lng };
            void import('maplibre-gl').then(({ Popup }) => {
                if (closed) return;
                openRef.current?.handle.remove();
                const html = popupHtml(viewerRef.current, point, null);
                const handle = openMapPopup(map, Popup, [lng, lat], {
                    html,
                    onClose: () => { if (openRef.current?.handle === handle) openRef.current = null; },
                    onAction: (action, popup) => {
                        const live = viewerRef.current;
                        if (action === 'meteogram') { popup.remove(); live.openPoint(point); return; }
                        if (action === 'sounding') {
                            const sounding = viewerSounding({ model: live.model, run: live.runPin, field: live.field, initMs: live.selected?.initMs ?? null }, point, live.validMs);
                            if (sounding?.ok) window.location.assign(sounding.href);
                            return;
                        }
                        if (action === 'save' && openRef.current) {
                            const problem = live.locations.add({ name: coordinateText(point), lat: lat.toFixed(SAVED_DECIMALS), lng: lng.toFixed(SAVED_DECIMALS) });
                            openRef.current.saved = problem ?? 'saved';
                            openRef.current.html = popupHtml(live, point, openRef.current.saved);
                            popup.setHtml(openRef.current.html);
                        }
                    },
                });
                openRef.current = { handle, point, saved: null, html };
            });
        };
        map.on('click', click);
        return () => {
            closed = true;
            map.off('click', click);
            openRef.current?.handle.remove();
            openRef.current = null;
        };
    }, [map]);
}
