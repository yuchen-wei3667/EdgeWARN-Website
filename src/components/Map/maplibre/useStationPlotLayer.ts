'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchMetar, listMetarTimestamps } from '@/utils/api/metar-client';
import { closeOpenPopups, type MapPopupHandle } from '../popups/mapPopup';
import { openOverlayPopup } from './geojsonOverlay';
import { metarPopupHtml } from './metarPopup';
import { StationPlotCanvasOverlay } from './StationPlotCanvasOverlay';
import { buildStationPlots, metarHourFor, type StationPlotLabel } from './stationPlotMaplibre';

/** A click this close to a plot's centre (CSS px) opens its popup. */
const CLICK_RADIUS_PX = 18;
/** A press that moved further than this was a drag, not a click. */
const DRAG_TOLERANCE_PX = 5;

interface UseStationPlotLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    /** The map's time; plots show the newest METAR hour at or before it. */
    timestamp: string | null;
    tempUnit: 'F' | 'C';
    /** Settings › Map › METAR labels: what each plot shows. */
    label: StationPlotLabel;
}

/** Surface METAR station plots for the map's time, from the site's METAR route, thinned to fit the zoom. Clicking a plot opens its report. */
export function useStationPlotLayer({ map, show, timestamp, tempUnit, label }: UseStationPlotLayerProps) {
    const overlayRef = useRef<StationPlotCanvasOverlay | null>(null);
    const popupRef = useRef<MapPopupHandle | null>(null);

    useEffect(() => {
        if (!map || !show) return;
        const overlay = new StationPlotCanvasOverlay(map);
        overlayRef.current = overlay;
        /*
         * A click on a plot is taken before the map sees it (capture phase on its container), so no
         * other layer, the weather-point picker or an open popup's click-away reacts to it.
         */
        const container = map.getCanvasContainer();
        let downAt: { x: number; y: number } | null = null;
        const onDown = (event: MouseEvent): void => { downAt = { x: event.clientX, y: event.clientY }; };
        const onClick = (event: MouseEvent): void => {
            if (event.button !== 0 || event.target !== map.getCanvas()) return;
            if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > DRAG_TOLERANCE_PX) return;
            const rect = container.getBoundingClientRect();
            const plot = overlay.plotAt({ x: event.clientX - rect.left, y: event.clientY - rect.top }, CLICK_RADIUS_PX);
            if (!plot) return;
            event.stopPropagation();
            closeOpenPopups();
            const { lat, lon } = plot;
            void openOverlayPopup(map, popupRef, { lng: lon, lat }, () => metarPopupHtml(plot.entry));
        };
        container.addEventListener('mousedown', onDown, true);
        container.addEventListener('click', onClick, true);
        return () => {
            container.removeEventListener('mousedown', onDown, true);
            container.removeEventListener('click', onClick, true);
            popupRef.current?.remove();
            popupRef.current = null;
            overlay.dispose();
            if (overlayRef.current === overlay) overlayRef.current = null;
        };
    }, [map, show]);

    const hour = metarHourFor(timestamp, listMetarTimestamps());

    useEffect(() => {
        const overlay = overlayRef.current;
        if (!map || !show || !overlay) return;
        if (!hour) {
            overlay.setStatus(null);
            overlay.clear();
            return;
        }
        let cancelled = false;
        overlay.setStatus('loading');
        fetchMetar(hour).then(
            (data) => {
                if (cancelled) return;
                overlay.setStatus(null);
                overlay.setPlots(buildStationPlots(data.data ?? [], tempUnit, label));
            },
            (error) => {
                console.warn('[METAR] Failed to load METARs:', error);
                if (cancelled) return;
                overlay.setStatus('error');
                overlay.clear();
            },
        );
        return () => { cancelled = true; };
    }, [map, show, hour, tempUnit, label]);
}
