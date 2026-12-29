'use client';

import { useTropicalCycloneLayer } from './useTropicalCycloneLayer';
import { useCallback, useMemo, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { roundTimestampToHour } from '@edgewarn/web-utils/time';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Cell, Colormap, LayerState, NWSAlertFeature } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import { useGoesSectorMapLibre } from './useGoesSectorMapLibre';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { AppSettings } from '@/hooks/useSettings';
import { useSPCMapLibreLayer } from './useSPCMapLibreLayer';
import { useSPCMCDMapLibreLayer } from './useSPCMCDMapLibreLayer';
import { useTvsMapLibreLayer } from './useTvsMapLibreLayer';
import { useSPCStormReportsMapLibreLayer } from './useSPCStormReportsMapLibreLayer';
import { useNWSMapLibreLayer } from './useNWSMapLibreLayer';
import { useLSRMapLibreLayer } from './useLSRMapLibreLayer';
import { useLightningMapLibreLayer } from './useLightningMapLibreLayer';
import { useStationPlotLayer } from './useStationPlotLayer';
import { useStormReportLayer } from './useStormReportLayer';
import { useWarningReplayLayer } from './useWarningReplayLayer';
import { useCoCoRaHSMapLibreLayer } from './useCoCoRaHSMapLibreLayer';
import { useWPCMapLibreLayer } from './useWPCMapLibreLayer';
import { useWPCEroMapLibreLayer } from './useWPCEroMapLibreLayer';
import { useWSSIMapLibreLayer } from './useWSSIMapLibreLayer';
import { useWPCWinterMapLibreLayer } from './useWPCWinterMapLibreLayer';
import { useWPCMPDMapLibreLayer } from './useWPCMPDMapLibreLayer';
import { useWeatherPointMapLibre } from './useWeatherPointMapLibre';
import { mapSoundingLink } from './mapSoundingLink';
import { useNOHRSCMapLibreLayer } from './useNOHRSCMapLibreLayer';
import { useGibsMapLibreLayer } from './useGibsMapLibreLayer';
import { useUsgsGaugeMapLibreLayer } from './useUsgsGaugeMapLibreLayer';
import { useRiverStageMapLibreLayer } from './useRiverStageMapLibreLayer';
import { useRadarMapLibreLayer } from './useRadarMapLibreLayer';
import { useModelMapLibreLayer } from './useModelMapLibreLayer';
import { reliefScaleOf } from '../layers/models/modelRelief';
import { useNexradMapLibreLayer } from './useNexradMapLibreLayer';
import type { NexradRadarBridge } from './useNexradMapLibreLayer';
import { isTdwrSite } from '@/utils/nexrad/tdwr';
import { useStormCellsMapLibreLayer } from './useStormCellsMapLibreLayer';
import { useStormProbMapLibreLayer } from './useStormProbMapLibreLayer';
import { STORMPROB_PRODUCT_ID } from '@/config/stormProb';
import type { EnsembleProduct, ModelId } from '@edgewarn/web-utils/models';
import type { ModelRunInfo } from '@edgewarn/web-utils/models';
import type { MapClickItem } from '../utils/mapClickContent';

