'use client';

import { TropicalCycloneLegend } from './ui/TropicalCycloneLegend';
import type { CycloneStatus } from '@/utils/api/tropical-cyclones';

import { useCallback, useMemo, useState, type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction } from 'react';
import { ShortcutOverlay } from './ui/shortcuts/ShortcutOverlay';
import { mapShortcutAvailability, unavailableReasons } from './keyboard/shortcutOverlayModel';
import { isVolumeSupported } from './layers/mrmsVolume/volumeClientSingleton';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Cell, Colormap, ConnectionStatus, LayerState, NWSAlertFeature } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { AppSettings } from '@/hooks/useSettings';
import { MapToolbar } from '../UI/MapControls/MapToolbar';
import { DistanceTool } from '../UI/MapControls/DistanceTool';
import { CircleTool } from '../UI/MapControls/CircleTool';
import { RadarVolumeTools } from '../UI/MapControls/RadarVolumeTools';
import { LocationTool } from '../UI/MapControls/LocationTool';
import { StormPathTool } from '../UI/MapControls/StormPathTool';
import ColormapLegend from '../UI/DataDisplay/ColormapLegend';
import ColormapTooltip from '../UI/DataDisplay/ColormapTooltip';
import { SettingsDialog } from '../UI/Panels/settings/SettingsDialog';
import { MAP_CATALOG } from '../UI/Panels/settings/mapCatalog';
import type { SettingsEnv } from '../UI/Panels/settings/SettingsRows';
import { TopBar, SideRail, MapClickContentPicker, type RailItem } from './ui';
import { TimelineBar } from './ui/timeline/TimelineBar';
import type { FrameStatus, TimelineLamp } from './hooks/useTimelineFrameStatus';
import { useRadarVolume, type RadarVolumeStation } from './hooks/useRadarVolume';
import { radarVolumeWindow } from './ui/radarVolume';
import { windProfileWindow } from './ui/windProfile';
import { stormCellWindow, type CellWindowInput } from './ui/cell';
import { FloatingWindowLayer, type FloatingWindowDefinition, type FloatingWindowId, type FloatingWindowsApi } from './ui/floating';
import { useShortcuts } from './keyboard/useShortcuts';
import { receivingAnnouncement } from '@/utils/nexrad/receiving';
import { isTdwrSite } from '@/utils/nexrad/tdwr';
import LayerPicker, { isGoesLayerId } from '../UI/Panels/layerPicker/LayerPicker';
import { countActiveLayers } from '../UI/Panels/layerPicker/layerBindings';
import { useFamilyMemory } from '../UI/Panels/layerPicker/useFamilyMemory';
import AlertListPanel from '../UI/Panels/AlertListPanel';
import ConnectionSettingsPanel from '../UI/Panels/ConnectionSettingsPanel';
import { AlertTriangle, CloudSun, Layers, LoaderCircle, Wifi } from 'lucide-react';
import { isMrmsProduct } from './layers/mrms/mrmsSource';
import { nwsAlertsFailureText } from '@/utils/alerts/nws-snapshots';
import { CORE_AVAILABILITY_TEXT, type CoreAvailability } from '@/utils/api/coreStatus';
import { MobileMapChrome } from './ui/mobile/MobileMapChrome';
import { MapSheet, type SheetPanel } from './ui/mobile/MapSheet';
import { PhoneLayerPicker } from './ui/mobile/PhoneLayerPicker';
import type { StatusMessage } from './ui/mobile/MapStatusLine';
import { localValidTime } from './ui/mobile/timeline';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { MAP_COMPACT_QUERY } from './breakpoints';
import { LocationAlertPopup } from './ui/LocationAlertPopup';
import './popups/popup.css';
import type { LocationAlert } from '@edgewarn/web-utils/alerts';
import type { LocationTrackingStatus } from './hooks/useLocationAlertState';
import type { ClickPopupAnchor } from './utils/alertPopup';
import type { MapClickPickerState } from './maplibre/useMapLibreClickPicker';
import type { ModelLayerStatus } from './maplibre/ModelMapLibreLayer';
import type { ModelFrameInfo, ModelSample } from './maplibre/useModelMapLibreLayer';
import type { ModelRunsState } from './hooks/useModelRuns';
import { ModelPicker, ModelRunPicker, ModelsPanel, stepLabel } from './ui/models/ModelsWindow';
import type { NexradScanTrack, TimelineForecast } from './ui/timeline/TimelineBar';
import { getDataset } from '@edgewarn/web-utils/models';
import { runCycle } from '@edgewarn/web-utils/models';
import type { NexradCardState, NexradLayerStatus, NexradSample } from '@/types';
import { NexradStationCard } from './ui/NexradStationCard';
import { LiveAnnouncer } from './a11y/LiveAnnouncer';
import { MapTour } from './ui/tour/MapTour';
import { useMapTour } from './ui/tour/useMapTour';
import type { RawTileSample } from './maplibre/useRadarMapLibreLayer';
import splitStyles from './ui/split/SplitView.module.css';
import sidebarStyles from './ui/sidebar/SidebarShell.module.css';
import { summarizeRailAlerts } from './ui/railBadges';
import { filterNwsAlerts } from '@edgewarn/web-utils/alerts';
import type { ArchiveSpan } from './archive/archiveModel';
import { LIVE_ONLY_REASON } from './archive/liveOnly';
import { ArchivePicker } from './archive/ArchivePicker';

