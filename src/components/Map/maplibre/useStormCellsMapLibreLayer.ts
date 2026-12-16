'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Cell } from '@/types';
import { getSettings, type AppSettings } from '@/hooks/useSettings';
import { formatClock } from '@/utils/units/displayUnits';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { useStormCellHistory } from '../hooks/useStormCellHistory';
import { getCellSeverityStyle } from '@/utils/helpers/styling';
import { LAYER_SLOT } from './layerOrder';
import {
    ensureFillLayer,
    ensureGeoJSONSource,
    ensureLineLayer,
    isStyleReady,
    setGeoJSONData,
} from './geojsonUtils';
import {
    STORM_CELLS_FILL_LAYER_ID,
    STORM_CELLS_OUTLINE_LAYER_ID,
    STORM_CELLS_SOURCE_ID,
    STORM_HISTORY_SOURCE_ID,
    STORM_HISTORY_CASING_LAYER_ID,
    STORM_HISTORY_LAYER_ID,
STORM_FORECAST_FILL_LAYER_ID,
    STORM_FORECAST_SOURCE_ID,
    STORM_FORECAST_TRACK_LAYER_ID,
    buildSelectedCellForecast,
    buildSelectedCellHistory,
    buildCellsFeatureCollection,
    cellFeatureId,
    cellOutlineColorExpression,
} from './cellsMaplibreGeo';
import { buildCellPopupHtml, getNumberProperty, getStormMotionMps } from '../utils/stormCells';

import { openDockedPopup, type MapPopupHandle } from '../popups/mapPopup';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { wrap360 } from '@/utils/helpers/geo';

const MS_PER_KNOT = 0.514444;

const STORM_FORECAST_OUTLINE_LAYER_ID = 'storm-forecast-outline';

function publishHistory(map: MapLibreMap, cell: Cell | undefined, history: Cell[], timestamp: string | null): void {
    if (!isStyleReady(map)) return;
    ensureGeoJSONSource(map, STORM_HISTORY_SOURCE_ID);
    ensureLineLayer(map,
        { id: STORM_HISTORY_CASING_LAYER_ID, source: STORM_HISTORY_SOURCE_ID, slot: LAYER_SLOT.cells },
        { 'line-color': '#0b1220', 'line-width': 5, 'line-opacity': 0.75 },
        { 'line-cap': 'round', 'line-join': 'round' },
    );
    ensureLineLayer(map,
        { id: STORM_HISTORY_LAYER_ID, source: STORM_HISTORY_SOURCE_ID, slot: LAYER_SLOT.cells },
        { 'line-color': ['get', '_color'] as never, 'line-width': 2.5, 'line-opacity': 0.95, 'line-dasharray': [2, 2] },
        { 'line-cap': 'round', 'line-join': 'round' },
    );
    setGeoJSONData(map, STORM_HISTORY_SOURCE_ID, cell
        ? buildSelectedCellHistory(cell, history, timestamp)
        : { type: 'FeatureCollection', features: [] });
}

function ensureCellsLayers(map: MapLibreMap): boolean {
    if (!isStyleReady(map)) return false;
    try {
        ensureGeoJSONSource(map, STORM_CELLS_SOURCE_ID, { type: 'FeatureCollection', features: [] });
        ensureFillLayer(
            map,
            { id: STORM_CELLS_FILL_LAYER_ID, source: STORM_CELLS_SOURCE_ID, slot: LAYER_SLOT.cells },
            { 'fill-color': ['get', '_color'] as never, 'fill-opacity': 0.3 },
        );
        ensureLineLayer(
            map,
            { id: STORM_CELLS_OUTLINE_LAYER_ID, source: STORM_CELLS_SOURCE_ID, slot: LAYER_SLOT.cells },
            {
                'line-color': cellOutlineColorExpression() as never,
                'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 2] as never,
                'line-opacity': 1,
            },
        );
        return true;
    } catch {
        return false;
    }
}

