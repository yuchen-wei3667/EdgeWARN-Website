'use client';

import { useCallback, useEffect, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Cell, Colormap, LayerState } from '@/types';
import type { AppSettings } from '@/hooks/useSettings';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { GoesSectorId } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '@/config/goes';
import type { EnsembleProduct, ModelId } from '@edgewarn/web-utils/models';
import type { ModelRunInfo } from '@edgewarn/web-utils/models';
import { useMapLibreMapInstance } from '../../maplibre/useMapLibreMapInstance';
import { useRadarMapLibreLayer } from '../../maplibre/useRadarMapLibreLayer';
import { useModelMapLibreLayer } from '../../maplibre/useModelMapLibreLayer';
import { useNWSMapLibreLayer } from '../../maplibre/useNWSMapLibreLayer';
import { useStormCellsMapLibreLayer } from '../../maplibre/useStormCellsMapLibreLayer';
import type { ModelFrameSource } from '../../hooks/useTimelineFrameStatus';
import { resolveProductColormap } from '../../utils/colormapResolution';
import { SplitCursor } from './SplitCursor';
import { SplitStrip } from './SplitStrip';
import { splitReading } from './splitReading';
import type { SplitLayerChoice } from './splitLayers';
import styles from './SplitView.module.css';

interface Point {
    lat: number;
    lng: number;
}

interface SplitPaneProps {
    choice: SplitLayerChoice | null;
    describe: (choice: SplitLayerChoice | null) => { source: string | null; name: string | null };
    /** Opens the Right map layers window, where this side's layer is picked. */
    onOpenPicker: () => void;
    pickerOpen: boolean;
    /** The main map, for the linked cursor; null while it is off. */
    linkedMap: MapLibreMap | null;
    onMap: (map: MapLibreMap | null) => void;
    settings: AppSettings;

    // MRMS and GOES
    productTimestamps: Record<string, string[]>;
    currentTimestamp: string | null;
    colormaps: Colormap[];
    radarOpacity: number;
    goesSatellite: GoesSatellite;
    goesSector: GoesSectorId;
    isPlaying: boolean;
    preloadFrames: boolean;
    onFrameContent: (frameKey: string, timestamp: string) => void;
    onShownFrames: (shown: Record<string, string | null>) => void;

    // Model field, from the dataset and run the Models window picks
    modelId: ModelId;
    modelProduct: EnsembleProduct;
    modelRuns: { newest: ModelRunInfo | null; selected: ModelRunInfo | null };
    modelTimestamp: string | null;
    modelOpacity: number;
    /** The 3D height view's scale, as on the main map (the cameras are linked); null while flat. */
    modelRelief?: number | null;
    observedEndMs: number | null;
    modelTimelineTimestamps: readonly string[];
    onModelSource: (source: ModelFrameSource | null) => void;

    // Alerts and storm cells, as on the main map
    apiRef: MutableRefObject<EdgeWARNAPI | null>;
    showNWSAlerts: boolean;
    nwsAlertOpacity: number;
    alertHistoricalTimestamp: string | null;
    filterSeverity: string;
    filterEventType: string;
    highlightedAlertId: string | null;
    showStormCells: boolean;
    currentCells: Cell[];
    focusedCellId: string | number | null;
    setFocusedCellId: Dispatch<SetStateAction<string | number | null>>;
    /** A click on this map at a point: the main map's click content resolves storm cells there. */
    onMapClick: (point: Point) => void;
}

/**
 * The split view's right map: one raster layer (MRMS, GOES or a model field) with alerts and storm
 * cells over it, on its own MapLibre instance. The camera follows the main map.
 */