interface MapCursorPoint {
    lat: number;
    lng: number;
}

/** The split view's parts: drawn over the main map, between the maps, the second map, and its layer window. */
export interface SplitLayoutSlots {
    left: ReactNode;
    divider: ReactNode;
    right: ReactNode;
    window: FloatingWindowDefinition;
}

interface MapLayoutProps {
    mapContainerRef: MutableRefObject<HTMLDivElement | null>;
    mapInstance: MapLibreMap | null;
    shouldRunLaunchIntro: boolean;
    isLaunchIntroReady: boolean;
    windows: FloatingWindowsApi;
    /** The focused storm cell, or null; desktop shows it in the Storm cell window. */
    cellWindow: CellWindowInput | null;
    onToggleWindow: (id: FloatingWindowId) => void;
    isSettingsOpen: boolean;
    onToggleSettings: () => void;
    onCloseSettings: () => void;
    /** The phone sheet's panel; it reopens on the last one used. */
    mobilePanel: SheetPanel;
    onMobilePanelChange: (panel: SheetPanel) => void;
    isMobileDrawerOpen: boolean;
    setIsMobileDrawerOpen: Dispatch<SetStateAction<boolean>>;
    /** Phone: close the sheet, fly to the alert, and open its text once the camera settles. */
    onShowAlert: (feature: NWSAlertFeature) => void;
    layerState: LayerStateManager;
    apiUrl: string;
    isConnected: boolean;
    connectionStatus: ConnectionStatus;
    degradedReasons: string[];
    loading: boolean;
    error: string | null;
    /** Why the map runs without EdgeWARN Core, or null while Core is connected or still being asked. */
    coreAvailability: CoreAvailability | null;
    /** The step of loading the live frames under way: asking Core, then listing NOAA scans if Core did not answer. */
    liveLoading: 'core' | 'noaa' | null;
    /** A short note on the timeline bar, such as where a field switch moved the cursor. */
    cursorNotice?: string | null;
    handleConnect: (overrideApiUrl?: string) => Promise<void>;
    products: string[];
    activeLayers: Record<string, LayerState>;
    toggleLayer: (product: string) => void;
    changeOpacity: (product: string, opacity: number) => void;
    anyAlertsLoading: boolean;
    /** The newest NWS alert load failed; alerts from an earlier load may still be shown. */
    nwsAlertsFailed: boolean;
    cycloneStatus: CycloneStatus;
    handleCellClick: (cell: Cell) => void;
    nwsFeatures: NWSAlertFeature[];
    /** Timestamp of the alert snapshot when alerts are historical (the timeline is well behind NOW), else null. */
    alertHistoricalTimestamp: string | null;
    /** Archive mode: the window the timeline shows, or null when live. */
    archive: ArchiveSpan | null;
    /** Archive mode: the window's frame lists are still coming from NOAA (or the station's volumes from the archive). */
    archiveLoading: boolean;
    onShowArchive: (span: ArchiveSpan) => void;
    onGoLive: () => void;
    selectedAlertId: string | null;
    onSelectedAlertChange: (id: string | null) => void;
    handleAlertClick: (feature: NWSAlertFeature) => void;
    handleAlertHover: (alertId: string | null) => void;
    settings: AppSettings;
    updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
    filterSeverity: string;
    setFilterSeverity: Dispatch<SetStateAction<string>>;
    filterEventType: string;
    setFilterEventType: Dispatch<SetStateAction<string>>;
    currentIndex: number;
    /** Observed frames, then forecast hours when `timelineForecast` is set. */
    timestamps: string[];
    timelineForecast: TimelineForecast | null;
    /** Last frame playback and stepping can reach (the last published forecast hour, or the newest observed frame). */
    lastPlayableIndex: number;
    setCurrentIndex: Dispatch<SetStateAction<number>>;
    isPlaying: boolean;
    setIsPlaying: Dispatch<SetStateAction<boolean>>;
    /** Play was pressed and frames are still loading. */
    isBuffering: boolean;
    setIsBuffering: Dispatch<SetStateAction<boolean>>;
    readyToPlay: boolean;
    framesReady: number;
    /** Step forward once every layer has finished updating the current frame. */
    stepForward: () => void;
    stepQueued: boolean;
    isFlashing: boolean;
    hasPlayback: boolean;
    frameStatus: FrameStatus[];
    timelineLamps: TimelineLamp[];
    activeColormap: Colormap | null;
    availableColormaps: Colormap[];
    colormapIndex: number;
    setColormapIndex: Dispatch<SetStateAction<number>>;
    visibleLayerData: Array<{ productId: string; colormap: Colormap }>;
    getRawValueAt: (product: string, latlng: MapCursorPoint) => RawTileSample | null;
    getModelValueAt?: (latlng: MapCursorPoint) => ModelSample | null;
    getNexradValueAt?: (latlng: MapCursorPoint) => NexradSample | null;
    modelStatus: ModelLayerStatus;
    modelRuns: ModelRunsState;
    /** Run and hour of the model frame on screen. */
    modelFrame: ModelFrameInfo | null;
    colormaps: Colormap[];
    nexradLayerStatus: NexradLayerStatus;
    nexradCardState: NexradCardState | null;
    /** Radar mode: the station's volumes for the timeline bar. */
    nexradScanTrack?: NexradScanTrack | null;
    /** Radar mode: the open station and its volumes, which the vertical profile and 3D tools read instead of MRMS. */
    nexradStation?: RadarVolumeStation | null;
    mapClickPicker: MapClickPickerState | null;
    mapClickPickerAnchor: ClickPopupAnchor | null;
    closeMapClickPicker: () => void;
    apiRef: MutableRefObject<EdgeWARNAPI | null>;
    activeLocationAlerts: LocationAlert[];
    handleDismissAlert: (alertId: string) => void;
    dismissedAlertCount: number;
    onRestoreDismissedAlerts: () => void;
    onUseGpsLocation: () => void;
    isManualLocation: boolean;
    manualLocationName: string;
    locationStatus: LocationTrackingStatus;
    /** Desktop split view: its parts while open, else null. */
    split: SplitLayoutSlots | null;
    onToggleSplit: () => void;
}