function ensureForecastLayers(map: MapLibreMap): boolean {
    if (!isStyleReady(map)) return false;
    try {
        ensureGeoJSONSource(map, STORM_FORECAST_SOURCE_ID, { type: 'FeatureCollection', features: [] });
        ensureFillLayer(
            map,
            { id: STORM_FORECAST_FILL_LAYER_ID, source: STORM_FORECAST_SOURCE_ID, slot: LAYER_SLOT.cells, filter: ['==', ['get', '_kind'], 'forecast'] },
            { 'fill-color': ['get', '_color'] as never, 'fill-opacity': 0.08 },
        );
        ensureLineLayer(
            map,
            { id: STORM_FORECAST_OUTLINE_LAYER_ID, source: STORM_FORECAST_SOURCE_ID, slot: LAYER_SLOT.cells, filter: ['==', ['get', '_kind'], 'forecast'] },
            { 'line-color': ['get', '_color'] as never, 'line-width': 2.5, 'line-opacity': 0.95 },
        );
        ensureLineLayer(
            map,
            { id: STORM_FORECAST_TRACK_LAYER_ID, source: STORM_FORECAST_SOURCE_ID, slot: LAYER_SLOT.cells, filter: ['==', ['get', '_kind'], 'track'] },
            {
                'line-color': ['get', '_color'] as never,
                'line-width': 3,
                'line-opacity': 1,
                'line-blur': 0.15,
            },
            { 'line-cap': 'round', 'line-join': 'round' },
        );
        return true;
    } catch {
        return false;
    }
}

export function publishForecast(map: MapLibreMap, currentCells: Cell[], focusedCellId: string | number | null, showStormCells: boolean, showStormCast: boolean): void {
    if (!ensureForecastLayers(map)) return;
    const focused = showStormCells && showStormCast ? currentCells.find((cell) => cell.id === focusedCellId) : undefined;
    if (!focused) {
        setGeoJSONData(map, STORM_FORECAST_SOURCE_ID, { type: 'FeatureCollection', features: [] });
        return;
    }
    setGeoJSONData(map, STORM_FORECAST_SOURCE_ID, buildSelectedCellForecast(focused));
}

function buildCellDetailHtml(cell: Cell, timestamp: string | null): string {
    const probSevere = getNumberProperty(cell, 'ProbSevere', 'prob_severe');
    const { color: severityColor, label } = getCellSeverityStyle(probSevere);
    const rawTrackId = cell.properties?.track_id;
    const trackId = typeof rawTrackId === 'string' || typeof rawTrackId === 'number' ? rawTrackId : cell.id;
    const modules = (cell.modules || cell.properties?.modules) as Record<string, unknown> | undefined;
    const motion = getStormMotionMps(modules, cell.properties as Record<string, unknown> | undefined);
    const scan = timestamp ? parseTimestampUTC(timestamp) : null;
    const units = getSettings();

    return buildCellPopupHtml({
        trackId,
        severityColor,
        severityLabel: `${label[0]}${label.slice(1).toLowerCase()}`,
        scanned: scan ? `Scanned ${formatClock(scan.getTime(), units)}` : null,
        units,
        speedKt: motion ? Math.round(Math.hypot(motion.u, motion.v) / MS_PER_KNOT) : getNumberProperty(cell, 'speed'),
        directionDeg: motion ? Math.round(wrap360((Math.atan2(motion.u, motion.v) * 180) / Math.PI)) : getNumberProperty(cell, 'direction'),
        probSevere,
        probTor: getNumberProperty(cell, 'ProbTor', 'prob_tor'),
        probHail: getNumberProperty(cell, 'ProbHail', 'prob_hail'),
        probWind: getNumberProperty(cell, 'ProbWind', 'prob_wind'),
    });
}

interface UseStormCellsMapLibreLayerProps {
    map: MapLibreMap | null;
    mapInstanceRef: MutableRefObject<MapLibreMap | null>;
    apiRef: MutableRefObject<EdgeWARNAPI | null>;
    currentTimestamp: string | null;
    currentCells: Cell[];
    focusedCellId: string | number | null;
    setFocusedCellId: Dispatch<SetStateAction<string | number | null>>;
    /** False on desktop, where the Storm cell window replaces the popup. */
    showPopup: boolean;
    showStormCells: boolean;
    settings: Pick<AppSettings, 'showStormCast'>;
}