export function SplitPane(props: SplitPaneProps) {
    const {
        choice, describe, onOpenPicker, pickerOpen, linkedMap, onMap, settings,
        productTimestamps, currentTimestamp, colormaps, radarOpacity, goesSatellite, goesSector, isPlaying, preloadFrames, onFrameContent, onShownFrames,
        modelId, modelProduct, modelRuns, modelTimestamp, modelOpacity, modelRelief = null, observedEndMs, modelTimelineTimestamps, onModelSource,
        apiRef, showNWSAlerts, nwsAlertOpacity, alertHistoricalTimestamp, filterSeverity, filterEventType, highlightedAlertId,
        showStormCells, currentCells, focusedCellId, setFocusedCellId, onMapClick,
    } = props;
    const { mapContainerRef, mapInstanceRef, mapInstance } = useMapLibreMapInstance(settings.mapRenderQuality);

    useEffect(() => {
        onMap(mapInstance);
        return () => onMap(null);
    }, [mapInstance, onMap]);

    const rasterId = choice && choice.kind !== 'model' ? choice.id : null;
    const activeLayers = useMemo<Record<string, LayerState>>(
        () => (rasterId ? { [rasterId]: { visible: true, opacity: radarOpacity } } : {}),
        [rasterId, radarOpacity],
    );
    const { getRawValueAt } = useRadarMapLibreLayer({
        map: mapInstance,
        activeLayers,
        productTimestamps,
        currentTimestamp,
        crisp: true,
        colormaps,
        isPlaying,
        preload: preloadFrames,
        goesSatellite,
        goesSector,
        onFrameContent,
        onShownFrames,
        reportFootprint: false,
    });

    const model = useModelMapLibreLayer({
        model: modelId,
        product: modelProduct,
        map: mapInstance,
        fieldId: choice?.kind === 'model' ? choice.id : null,
        newest: modelRuns.newest,
        selected: modelRuns.selected,
        timestamp: modelTimestamp,
        observedEndMs,
        opacity: modelOpacity,
        relief: modelRelief,
        colormaps,
        tempUnit: settings.tempUnit,
        windSpeedUnit: settings.windSpeedUnit,
        showBarbs: false,
        showIsobars: false,
        isPlaying,
        preloadTimestamps: preloadFrames ? modelTimelineTimestamps : undefined,
    });
    const modelField = model.field;
    useEffect(() => {
        onModelSource(modelField ? { label: `Right map ${modelField.label}`, has: model.hasFrame, shows: model.showsFrame } : null);
    }, [modelField, model.hasFrame, model.showsFrame, onModelSource]);
    useEffect(() => () => onModelSource(null), [onModelSource]);

    useNWSMapLibreLayer({
        map: mapInstance,
        apiRef,
        showNWSAlerts,
        historicalTimestamp: alertHistoricalTimestamp,
        highlightedAlertId,
        opacity: nwsAlertOpacity,
        filterSeverity,
        filterEventType,
        alertSettings: { severities: settings.mapAlertSeverities },
    });

    useStormCellsMapLibreLayer({
        map: mapInstance,
        mapInstanceRef,
        apiRef,
        currentTimestamp,
        currentCells,
        focusedCellId,
        setFocusedCellId,
        showPopup: false,
        showStormCells,
        settings: { showStormCast: settings.showStormCast },
    });

    useEffect(() => {
        if (!mapInstance) return;
        const handleClick = (event: { lngLat: { lat: number; lng: number } }) => onMapClick({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        mapInstance.on('click', handleClick);
        return () => { mapInstance.off('click', handleClick); };
    }, [mapInstance, onMapClick]);

    const colormap = useMemo(
        () => (choice?.kind === 'model' ? model.displayColormap : rasterId ? resolveProductColormap(rasterId, colormaps) : null),
        [choice?.kind, model.displayColormap, rasterId, colormaps],
    );
    const { getValueAt: getModelValueAt } = model;
    const sample = useCallback(
        (point: Point) => splitReading(choice, point, { raw: getRawValueAt, model: getModelValueAt, colormap }),
        [choice, getRawValueAt, getModelValueAt, colormap],
    );
    const { source, name } = describe(choice);

    return (
        <div className={styles.pane}>
            <div ref={mapContainerRef} className={styles.paneMap} />
            <SplitStrip
                side="right"
                source={source}
                name={name}
                colormap={colormap}
                onOpenPicker={onOpenPicker}
                pickerOpen={pickerOpen}
            />
            <SplitCursor target={mapInstance} sources={[mapInstance, linkedMap]} sample={sample} />
        </div>
    );
}