export function MapLayout({
    mapContainerRef,
    mapInstance,
    shouldRunLaunchIntro,
    isLaunchIntroReady,
    windows,
    cellWindow,
    onToggleWindow,
    isSettingsOpen,
    onToggleSettings,
    onCloseSettings,
    mobilePanel,
    onMobilePanelChange,
    isMobileDrawerOpen,
    setIsMobileDrawerOpen,
    onShowAlert,
    layerState,
    apiUrl,
    isConnected,
    connectionStatus,
    degradedReasons,
    loading,
    error,
    coreAvailability,
    liveLoading,
    cursorNotice = null,
    handleConnect,
    products,
    activeLayers,
    toggleLayer,
    changeOpacity,
    anyAlertsLoading,
    nwsAlertsFailed,
    cycloneStatus,
    handleCellClick,
    nwsFeatures,
    alertHistoricalTimestamp,
    archive,
    archiveLoading,
    onShowArchive,
    onGoLive,
    handleAlertClick,
    selectedAlertId,
    onSelectedAlertChange,
    handleAlertHover,
    settings,
    updateSetting,
    filterSeverity,
    setFilterSeverity,
    filterEventType,
    setFilterEventType,
    currentIndex,
    timestamps,
    timelineForecast,
    lastPlayableIndex,
    setCurrentIndex,
    isPlaying,
    setIsPlaying,
    isBuffering,
    setIsBuffering,
    readyToPlay,
    framesReady,
    stepForward,
    stepQueued,
    isFlashing,
    hasPlayback,
    frameStatus,
    timelineLamps,
    activeColormap,
    availableColormaps,
    colormapIndex,
    setColormapIndex,
    visibleLayerData,
    getRawValueAt,
    getModelValueAt,
    getNexradValueAt,
    modelStatus,
    modelRuns,
    modelFrame,
    colormaps,
    nexradLayerStatus,
    nexradCardState,
    nexradScanTrack = null,
    nexradStation = null,
    mapClickPicker,
    mapClickPickerAnchor,
    closeMapClickPicker,
    apiRef,
    activeLocationAlerts,
    handleDismissAlert,
    dismissedAlertCount,
    onRestoreDismissedAlerts,
    onUseGpsLocation,
    isManualLocation,
    manualLocationName,
    locationStatus,
    split,
    onToggleSplit,
}: MapLayoutProps) {
    // One source for the layout switch: phones, and touch screens held sideways.
    const isPhone = useMediaQuery(MAP_COMPACT_QUERY);
    const lastIndex = lastPlayableIndex;
    const inForecast = timelineForecast !== null && currentIndex >= timelineForecast.observedCount;

    // Play loads every frame before the loop starts; pressing it again while loading stops the load.
    // Play from the latest frame restarts the loop from the first one.
    const togglePlay = useCallback(() => {
        if (isPlaying) return setIsPlaying(false);
        if (isBuffering) return setIsBuffering(false);
        // Offline the bar keeps the frames it has, but nothing new starts playing.
        if (!isConnected) return;
        if (currentIndex >= lastIndex) setCurrentIndex(0);
        if (readyToPlay) setIsPlaying(true);
        else setIsBuffering(true);
    }, [isPlaying, isBuffering, isConnected, readyToPlay, currentIndex, lastIndex, setCurrentIndex, setIsPlaying, setIsBuffering]);
    // Space plays and pauses from anywhere except a focused control, a text field or an open dialog.
    // Offline, a press that would start playback returns false, so useShortcuts leaves the key to the browser.
    // `?` opens the shortcut sheet on desktop; the same key closes it (the sheet is a dialog, so the row allows it).
    const [helpOpen, setHelpOpen] = useState(false);
    // The sheet is desktop only, so leaving the desktop layout must not leave it mounted.
    if (isPhone && helpOpen) setHelpOpen(false);
    useShortcuts({
        'timeline.play': () => {
            if (!isConnected && !isPlaying && !isBuffering) return false;
            togglePlay();
        },
        'general.help': () => {
            if (isPhone) return false;
            setHelpOpen(open => !open);
        },
    });

    // Scrubbing, stepping and "Go to latest" stop the loop.
    const seek = useCallback((index: number) => {
        setIsPlaying(false);
        setCurrentIndex(index);
    }, [setCurrentIndex, setIsPlaying]);

    const nexradBusy = nexradLayerStatus.level === 'loading-sites' || nexradLayerStatus.level === 'loading-sweeps';
    const nexradMessage = nexradLayerStatus.level !== 'idle' ? nexradLayerStatus.message : null;
    const modelMessage = modelStatus.phase !== 'idle' && modelStatus.phase !== 'ready' ? modelStatus.message : null;

    // In a forecast hour, say which run is shown and that observation layers hold their last frame.
    const lastObserved = timelineForecast ? timestamps[timelineForecast.observedCount - 1] : undefined;
    // The volume tools need every elevation, which a TDWR does not publish: beside one they read the MRMS mosaic.
    const volumeStation = nexradStation && !isTdwrSite(nexradStation.siteId) ? nexradStation : null;
    const volume = useRadarVolume({
        windows,
        station: volumeStation,
        frameTimestamp: timestamps[currentIndex] ?? null,
        latestObserved: lastObserved ?? null,
        inForecast,
        busy: isPlaying || isBuffering,
    });
    const modelDataset = getDataset(layerState.modelId);
    const forecastBadge = inForecast && modelFrame
        ? `${modelDataset.shortLabel} ${String(runCycle(modelFrame.initMs)).padStart(2, '0')}z forecast ${stepLabel(modelFrame.minutes)}`
            + (lastObserved ? ` · radar shows last scan ${lastObserved.slice(9, 11)}:${lastObserved.slice(11, 13)}Z, dimmed` : '')
        : null;

    // Until the first radar frame has drawn, the map is a plain basemap; say that radar is on its way. Only the first
    // frame: later frame changes are the timeline's lamps' to show, and a pill on each would flicker.
    const radarLamps = timelineLamps.filter((lamp) => isMrmsProduct(lamp.id));
    const [radarDrawn, setRadarDrawn] = useState(false);
    if (!radarDrawn && radarLamps.some((lamp) => lamp.ready)) setRadarDrawn(true);
    const radarLoading = isConnected && !radarDrawn && radarLamps.length > 0;

    // Without EdgeWARN Core the map says so for as long as it runs on MRMS alone, and each step of getting the live
    // frames has its own message until the first frames are in.
    const coreNotice = connectionStatus === 'standalone' && coreAvailability ? CORE_AVAILABILITY_TEXT[coreAvailability] : null;
    const liveLoadingText = liveLoading === 'core' ? 'Connecting to EdgeWARN-Core…'
        : liveLoading === 'noaa' ? `${coreAvailability ? `${CORE_AVAILABILITY_TEXT[coreAvailability]}. ` : ''}Loading the latest scans…`
            : null;

    // Held through the retries, so the message does not flicker with each one.
    const alertsFailedText = nwsAlertsFailed ? nwsAlertsFailureText(nwsFeatures.length) : null;

    // One status line on phones. Offline comes first, since it explains a still map; then loading,
    // then the run shown in a forecast hour, as a sentence in local time.
    const validMs = inForecast ? timestampToMs(timestamps[currentIndex] ?? '') : null;
    const phoneStatus: StatusMessage | null = liveLoadingText ? { text: liveLoadingText, busy: true }
        : !isConnected && !loading
        ? {
            text: "Can't reach EdgeWARN. Radar and alerts are paused.",
            tone: 'error',
            action: { label: 'Try again', onClick: () => { void handleConnect(); } },
        }
        : !isConnected && loading ? { text: 'Connecting to EdgeWARN', busy: true }
            : radarLoading ? { text: 'Loading radar', busy: true }
            : alertsFailedText ? { text: alertsFailedText, tone: 'error' }
            : anyAlertsLoading ? { text: 'Loading alerts', busy: true }
                : nexradMessage ? { text: nexradMessage, busy: nexradBusy }
                    : nexradScanTrack && ['overdue', 'offline', 'error'].includes(nexradScanTrack.status.kind) ? { text: nexradScanTrack.status.text }
                    : modelMessage ? { text: modelMessage, busy: modelStatus.phase === 'loading' }
                        : inForecast && modelFrame && validMs !== null
                            ? { text: `${modelDataset.shortLabel} ${String(runCycle(modelFrame.initMs)).padStart(2, '0')}z forecast, valid ${localValidTime(validMs)}` }
                            : coreNotice ? { text: `${coreNotice}. Showing NOAA data only.` }
                            : null;

    const modelsPanel = (layout: 'window' | 'phone') => (
        <ModelsPanel
            layerState={layerState}
            runs={modelRuns}
            frame={modelFrame}
            status={modelStatus}
            colormaps={colormaps}
            tempUnit={settings.tempUnit}
            windSpeedUnit={settings.windSpeedUnit}
            layout={layout}
            disabledReason={archive ? LIVE_ONLY_REASON : null}
        />
    );

    const tools = (
        <>
            <LocationTool map={mapInstance} />
            <StormPathTool map={mapInstance} />
            <DistanceTool map={mapInstance} />
            <CircleTool map={mapInstance} />
            {!isPhone && <RadarVolumeTools map={mapInstance} volume={volume} stationVolumes={volumeStation ? volumeStation.volumes.length : null} />}
        </>
    );

    const windProfile = nexradStation && nexradCardState ? {
        siteId: nexradStation.siteId, volumes: nexradStation.volumes, shownVolumeId: nexradCardState.selection.timestamp, stormMotion: layerState.nexradStormMotion,
    } : null;
    const layerMemory = useFamilyMemory();
    const layerCount = countActiveLayers({ layerState, activeLayers }, isGoesLayerId);
    const windowDefinitions: FloatingWindowDefinition[] = [
        {
            id: 'layers',
            label: 'Map layers',
            title: 'Map layers',
            subtitle: layerCount > 0 ? `${layerCount} on` : undefined,
            icon: <Layers aria-hidden="true" />,
            children: (
                <LayerPicker
                    layerState={layerState}
                    products={products}
                    activeLayers={activeLayers}
                    onLayerToggle={toggleLayer}
                    onOpacityChange={changeOpacity}
                    nwsAlertsLoading={anyAlertsLoading}
                    memory={layerMemory}
                    onOpenModels={() => windows.open('models')}
                    archive={archive !== null}
                    coreOff={coreNotice !== null}
                />
            ),
        },
        {
            id: 'models',
            label: 'Models',
            title: '',
            subtitle: archive ? LIVE_ONLY_REASON : (
                <ModelPicker
                    inline
                    model={layerState.modelId}
                    product={layerState.modelProduct}
                    cycle={modelRuns.selected ? new Date(modelRuns.selected.initMs).getUTCHours() : undefined}
                    onChange={layerState.setModelId}
                    onProductChange={layerState.setModelProduct}
                />
            ),
            icon: <CloudSun aria-hidden="true" />,
            actions: archive ? undefined : (
                <ModelRunPicker
                    runs={modelRuns}
                    run={layerState.modelRuns[layerState.modelId] ?? 'latest'}
                    model={layerState.modelId}
                    onChange={layerState.setModelRun}
                />
            ),
            children: modelsPanel('window'),
        },
        {
            id: 'alerts',
            label: 'Active alerts',
            title: 'Active alerts',
            subtitle: (anyAlertsLoading || nwsAlertsFailed) && nwsFeatures.length === 0 ? undefined : `${nwsFeatures.length} active`,
            icon: <AlertTriangle aria-hidden="true" />,
            children: (
                <AlertListPanel
                    bare
                    alerts={nwsFeatures}
                    onAlertClick={handleAlertClick}
                    onAlertHover={handleAlertHover}
                    selectedAlertId={selectedAlertId}
                    isLoading={anyAlertsLoading}
                    loadFailed={nwsAlertsFailed}
                    selectedSeverity={filterSeverity}
                    onSeverityChange={setFilterSeverity}
                    selectedEventType={filterEventType}
                    onEventTypeChange={setFilterEventType}
                />
            ),
        },
        {
            id: 'connection',
            label: 'Connection',
            title: 'Connection',
            icon: <Wifi aria-hidden="true" />,
            children: (
                <ConnectionSettingsPanel
                    key={`panel-${apiUrl}`}
                    bare
                    currentApiUrl={apiUrl}
                    isConnected={isConnected}
                    connectionStatus={connectionStatus}
                    coreAvailability={coreAvailability}
                    degradedReasons={degradedReasons}
                    onConnect={handleConnect}
                    loading={loading}
                    error={error}
                />
            ),
        },
        radarVolumeWindow(volume, colormaps),
        ...(cellWindow ? [stormCellWindow(cellWindow)] : []),
        ...(windProfile ? [windProfileWindow(windProfile)] : []),
        ...(split ? [split.window] : []),
    ];

    // Same filtered list as the Active alerts window, so the rail badge and the window agree.
    const railAlerts = useMemo(
        () => summarizeRailAlerts(filterNwsAlerts(nwsFeatures, filterSeverity, filterEventType)),
        [nwsFeatures, filterSeverity, filterEventType],
    );
    const railIsOpen = (item: RailItem) => (item === 'settings' ? isSettingsOpen : item === 'split' ? split !== null : windows.isOpen(item));
    const railToggle = (item: RailItem) => (item === 'settings' ? onToggleSettings() : item === 'split' ? onToggleSplit() : onToggleWindow(item));

    // The first-visit tour waits for the map and the launch intro, and is desktop only.
    const tour = useMapTour({
        enabled: !isPhone && mapInstance !== null && (!shouldRunLaunchIntro || isLaunchIntroReady),
        windows,
        splitOpen: split !== null,
        toggleSplit: onToggleSplit,
    });

    // What the Settings window reads and runs that is the map's, not a setting.
    const settingsEnv: SettingsEnv = {
        location: { manual: isManualLocation, name: manualLocationName, status: locationStatus, onUseGps: onUseGpsLocation },
        dismissedCount: dismissedAlertCount,
        onRestoreDismissed: onRestoreDismissedAlerts,
        currentView: () => window.location.search.replace(/^\?/, ''),
        // The tour walks the rail tools from a clean map; it runs once Settings has closed.
        onReplayTour: isPhone ? undefined : tour.replay,
        connection: { apiUrl, status: connectionStatus, error, connect: (url) => { void handleConnect(url); } },
        colormaps,
    };

    return (
        <div className="ew-map-shell">
            {!isPhone && (
            <div
                className={[
                    sidebarStyles.shell,
                    shouldRunLaunchIntro ? 'ew-map-launch-transition__rail' : '',
                    shouldRunLaunchIntro && isLaunchIntroReady ? 'ew-map-launch-transition__rail--ready' : '',
                ].join(' ')}
            >
                <SideRail
                    isOpen={railIsOpen}
                    onToggle={railToggle}
                    connectionStatus={connectionStatus}
                    alertCount={railAlerts.count}
                    alertWorstEvent={railAlerts.worstEvent}
                    alertWorstSeverity={railAlerts.worstSeverity}
                />
            </div>
            )}

            <SettingsDialog open={isSettingsOpen} onClose={onCloseSettings} phone={isPhone} catalog={MAP_CATALOG} env={settingsEnv} />

            <div
                id="map-container-inner"
                className={[
                    'flex flex-col flex-1 relative overflow-hidden min-w-0 ew-map-main',
                    shouldRunLaunchIntro ? 'ew-map-launch-transition__content' : '',
                    shouldRunLaunchIntro && isLaunchIntroReady ? 'ew-map-launch-transition__content--ready' : '',
                ].join(' ')}
            >
                <div className={`flex-1 relative ${split ? splitStyles.splitOn : ''}`}>
                    {/* The main map's container keeps its place in the tree, so opening the split never remounts it. */}
                    <div className={split ? splitStyles.grid : splitStyles.single}>
                        <div className={splitStyles.pane}>
                            <div ref={mapContainerRef} className="h-full w-full z-0 isolate pointer-events-auto" />
                            {split?.left}
                        </div>
                        {split?.divider}
                        {split?.right}
                    </div>

                    {archive === null && layerState.showTropicalCyclones && <TropicalCycloneLegend status={cycloneStatus} />}

                    {!isPhone && (
                        <>
                        <div
                            className={`absolute top-16 left-1/2 -translate-x-1/2 z-[500] pointer-events-none transition duration-200 ease-out motion-reduce:translate-y-0 ${anyAlertsLoading && !alertsFailedText && !liveLoadingText ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
                                }`}
                        >
                            <div className="ew-map-loading-pill">
                                <svg className="animate-spin h-4 w-4 text-amber-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                </svg>
                                <span className="ew-map-loading-pill__label">Loading Alerts...</span>
                            </div>
                        </div>

                        {liveLoadingText && (
                            <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[500] pointer-events-none" role="status">
                                <div className="ew-map-loading-pill">
                                    <LoaderCircle className="animate-spin motion-reduce:animate-none h-4 w-4 text-cyan-400" aria-hidden="true" />
                                    <span className="ew-map-loading-pill__label">{liveLoadingText}</span>
                                </div>
                            </div>
                        )}

                        {radarLoading && !anyAlertsLoading && !liveLoadingText && (
                            <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[500] pointer-events-none" role="status">
                                <div className="ew-map-loading-pill">
                                    <LoaderCircle className="animate-spin motion-reduce:animate-none h-4 w-4 text-cyan-400" aria-hidden="true" />
                                    <span className="ew-map-loading-pill__label">Loading radar…</span>
                                </div>
                            </div>
                        )}

                        {alertsFailedText && !liveLoadingText && !(radarLoading && !anyAlertsLoading) && (
                            // The forecast badge holds the first slot for as long as a forecast hour is on screen.
                            <div className={`absolute ${forecastBadge ? 'top-52' : 'top-16'} left-1/2 -translate-x-1/2 z-[500] pointer-events-none`} role="status">
                                <div className="ew-map-loading-pill">
                                    <AlertTriangle className="h-4 w-4 text-rose-300" aria-hidden="true" />
                                    <span className="ew-map-loading-pill__label">{alertsFailedText}</span>
                                </div>
                            </div>
                        )}

                        {forecastBadge && (
                                <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[500] pointer-events-none">
                                    <div className="ew-map-loading-pill ew-map-forecast-badge">
                                        <span className="ew-map-forecast-badge__dot" aria-hidden="true" />
                                        <span className="ew-map-loading-pill__label">{forecastBadge}</span>
                                    </div>
                                </div>
                        )}

                        {modelMessage && (
                            <div className="absolute top-28 left-1/2 -translate-x-1/2 z-[500] pointer-events-none">
                                <div className="ew-map-loading-pill">
                                    {modelStatus.phase === 'loading' && (
                                        <svg className="animate-spin h-4 w-4 text-violet-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                        </svg>
                                    )}
                                    <span className="ew-map-loading-pill__label">{modelMessage}</span>
                                </div>
                            </div>
                        )}

                        {nexradLayerStatus.level !== 'idle' && nexradLayerStatus.message && (
                            <div className="absolute top-40 left-1/2 -translate-x-1/2 z-[500] pointer-events-none">
                                <div className="ew-map-loading-pill">
                                    {(nexradLayerStatus.level === 'loading-sites' || nexradLayerStatus.level === 'loading-sweeps') && (
                                        <svg className="animate-spin h-4 w-4 text-cyan-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                        </svg>
                                    )}
                                    <span className="ew-map-loading-pill__label">{nexradLayerStatus.message}</span>
                                </div>
                            </div>
                        )}
                        </>
                    )}

                    {!isPhone && (
                        <TopBar
                            isConnected={isConnected}
                            isFlashing={isFlashing}
                            map={mapInstance}
                            coreNotice={coreNotice}
                        />
                    )}

                    {!isPhone && <MapToolbar layout="rail">{tools}</MapToolbar>}

                    {!isPhone && <FloatingWindowLayer windows={windows} definitions={windowDefinitions} />}
                    {!isPhone && helpOpen && (
                        <ShortcutOverlay
                            onClose={() => setHelpOpen(false)}
                            reasons={unavailableReasons(isVolumeSupported(), mapShortcutAvailability({
                                isPhone,
                                connected: isConnected,
                                playing: isPlaying,
                                buffering: isBuffering,
                                stationVolumes: volumeStation ? volumeStation.volumes.length : null,
                            }))}
                            phone={isPhone}
                        />
                    )}
                    {!isPhone && <MapTour tour={tour} />}

                    {settings.showTooltip && (
                        <ColormapTooltip
                            map={mapInstance}
                            visibleLayers={visibleLayerData}
                            rawValueResolver={getRawValueAt}
                            modelValueResolver={getModelValueAt}
                            nexradValueResolver={getNexradValueAt}
                        />
                    )}

                    {!isPhone && (
                        <NexradStationCard
                            cardState={nexradCardState}
                            aboveScaleStrip={!isConnected}
                            windProfileOpen={windows.isOpen('profile')}
                            onToggleWindProfile={() => windows.toggle('profile')}
                            receivingText={nexradScanTrack && ['overdue', 'offline', 'error'].includes(nexradScanTrack.status.kind) ? nexradScanTrack.status.text : null}
                            announcement={nexradScanTrack ? receivingAnnouncement(nexradScanTrack.status) : ''}
                        />
                    )}
                    {isPhone && nexradScanTrack && <LiveAnnouncer text={receivingAnnouncement(nexradScanTrack.status)} />}

                    {mapClickPicker && mapClickPickerAnchor && (
                        <MapClickContentPicker
                            docked={isPhone}
                            items={mapClickPicker.items}
                            onSelectedAlertChange={onSelectedAlertChange}
                            onAlertHover={handleAlertHover}
                            onClose={closeMapClickPicker}
                            onSelectCell={(item) => {
                                if (item.cell) handleCellClick(item.cell);
                                closeMapClickPicker();
                            }}
                            anchor={mapClickPickerAnchor}
                            apiRef={apiRef}
                        />
                    )}

                    {isPhone && (
                        <MobileMapChrome
                            status={phoneStatus}
                            station={nexradCardState}
                            windProfile={windProfile}
                            locationAlerts={settings.enableLocationAlerts ? activeLocationAlerts : []}
                            onOpenAlert={(alert) => onShowAlert(alert.feature)}
                            tools={<MapToolbar layout="chips">{tools}</MapToolbar>}
                            onOpenMenu={() => setIsMobileDrawerOpen(true)}
                            bar={{
                                timestamps,
                                forecast: timelineForecast,
                                scanTrack: nexradScanTrack,
                                lastIndex: lastPlayableIndex,
                                currentIndex,
                                isPlaying,
                                isBuffering,
                                framesReady,
                                frameStatus,
                                connected: isConnected,
                                onSeek: seek,
                                onTogglePlay: togglePlay,
                                colormap: activeColormap,
                                archiveHours: archive?.hours ?? null,
                                archiveLoading,
                                onOpenArchive: () => { onMobilePanelChange('archive'); setIsMobileDrawerOpen(true); },
                                onGoLive,
                            }}
                            sheet={(
                                <MapSheet
                                    open={isMobileDrawerOpen}
                                    panel={mobilePanel}
                                    onPanelChange={onMobilePanelChange}
                                    onClose={() => setIsMobileDrawerOpen(false)}
                                    onOpenSettings={() => { setIsMobileDrawerOpen(false); onToggleSettings(); }}
                                    connectionAlert={!isConnected && !loading}
                                >
                                    {mobilePanel === 'layers' && (
                                        <PhoneLayerPicker
                                            layerState={layerState}
                                            products={products}
                                            activeLayers={activeLayers}
                                            onLayerToggle={toggleLayer}
                                            onOpacityChange={changeOpacity}
                                            nwsAlertsLoading={anyAlertsLoading}
                                            memory={layerMemory}
                                            onOpenModels={() => onMobilePanelChange('models')}
                                            archive={archive !== null}
                                            coreOff={coreNotice !== null}
                                        />
                                    )}
                                    {mobilePanel === 'models' && modelsPanel('phone')}
                                    {mobilePanel === 'alerts' && (
                                        <AlertListPanel
                                            alerts={nwsFeatures}
                                            onAlertClick={onShowAlert}
                                            onAlertHover={handleAlertHover}
                                            selectedAlertId={selectedAlertId}
                                            isLoading={anyAlertsLoading}
                                            loadFailed={nwsAlertsFailed}
                                            selectedSeverity={filterSeverity}
                                            onSeverityChange={setFilterSeverity}
                                            selectedEventType={filterEventType}
                                            onEventTypeChange={setFilterEventType}
                                            bare
                                            compact
                                        />
                                    )}
                                    {mobilePanel === 'archive' && (
                                        <ArchivePicker
                                            variant="panel"
                                            span={archive}
                                            onShow={(span) => { setIsMobileDrawerOpen(false); onShowArchive(span); }}
                                        />
                                    )}
                                </MapSheet>
                            )}
                        />
                    )}
                </div>

                {!isPhone && (
                <div>
                        <TimelineBar
                            scanTrack={nexradScanTrack}
                            timestamps={timestamps}
                            forecast={timelineForecast}
                            currentIndex={currentIndex}
                            isPlaying={isPlaying}
                            isBuffering={isBuffering}
                            framesReady={framesReady}
                            onStepForward={stepForward}
                            stepQueued={stepQueued}
                            onSeek={seek}
                            onTogglePlay={togglePlay}
                            frameStatus={frameStatus}
                            lamps={timelineLamps}
                            colormap={activeColormap}
                            availableColormaps={availableColormaps}
                            colormapIndex={availableColormaps.length > 0 ? colormapIndex % availableColormaps.length : 0}
                            onColormapSelect={setColormapIndex}
                            error={error}
                            notice={cursorNotice}
                            showLegend={isConnected}
                            modeContext={{
                                connected: isConnected,
                                modelLabel: modelDataset.shortLabel,
                                stationId: nexradStation?.siteId ?? null,
                                // Without Core every alert follows the frame (Warning Replay), so a snapshot note says nothing new.
                                alertsSnapshot: coreNotice ? null : alertHistoricalTimestamp,
                                archiveHours: archive?.hours ?? null,
                                archiveLoading,
                            }}
                            archive={archive}
                            onShowArchive={onShowArchive}
                            onGoLive={onGoLive}
                        />
                </div>
                )}
                {!isConnected && !isPhone && (
                    <div>
                        <ColormapLegend
                            colormap={activeColormap}
                            availableColormaps={availableColormaps}
                            selectedIndex={availableColormaps.length > 0 ? colormapIndex % availableColormaps.length : 0}
                            onSelect={setColormapIndex}
                            hasPlayback={hasPlayback}
                        />
                    </div>
                )}
            </div>

            {settings.enableLocationAlerts && activeLocationAlerts.length > 0 && (
                <LocationAlertPopup
                    alerts={activeLocationAlerts}
                    onDismiss={handleDismissAlert}
                    audioEnabled={settings.enableAlertSounds}
                    onAudioChange={(enabled) => updateSetting('enableAlertSounds', enabled)}
                    tone={settings.alertTone}
                    volume={settings.alertVolume}
                    isLocationManual={isManualLocation}
                    manualLocationName={manualLocationName}
                    apiRef={apiRef}
                />
            )}

            <div id="locator-map-container" className="hidden"></div>
        </div>
    );
}