export function useStormCellsMapLibreLayer({
    map,
    mapInstanceRef,
    apiRef,
    currentTimestamp,
    currentCells,
    focusedCellId,
    setFocusedCellId,
    showPopup,
    showStormCells,
    settings,
}: UseStormCellsMapLibreLayerProps) {
    const selectedCellRef = useRef<string | null>(null);
    const popupRef = useRef<MapPopupHandle | null>(null);
    const focusedCell = showStormCells ? currentCells.find((cell) => cell.id === focusedCellId) : undefined;
    const history = useStormCellHistory(apiRef, focusedCell?.id ?? null, currentTimestamp);
    void mapInstanceRef;

    useEffect(() => {
        if (!map) return;
        const publish = () => publishHistory(map, focusedCell, history, currentTimestamp);
        publish();
        return subscribeStyleRecovery(map, publish);
    }, [map, focusedCell, history, currentTimestamp]);

    useEffect(() => {
        if (!map) return;
        const handleStyle = () => {
            // A style replacement drops sources and layers; restore them and
            // republish the current data snapshot.
            if (ensureCellsLayers(map)) {
                setGeoJSONData(map, STORM_CELLS_SOURCE_ID, showStormCells ? buildCellsFeatureCollection(currentCells) : { type: 'FeatureCollection', features: [] });
            }
            publishForecast(map, currentCells, focusedCellId, showStormCells, settings.showStormCast);
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        return () => {
            stopStyleRecovery();
        };
    }, [map, showStormCells, currentCells, focusedCellId, settings.showStormCast]);

    useEffect(() => {
        if (!map) return;
        if (!ensureCellsLayers(map)) return;
        setGeoJSONData(map, STORM_CELLS_SOURCE_ID, showStormCells ? buildCellsFeatureCollection(currentCells) : { type: 'FeatureCollection', features: [] });
    }, [map, currentCells, showStormCells]);

    useEffect(() => {
        if (!map) return;
        publishForecast(map, currentCells, focusedCellId, showStormCells, settings.showStormCast);
    }, [map, currentCells, focusedCellId, showStormCells, settings.showStormCast]);

    useEffect(() => {
        if (!map || !ensureCellsLayers(map)) return;
        const previous = selectedCellRef.current;
        const next = showStormCells && focusedCellId !== null && focusedCellId !== undefined ? cellFeatureId({ id: focusedCellId } as Cell) : null;
        if (previous && previous !== next) {
            try {
                map.setFeatureState({ source: STORM_CELLS_SOURCE_ID, id: previous }, { selected: false });
            } catch {
                // Feature may be gone.
            }
        }
        if (next) {
            try {
                map.setFeatureState({ source: STORM_CELLS_SOURCE_ID, id: next }, { selected: true });
            } catch {
                // Feature may arrive with a later update.
            }
        }
        selectedCellRef.current = next;
    }, [map, focusedCellId, showStormCells, currentCells]);

    // Dropping the popup from here must not clear the focused cell; only the viewer's own close does.
    const dropPopup = useCallback(() => {
        const popup = popupRef.current;
        popupRef.current = null;
        popup?.remove();
    }, []);

    useEffect(() => {
        if (!map) return;
        const focused = showStormCells && showPopup ? currentCells.find((cell) => cell.id === focusedCellId) : undefined;
        if (!focused) {
            dropPopup();
            return;
        }
        const html = buildCellDetailHtml(focused, currentTimestamp);
        if (popupRef.current?.isOpen()) {
            popupRef.current.setHtml(html);
            return;
        }
        const popup: MapPopupHandle = openDockedPopup(map, {
            html,
            // A tap on another cell moves the focus; closing here would clear it again.
            closeOnMapClick: false,
            onClose: () => {
                if (popupRef.current !== popup) return;
                popupRef.current = null;
                setFocusedCellId(null);
            },
        });
        popupRef.current = popup;
    }, [map, currentCells, currentTimestamp, focusedCellId, showStormCells, showPopup, setFocusedCellId, dropPopup]);

    useEffect(() => dropPopup, [map, dropPopup]);

}
