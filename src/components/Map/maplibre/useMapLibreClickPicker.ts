'use client';

import { useCallback, useEffect, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Map as MapLibreMap, MapLayerMouseEvent } from 'maplibre-gl';
import { computeClickPopupAnchorFromPoint, type ClickPopupAnchor } from '../utils/alertPopup';
import { normalizeLongitude } from '@edgewarn/web-utils/geo';
import { queryMapClickItems, type MapClickItem } from '../utils/mapClickContent';
import { STORM_CELLS_FILL_LAYER_ID } from './cellsMaplibreGeo';

export interface MapClickPickerState { lat: number; lon: number; items: MapClickItem[]; }

/**
 * Map click picker.
 *
 * Keeps the geometry-based `MapClickItem` registry (no coupling to
 * style-layer ids), anchors React popups through `map.project()`, and
 * re-anchors on `move`, `zoom`, and `resize`.
 */
export function useMapLibreClickPicker({ mapInstance, mapInstanceRef, mapContainerRef, getItems, setFocusedCellId, setHighlightedAlertId }: {
    mapInstance: MapLibreMap | null;
    mapInstanceRef: MutableRefObject<MapLibreMap | null>;
    mapContainerRef: MutableRefObject<HTMLDivElement | null>;
    getItems: () => MapClickItem[];
    setFocusedCellId: Dispatch<SetStateAction<string | number | null>>;
    setHighlightedAlertId: Dispatch<SetStateAction<string | null>>;
}) {
    const [picker, setPicker] = useState<MapClickPickerState | null>(null);
    const [anchor, setAnchor] = useState<ClickPopupAnchor | null>(null);
    const close = useCallback(() => { setPicker(null); setAnchor(null); setHighlightedAlertId(null); }, [setHighlightedAlertId]);

    const updateAnchor = useCallback((lat: number, lon: number) => {
        const map = mapInstanceRef.current;
        const container = mapContainerRef.current;
        if (!map || !container) {
            setAnchor(null);
            return;
        }
        try {
            const point = map.project([lon, lat]);
            setAnchor(computeClickPopupAnchorFromPoint({ x: point.x, y: point.y }, container.clientWidth, container.clientHeight));
        } catch {
            setAnchor(null);
        }
    }, [mapContainerRef, mapInstanceRef]);

    const onMapClick = useCallback((event: MapLayerMouseEvent) => {
        // Toolbar / panel clicks bubble to the map container; ignore them.
        if (event.originalEvent.target instanceof HTMLElement && event.originalEvent.target.closest('.ew-map-toolbar')) return;
        const registeredItems = getItems();

        // A click on the rendered cell polygon is unambiguous and should open
        // its operational detail popup immediately. Geometry-only selection
        // otherwise routes the click through the category picker, which made a
        // visible cell appear unresponsive (especially beneath broad outlooks).
        if (mapInstance?.getLayer(STORM_CELLS_FILL_LAYER_ID)) {
            try {
                const renderedCell = mapInstance.queryRenderedFeatures(
                    [event.point.x, event.point.y],
                    { layers: [STORM_CELLS_FILL_LAYER_ID] },
                )[0];
                const renderedId = renderedCell?.id === undefined ? null : String(renderedCell.id);
                const cellItem = renderedId === null
                    ? undefined
                    : registeredItems.find((item) => item.category === 'cell' && item.id === renderedId && item.cell);
                if (cellItem?.cell) {
                    const cellId = cellItem.cell.id;
                    close();
                    setFocusedCellId((previous) => previous === cellId ? null : cellId);
                    return;
                }
            } catch {
                // The style may be changing; fall back to geometry selection.
            }
        }

        const lat = event.lngLat.lat;
        const lon = normalizeLongitude(event.lngLat.lng);
        const items = queryMapClickItems(registeredItems, lat, lon);
        if (!items.length) {
            close();
            return;
        }
        setFocusedCellId(null);
        setPicker({ lat, lon, items });
        updateAnchor(lat, lon);
    }, [close, getItems, mapInstance, setFocusedCellId, updateAnchor]);

    useEffect(() => {
        if (!mapInstance) return;
        mapInstance.on('click', onMapClick);
        return () => {
            mapInstance.off('click', onMapClick);
        };
    }, [mapInstance, onMapClick]);

    useEffect(() => {
        if (!mapInstance || !picker) return;
        const sync = () => updateAnchor(picker.lat, picker.lon);
        sync();
        mapInstance.on('move', sync);
        mapInstance.on('zoom', sync);
        mapInstance.on('resize', sync);
        return () => {
            mapInstance.off('move', sync);
            mapInstance.off('zoom', sync);
            mapInstance.off('resize', sync);
        };
    }, [mapInstance, picker, updateAnchor]);

    /** Open the popup for `items` at a point, as a tap there would (a phone alert opened from the list). */
    const show = useCallback((lat: number, lon: number, items: MapClickItem[]) => {
        if (!items.length) return;
        setPicker({ lat, lon, items });
        updateAnchor(lat, lon);
    }, [updateAnchor]);

    return { picker, anchor, close, show };
}