interface UseMapLibreWeatherLayersProps {
    mapInstance: MapLibreMap | null;
    mapInstanceRef: MutableRefObject<MapLibreMap | null>;
    apiRef: MutableRefObject<EdgeWARNAPI | null>;
    /** EdgeWARN Core base URL, for the routes the shared client does not cover (StormProb fields). */
    apiUrl: string;
    isConnected: boolean;
    /** The EdgeWARN frame storm cells show; StormProb follows it. */
    edgewarnTimestamp: string | null;
    /** Newest EdgeWARN frame. */
    newestEdgewarnTimestamp: string | null;
    layers: LayerStateManager;
    settings: AppSettings;
    activeLayers: Record<string, LayerState>;
    productTimestamps: Record<string, string[]>;
    currentTimestamp: string | null;
    /** The frame to show alerts for while scrubbing history; null to show the newest alerts. */
    alertHistoricalTimestamp: string | null;
    currentZoom: number;
    currentCells: Cell[];
    focusedCellId: string | number | null;
    setFocusedCellId: Dispatch<SetStateAction<string | number | null>>;
    /** Phones show the storm cell as a popup; desktop shows it in the Storm cell window. */
    showCellPopup: boolean;
    colormaps: Colormap[];
    isPlaying?: boolean;
    /** Load every frame of the time-based layers before playback starts. */
    preloadFrames?: boolean;
    /** Runs of the selected dataset: the newest one and the one forecast frames come from. */
    modelRuns: { newest: ModelRunInfo | null; selected: ModelRunInfo | null };
    /** Which dataset and ensemble product the model field comes from. */
    modelId: ModelId;
    modelProduct: EnsembleProduct;
    /** Timeline frame for the model, which may be a forecast hour past the observed frames. */
    modelTimestamp: string | null;
    /** Newest observed frame time (ms): later frames are forecast. */
    observedEndMs: number | null;
    /** The last frame the timeline can show (ms). */
    timelineEndMs: number | null;
    /** Move the timeline to the frame nearest a time. */
    onSeekTime: (ms: number) => void;
    /** Every timeline frame (observed and forecast), for the model to preload before playback. */
    modelTimelineTimestamps?: readonly string[];
    filterSeverity: string;
    filterEventType: string;
    highlightedAlertId: string | null;
    alertToZoom: string | null;
    /** NEXRAD station state: the open station, its volumes and where the layer reports what it loads. */
    nexradRadar: NexradRadarBridge;
    onRadarOverlayUpdate: (tileKeys: string[]) => void;
    onRadarFrameContent?: (frameKey: string, timestamp: string) => void;
    onRadarShownFrames?: (shown: Record<string, string | null>) => void;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
}

