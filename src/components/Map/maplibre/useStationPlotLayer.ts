'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchMetar, listMetarTimestamps } from '@/utils/api/metar-client';
import { closeOpenPopups, type MapPopupHandle } from '../popups/mapPopup';
import { openOverlayPopup } from './geojsonOverlay';
import { interceptMarkerClick } from './markerClick';
import { metarPopupHtml } from './metarPopup';
import { StationPlotCanvasOverlay } from './StationPlotCanvasOverlay';
import { buildStationPlots, metarHourFor, type StationPlotLabel } from './stationPlotMaplibre';

/** A click this close to a plot's centre (CSS px) opens its popup. */
const CLICK_RADIUS_PX = 18;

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
        const stopClicks = interceptMarkerClick(map, (point) => overlay.plotAt(point, CLICK_RADIUS_PX), (plot) => {
            closeOpenPopups();
            const { lat, lon } = plot;
            void openOverlayPopup(map, popupRef, { lng: lon, lat }, () => metarPopupHtml(plot.entry));
        });
        return () => {
            stopClicks();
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