export function useMapLibreWeatherLayers({
    nexradRadar,
    mapInstance,
    mapInstanceRef,
    apiRef,
    apiUrl,
    isConnected,
    edgewarnTimestamp,
    newestEdgewarnTimestamp,
    layers,
    settings,
    activeLayers,
    productTimestamps,
    currentTimestamp,
    alertHistoricalTimestamp,
    currentZoom,
    currentCells,
    focusedCellId,
    setFocusedCellId,
    showCellPopup,
    colormaps,
    isPlaying = false,
    preloadFrames = false,
    modelRuns,
    modelId,
    modelProduct,
    modelTimestamp,
    observedEndMs,
    timelineEndMs,
    onSeekTime,
    modelTimelineTimestamps,
    filterSeverity,
    filterEventType,
    highlightedAlertId,
    alertToZoom,
    onRadarOverlayUpdate,
    onRadarFrameContent,
    onRadarShownFrames,
    setClickItems,
    clearClickItems,
}: UseMapLibreWeatherLayersProps) {
    const [nwsFeatures, setNwsFeatures] = useState<NWSAlertFeature[]>([]);
    const [nwsFeaturesWithGeometry, setNwsFeaturesWithGeometry] = useState<Array<{ feature: NWSAlertFeature; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon }>>([]);

    // LSR, CoCoRaHS and WPC change hourly at most: they follow the nearest hour, so
    // 2-minute playback steps do not refetch or redraw them.
    const hourTimestamp = useMemo(() => roundTimestampToHour(currentTimestamp), [currentTimestamp]);

    const cycloneStatus = useTropicalCycloneLayer({ map: mapInstance, show: layers.showTropicalCyclones, windSpeedUnit: settings.windSpeedUnit });

    useSPCMapLibreLayer({
        map: mapInstance,
        activeDay: layers.activeSpcDay,
        config: layers.spcConfig,
        setClickItems,
        clearClickItems,
    });

    useLSRMapLibreLayer({
        map: mapInstance,
        show: layers.showLSR,
        currentTimestamp: hourTimestamp,
    });

    useStationPlotLayer({
        map: mapInstance,
        show: layers.showStationPlots,
        timestamp: currentTimestamp,
        tempUnit: settings.tempUnit,
        label: settings.stationLabel,
    });

    useLightningMapLibreLayer({
        map: mapInstance,
        show: layers.showLightning,
        timestamp: currentTimestamp,
    });

    useStormReportLayer({
        map: mapInstance,
        show: layers.showStormReports,
        timestamp: currentTimestamp,
        windSpeedUnit: settings.windSpeedUnit,
    });

    useWarningReplayLayer({
        map: mapInstance,
        show: layers.showWarningReplay,
        timestamp: alertHistoricalTimestamp,
        setClickItems,
        clearClickItems,
    });

    useCoCoRaHSMapLibreLayer({
        map: mapInstance,
        show: layers.showCoCoRaHS,
        currentTimestamp: hourTimestamp,
        precipUnit: settings.precipUnit,
    });

    const { isLoading: nwsAlertsLoading, loadFailed: nwsAlertsFailed } = useNWSMapLibreLayer({
        map: mapInstance,
        apiRef,
        showNWSAlerts: layers.showNWSAlerts,
        historicalTimestamp: alertHistoricalTimestamp,
        onFeaturesLoaded: setNwsFeatures,
        onGeometriesLoaded: setNwsFeaturesWithGeometry,
        highlightedAlertId,
        focusAlertId: alertToZoom,
        opacity: layers.nwsAlertOpacity,
        filterSeverity,
        filterEventType,
        alertSettings: { severities: settings.mapAlertSeverities },
    });

    useWPCMapLibreLayer({
        map: mapInstance,
        showWpc: layers.showWpc,
        currentTimestamp: hourTimestamp,
    });

    useWPCEroMapLibreLayer({
        map: mapInstance,
        showDay1: layers.showWpcEroDay1,
        showDay2: layers.showWpcEroDay2,
        showDay3: layers.showWpcEroDay3,
        showDay4: layers.showWpcEroDay4,
        showDay5: layers.showWpcEroDay5,
        setClickItems,
        clearClickItems,
    });

    useWSSIMapLibreLayer({
        map: mapInstance,
        showDay1: layers.showWssiDay1,
        showDay2: layers.showWssiDay2,
        showDay3: layers.showWssiDay3,
    });

    useWPCWinterMapLibreLayer({
        map: mapInstance,
        snowProbState: layers.snowProbState,
        iceProbState: layers.iceProbState,
    });

    const modelRunInitMs = modelRuns.selected?.initMs ?? null;
    const soundingLink = useCallback(
        (lat: number, lon: number) => mapSoundingLink({ modelId, runInitMs: modelRunInitMs, modelTimestamp, lat, lon }),
        [modelId, modelRunInitMs, modelTimestamp],
    );
    useWeatherPointMapLibre({
        map: mapInstance,
        soundingLink,
    });

    useSPCMCDMapLibreLayer({
        map: mapInstance,
        show: layers.showMCD,
        setClickItems,
        clearClickItems,
    });

    useWPCMPDMapLibreLayer({
        map: mapInstance,
        show: layers.showWpcMpd,
        setClickItems,
        clearClickItems,
    });

    useSPCStormReportsMapLibreLayer({
        map: mapInstance,
        show: layers.showSpcStormReports,
    });

    useNOHRSCMapLibreLayer({
        map: mapInstance,
        showSnowDepth: layers.showNOHRSCDepth,
        showSWE: layers.showNOHRSCSWE,
        opacity: layers.nohrscOpacity,
    });

    useGibsMapLibreLayer({
        map: mapInstance,
        showSst: layers.showGibsSst,
        opacity: layers.gibsOpacity,
    });

    useUsgsGaugeMapLibreLayer({
        map: mapInstance,
        show: layers.showUsgsGauges,
    });

    useRiverStageMapLibreLayer({
        map: mapInstance,
        show: layers.showRiverStages,
        mapTimestamp: modelTimestamp,
        observedEndMs,
        timelineEndMs,
        onSeek: onSeekTime,
    });

    const { getRawValueAt: getRadarValueAt } = useRadarMapLibreLayer({
        map: mapInstance,
        activeLayers,
        productTimestamps,
        currentTimestamp,
        crisp: true,
        colormaps,
        isPlaying,
        preload: preloadFrames,
        goesSatellite: layers.goesSatellite,
        goesSector: layers.goesSector,
        onOverlayUpdate: onRadarOverlayUpdate,
        onFrameContent: onRadarFrameContent,
        onShownFrames: onRadarShownFrames,
        stepsBack: true,
    });

    useGoesSectorMapLibre({ map: mapInstance, active: layers.activeGoesProductId !== null });

    const model = useModelMapLibreLayer({
        model: modelId,
        product: modelProduct,
        map: mapInstance,
        fieldId: layers.activeModelField,
        newest: modelRuns.newest,
        selected: modelRuns.selected,
        timestamp: modelTimestamp,
        observedEndMs,
        opacity: layers.modelOpacity,
        colormaps,
        tempUnit: settings.tempUnit,
        windSpeedUnit: settings.windSpeedUnit,
        showBarbs: layers.showModelBarbs,
        showIsobars: layers.showModelIsobars,
        relief: reliefScaleOf(layers.modelRelief),
        isPlaying,
        preloadTimestamps: preloadFrames ? modelTimelineTimestamps : undefined,
    });

    const {
        cardState: nexradCardState,
        status: nexradLayerStatus,
        activeColormap: nexradActiveColormap,
        getValueAt: getNexradValueAt,
    } = useNexradMapLibreLayer({
        map: mapInstance,
        showNexrad: layers.showNexradRadar,
        showTdwr: layers.showTdwrRadar,
        opacity: isTdwrSite(nexradRadar.siteId) ? layers.tdwrOpacity : layers.nexradOpacity,
        colormaps,
        currentZoom,
        currentTimestamp,
        radar: nexradRadar,
    });

    const tvsVolumeIds = useMemo(() => nexradRadar.volumes.map((volume) => volume.id), [nexradRadar.volumes]);
    useTvsMapLibreLayer({
        map: mapInstance,
        // The NWS runs its vortex detection on the WSR-88D only.
        show: layers.showNexradRadar && !isTdwrSite(nexradRadar.siteId),
        siteId: nexradRadar.siteId,
        volumeIds: tvsVolumeIds,
        cursorId: nexradRadar.scan?.volumeId ?? null,
    });

    const { getValueAt: getStormProbValueAt } = useStormProbMapLibreLayer({
        map: mapInstance,
        apiUrl,
        isConnected,
        show: layers.showStormProb,
        opacity: layers.stormProbOpacity,
        frameTimestamp: edgewarnTimestamp,
        newestFrame: newestEdgewarnTimestamp,
        onAvailability: layers.setStormProbAvailable,
    });

    // One resolver for the cursor readout: StormProb answers for its own id, the radar stacks for the rest.
    const getRawValueAt = useCallback(
        (product: string, latlng: { lat: number; lng: number }) =>
            (product === STORMPROB_PRODUCT_ID ? getStormProbValueAt(latlng) : getRadarValueAt(product, latlng)),
        [getRadarValueAt, getStormProbValueAt],
    );

    useStormCellsMapLibreLayer({
        map: mapInstance,
        mapInstanceRef,
        apiRef,
        currentTimestamp,
        currentCells,
        focusedCellId,
        setFocusedCellId,
        showPopup: showCellPopup,
        showStormCells: layers.showStormCells,
        settings: { showStormCast: settings.showStormCast },
    });

    return {
        nwsFeatures,
        nwsFeaturesWithGeometry,
        anyAlertsLoading: nwsAlertsLoading,
        nwsAlertsFailed,
        cycloneStatus,
        getRawValueAt,
        model,
        nexradCardState,
        nexradLayerStatus,
        nexradActiveColormap,
        getNexradValueAt,
    };
}
