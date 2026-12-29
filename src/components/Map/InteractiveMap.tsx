'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { useSearchParams } from 'next/navigation';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Cell, LayerState, NWSAlertFeature } from '@/types';
import { getFeatureAlertCacheKey } from '@edgewarn/web-utils/alerts';
import { useMapContext } from './context/MapContext';
import { getSettings, radarOpacityDefault, useSettings } from '@/hooks/useSettings';
import type { AppSettings } from '@/hooks/useSettings';
import { useLayerState } from '@/hooks/useLayerState';
import { MapLayout } from './MapLayout';
import type { SheetPanel } from './ui/mobile/MapSheet';
import { useFloatingWindows, type FloatingWindowId } from './ui/floating';
import { useModelRuns } from './hooks/useModelRuns';
import { buildForecastHours, formatSlotTime } from './ui/timeline/slots';
import { getModelField, modelHasField, modelHasIsobars } from '@edgewarn/web-utils/models';
import { forecastDwellMultiplier } from '@/config/models';
import { NWS_HISTORICAL_AFTER_MS } from '@/config/alerts';
import { getDataset } from '@edgewarn/web-utils/models';
import { useMapUrlSync } from './url/useMapUrlSync';
import type { MapUrlArchive } from './url/mapUrlState';
import { archiveWindow, parseArchiveCenter, type ArchiveSpan } from './archive/archiveModel';
import { archiveLayerView } from './archive/liveOnly';
import { coreOffLayerView } from './layers/coreOnly';
import { liveClockFor } from './layers/liveClock';
import { activeStepList, runCycle } from '@edgewarn/web-utils/models';
import { msToTimestamp, timestampToMs } from '@edgewarn/web-utils/time';
import {
    HOME_TO_MAP_INTRO_DURATION_MS,
    consumeHomeToMapTransition,
} from '@/utils/navigation/mapLaunchTransition';
import { useMapLibreMapInstance } from './maplibre/useMapLibreMapInstance';
import { useVisibleLayerOrder } from './hooks/useVisibleLayerOrder';
import { useGoesActiveLayerSync } from './hooks/useGoesActiveLayerSync';
import { useGoesSectorStatus } from './hooks/useGoesSectorStatus';
import { useMapLibreWeatherLayers } from './maplibre/useMapLibreWeatherLayers';
import { useStormCellData } from './hooks/useStormCellData';
import { useFrameLoadLog, useTimelineFrameStatus } from './hooks/useTimelineFrameStatus';
import { useNexradVolumes } from './hooks/useNexradVolumes';
import { useColorTableColormaps } from './hooks/useColorTables';
import { isFrameReadyForPlayback, useNexradFrameLog } from './hooks/useNexradFrameLog';
import { receivingState, type ReceivingState } from '@edgewarn/web-utils/nexrad/feed';
import type { NexradRadarBridge } from './maplibre/useNexradMapLibreLayer';
import { nexradBudgetsForDevice } from './layers/nexrad/nexradPipelineSingleton';
import { buildTimelineModel, edgewarnIndexFor, followsNewestFrame, indexAtOrBefore, missingIndices, nearestIndexByTime } from './ui/timeline/timelineModel';
import type { NexradScanTrack } from './ui/timeline/TimelineBar';
import { formatAngle } from '@edgewarn/web-utils/nexrad';
import { nexradDerivationOf, nexradMomentOf } from './layers/nexrad/nexradProducts';
import { frameMoment, preferLevelTwo } from '@/utils/nexrad/velocity';
import { isTdwrSite } from '@/utils/nexrad/tdwr';
import { tdwrVcps } from '@/utils/nexrad/tdwrVolumes';
import { buildScans, newestScans, playableScans, scanKeyOf } from '@/utils/nexrad/scans';
import { useShortcuts } from './keyboard/useShortcuts';
import { EDGEWARN_MAX_FRAME_GAP_MS } from '@/utils/helpers/timelineGaps';
import { useMapTimelineControls } from './hooks/useMapTimelineControls';
import { useMapClickContentRegistry } from './hooks/useMapClickContentRegistry';
import { useMapLibreClickPicker } from './maplibre/useMapLibreClickPicker';
import { alertMapClickItem, type MapClickItem } from './utils/mapClickContent';
import { useLocationAlertState } from './hooks/useLocationAlertState';
import { useMapColormaps } from './hooks/useMapColormaps';
import { isGoesProduct } from './utils/colormapResolution';
import { isGoesCompositeId } from '@edgewarn/web-utils/goes';
import { normalizeCellBbox, getStormcastData, getNumberProperty } from './utils/stormCells';
import { getCellSeverityStyle } from '@/utils/helpers/styling';
import { parseSnapshotTimestampMs } from '@/components/Dashboard/utils/stormProb';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { MAP_COMPACT_QUERY } from './breakpoints';
import { useCellHistory } from './hooks/useCellHistory';
import type { CellWindowInput } from './ui/cell';
import { trackEvent } from '@/utils/analytics';
import { DEFAULT_PRODUCT } from './constants';
import { isMrmsProduct } from './layers/mrms/mrmsSource';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { pointInGeometry } from '@edgewarn/web-utils/geo';
import { resolveProductColormap } from './utils/colormapResolution';
import type { ModelFrameSource } from './hooks/useTimelineFrameStatus';
import type { SplitLayoutSlots } from './MapLayout';
import {
    mainLayer, mainRasters, splitReading, SplitCursor, SplitDivider, SplitLayersPanel, SplitPane, SplitStrip,
    useSplitCatalog, useSplitView, useSyncedCameras, type SplitLayerChoice,
} from './ui/split';
import { useFamilyMemory } from '../UI/Panels/layerPicker/useFamilyMemory';
import { Columns2 } from 'lucide-react';
import { prefersReducedMotion } from '@/utils/helpers/dom';
import { reliefScaleOf } from './layers/models/modelRelief';
import { useReliefCamera } from './maplibre/useReliefCamera';

/** What a split that opens empty puts on the right: MRMS reflectivity, else GOES clean IR. */
const SPLIT_PREFERRED: readonly SplitLayerChoice[] = [
    { kind: 'mrms', id: DEFAULT_PRODUCT },
    { kind: 'goes', id: 'GOES_ABI_C13_BrightnessTemp' },
];

/** How long the "Moved to" notice stays on the timeline bar. */
const CURSOR_NOTICE_MS = 4000;
/** The alert zoom takes 1.5 s; past this the alert's text opens even if no moveend came. */
const ALERT_FLY_FALLBACK_MS = 1800;
/** A station in an archive window: nothing is arriving, so the Receiving card and chip say nothing is late. */
const ARCHIVE_RECEIVING: ReceivingState = { kind: 'idle', text: 'Archive', fraction: null, angle: null };

export default function InteractiveMap() {
    const searchParams = useSearchParams();
    const alertIdParam = searchParams.get('alertId') ?? searchParams.get('id');
    const { settings, updateSetting } = useSettings();

    const [filterSeverity, setFilterSeverity] = useState('All');
    const [filterEventType, setFilterEventType] = useState('All');
    const [isPlaying, setIsPlaying] = useState(false);
    // Play loads every frame first; playback starts once they are all in.
    const [isBuffering, setIsBuffering] = useState(false);
    const preloadFrames = isBuffering || isPlaying;
    // The frame each radar layer is drawing, so playback steps only once it is on screen.
    const [shownFrames, setShownFrames] = useState<Record<string, string | null>>({});
    const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
    const [highlightedAlertId, setHighlightedAlertId] = useState<string | null>(null);
    const [alertToZoom, setAlertToZoom] = useState<string | null>(() => alertIdParam);
    // Desktop: layers, alerts and connection float over the map and can be open together; Settings stays docked.
    const windows = useFloatingWindows(alertIdParam ? ['alerts'] : []);
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    // Phones: the panels sheet. It reopens on the last panel used; the first open is Layers.
    const [mobilePanel, setMobilePanel] = useState<SheetPanel>(() => (alertIdParam ? 'alerts' : 'layers'));
    const [focusedCellId, setFocusedCellId] = useState<string | number | null>(null);
    const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
    const [radarReadyProducts, setRadarReadyProducts] = useState<string[]>([]);
    const [shouldRunLaunchIntro, setShouldRunLaunchIntro] = useState(() => {
        return consumeHomeToMapTransition() && !prefersReducedMotion();
    });
    const [isLaunchIntroReady, setIsLaunchIntroReady] = useState(false);

    const {
        apiUrl,
        isConnected,
        connectionStatus,
        degradedReasons,
        loading,
        error,
        coreAvailability,
        liveLoading,
        fetchLiveFrames,
        setLiveClock,
        apiRef,
        timestamps,
        setTimestamps,
        products,
        activeLayers,
        setActiveLayers,
        productTimestamps,
        setProductTimestamps,
        colormaps: bundledColormaps,
        currentIndex,
        setCurrentIndex,
        isFlashing,
        setIsFlashing,
        handleConnect,
        setServiceWarning,
        archive,
        enterArchive,
        exitArchive,
    } = useMapContext();
    const colormaps = useColorTableColormaps(bundledColormaps);
    // Without EdgeWARN Core the map runs on the latest scans of the product it shows (`standalone`); in archive mode
    // every archived source is read straight from NOAA and IEM. The bar plays in both.
    const standalone = connectionStatus === 'standalone';
    const timelineOnline = isConnected || archive !== null || standalone;
    // EdgeWARN's own data (storm cells, its alert feed) is live only.
    const edgewarnLive = isConnected && archive === null;

    const layers = useLayerState();
    // What the map draws: in archive mode the live-only layers are off and alerts come from the IEM archive (the picker keeps `layers`).
    // Without Core the layers that need it are off and alerts come from IEM too.
    const mapLayers = useMemo(
        () => (archive ? archiveLayerView(layers) : standalone ? coreOffLayerView(layers) : layers),
        [archive, standalone, layers],
    );
    // Without Core the frames are the scans of the MRMS or GOES product on the map, so it has a scan at every frame.
    const liveClock = useMemo(() => liveClockFor(activeLayers, layers.goesSatellite, layers.goesSector), [activeLayers, layers.goesSatellite, layers.goesSector]);
    useEffect(() => { setLiveClock(liveClock); }, [liveClock, setLiveClock]);
    // Radar mode: a NEXRAD or TDWR station is open, MRMS radar is off, and the bar counts volumes instead of 2-minute slots.
    const radarMode = layers.radarSource === 'nexrad';
    const nexradBudget = useMemo(() => nexradBudgetsForDevice(), []);
    // Archive mode: the station's volumes in the window, listed once, with no live chunks.
    const nexradWindow = useMemo(() => (archive ? archiveWindow(archive, Date.now()) : null), [archive]);
    const nexradVolumes = useNexradVolumes(radarMode ? layers.nexradSiteId : null, nexradBudget.volumes, isPlaying || isBuffering, nexradWindow);
    const nexradMoment = nexradMomentOf(layers.nexradProduct);
    const nexradDerivation = nexradDerivationOf(layers.nexradProduct, layers.nexradDealias);
    // With dealiasing off, velocity comes from Level II wherever it can: Level III velocity is already dealiased.
    const nexradRaw = nexradMoment === 'VEL' && !nexradDerivation;
    const nexradSourceVolumes = useMemo(
        () => (nexradRaw ? preferLevelTwo(nexradVolumes.volumes) : nexradVolumes.volumes), [nexradRaw, nexradVolumes.volumes],
    );
    // Products drawn from the same frames share a scope, so switching between them keeps the loaded loop.
    const nexradScope = radarMode && layers.nexradSiteId
        ? `${layers.nexradSiteId}|${frameMoment(nexradMoment, nexradDerivation)}|${layers.nexradAngle.toFixed(2)}` : null;
    const nexradLog = useNexradFrameLog(nexradScope);
    // A TDWR's elevations come with its listing; a WSR-88D's are read volume by volume.
    const tdwrOpen = isTdwrSite(layers.nexradSiteId);
    const nexradVcps = useMemo(() => (tdwrOpen ? tdwrVcps(nexradVolumes.volumes) : nexradLog.log.vcps), [tdwrOpen, nexradVolumes.volumes, nexradLog.log.vcps]);
    const isPhone = useMediaQuery(MAP_COMPACT_QUERY);

    // Split view (desktop): the main map keeps all its layers; the right map shows one raster of its own.
    const splitRasters = useMemo(() => mainRasters({
        activeModelField: mapLayers.activeModelField,
        activeGoesProductId: mapLayers.activeGoesProductId,
        activeLayers,
        isMrmsProduct,
    }), [mapLayers.activeModelField, mapLayers.activeGoesProductId, activeLayers]);
    const { activeModelField, activeGoesProductId, setActiveModelField, setActiveGoesProductId } = mapLayers;
    const splitSetMain = useMemo(() => ({
        mrms: (id: string | null) => {
            if (radarMode && id) return;
            setActiveLayers((previous) => {
                const next = Object.fromEntries(Object.entries(previous).map(([key, state]) => [key, isMrmsProduct(key) ? { ...state, visible: key === id } : state]));
                if (id && !next[id]) next[id] = { visible: true, opacity: radarOpacityDefault() };
                return next;
            });
        },
        goes: (id: string | null) => { if (id !== activeGoesProductId) setActiveGoesProductId(id); },
        model: (id: string | null) => { if (archive === null && id !== activeModelField) setActiveModelField(id); },
    }), [archive, radarMode, setActiveLayers, activeGoesProductId, setActiveGoesProductId, activeModelField, setActiveModelField]);
    const split = useSplitView({ enabled: !isPhone, rasters: splitRasters, radarMode, preferred: SPLIT_PREFERRED, setMain: splitSetMain });
    const rawSplitRight = split.right;
    const splitRight = archive !== null && rawSplitRight?.kind === 'model' ? null : rawSplitRight;
    const { setRight: setSplitRight } = split;
    // A model field the dataset picked in the Models window doesn't offer leaves the right map empty;
    // archive mode never keeps a model field on the right map.
    useEffect(() => {
        if (rawSplitRight?.kind !== 'model') return;
        if (archive !== null || !modelHasField(rawSplitRight.id, layers.modelId, layers.modelProduct)) setSplitRight(null);
    }, [archive, rawSplitRight, layers.modelId, layers.modelProduct, setSplitRight]);
    const [splitMap, setSplitMap] = useState<MapLibreMap | null>(null);
    const [splitShownFrames, setSplitShownFrames] = useState<Record<string, string | null>>({});
    const [splitModelSource, setSplitModelSource] = useState<ModelFrameSource | null>(null);

    const modelDataset = getDataset(layers.modelId);
    const activeModelDef = getModelField(mapLayers.activeModelField);
    // The isobars are model data too, so they need the run list and forecast hours without a field,
    // and so does a model field on the split view's right map.
    const modelOn = archive === null && (
        activeModelDef !== null
        || (mapLayers.showModelIsobars && modelHasIsobars(layers.modelId))
        || splitRight?.kind === 'model'
    );
    // Runs are also listed as soon as the Models window opens, so the run list is ready before a field is picked.
    const modelsOpen = archive === null && (windows.isOpen('models') || windows.isOpen('compare') || mobilePanel === 'models');
    const modelRuns = useModelRuns({
        enabled: modelOn || modelsOpen, model: layers.modelId, run: layers.modelRuns[layers.modelId] ?? 'latest',
    });

    // The timeline is the observed frames, then (while a model field is on) the selected run's
    // forecast hours after the newest observed frame. `currentIndex` indexes the whole timeline.
    // The Receiving card and the scans still to come age with the clock, without any new data arriving.
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!radarMode) return;
        const interval = setInterval(() => setNow(Date.now()), 15_000);
        return () => clearInterval(interval);
    }, [radarMode]);
    // Radar mode: the timeline is the scans of the chosen elevation, each at its own time (SAILS repeats included).
    const nexradScans = useMemo(() => (radarMode ? newestScans(buildScans({
        volumes: nexradSourceVolumes, vcps: nexradVcps, times: nexradLog.log.times, moment: nexradMoment,
        angle: layers.nexradAngle, receiving: nexradLog.log.receiving, nowMs: now,
    }), nexradBudget.scans) : []), [radarMode, nexradSourceVolumes, nexradVcps, nexradLog.log.times, nexradLog.log.receiving, nexradMoment, layers.nexradAngle, now, nexradBudget.scans]);
    const playableNexradScans = useMemo(() => playableScans(nexradScans), [nexradScans]);
    const scanTimes = useMemo(() => playableNexradScans.map((s) => s.time), [playableNexradScans]);
    const radarTimeline = useMemo(
        () => buildTimelineModel({ radarMode, edgewarn: timestamps, scanTimes, forecastTimestamps: [] }),
        [radarMode, timestamps, scanTimes],
    );
    const observedList = radarTimeline.observed;
    const timelineMode = radarTimeline.mode;
    const observedCount = observedList.length;
    const observedEndMs = observedCount > 0 ? timestampToMs(observedList[observedCount - 1]) : null;
    // The slots follow what is on: a field published less often than the run (NBM thins out by field) offers
    // only its own steps, and with the isobars or a right-map field on as well, the union of them.
    const splitRightModelId = splitRight?.kind === 'model' ? splitRight.id : null;
    const forecastHours = useMemo(() => {
        if (!modelOn || observedEndMs === null) return [];
        const selected = modelRuns.selected;
        const cycle = selected ? runCycle(selected.initMs) : 0;
        const onFields = [
            ...(activeModelDef ? [activeModelDef.id] : []),
            ...(mapLayers.showModelIsobars && modelDataset.isobars ? [modelDataset.isobars.fieldId] : []),
            ...(splitRightModelId ? [splitRightModelId] : []),
        ];
        return buildForecastHours(
            selected ? { ...selected, stepMinutes: modelDataset.stepMinutes, steps: modelDataset.stepsFor(cycle) } : null,
            observedEndMs,
            modelDataset.fileIndexOf,
            activeStepList(modelDataset, cycle, onFields),
        );
    }, [modelOn, modelDataset, modelRuns.selected, observedEndMs, activeModelDef, mapLayers.showModelIsobars, splitRightModelId]);
    const timelineTimestamps = useMemo(
        () => (forecastHours.length ? [...observedList, ...forecastHours.map((hour) => msToTimestamp(hour.time))] : observedList),
        [observedList, forecastHours],
    );
    const timelineForecast = useMemo(
        () => (forecastHours.length ? { observedCount, hours: forecastHours } : null),
        [forecastHours, observedCount],
    );
    const lastPlayableIndex = forecastHours.reduce((last, hour, k) => (hour.published ? observedCount + k : last), observedCount - 1);
    // A step after a longer gap than the model's usual one is held in proportion (capped).
    const forecastDwellAt = useCallback((index: number) => {
        const hour = forecastHours[index - observedCount];
        return forecastDwellMultiplier(modelDataset.stepMinutes, hour ? hour.span * modelDataset.stepMinutes : undefined);
    }, [forecastHours, observedCount, modelDataset.stepMinutes]);
    // Observation layers hold the newest observed frame through forecast hours.
    const observedIndex = Math.min(currentIndex, Math.max(0, observedCount - 1));
    const inForecast = observedCount > 0 && currentIndex >= observedCount;
    const currentTimestamp = observedList[observedIndex] || null;
    // Alerts follow the timeline only on a frame well behind the newest one; near NOW they show the latest.
    // An archive frame is always behind it.
    const currentMs = currentTimestamp ? timestampToMs(currentTimestamp) : null;
    const alertHistoricalTimestamp = currentMs !== null && observedEndMs !== null
        && (archive !== null || standalone || observedEndMs - currentMs > NWS_HISTORICAL_AFTER_MS) ? currentTimestamp : null;
    const modelTimestamp = timelineTimestamps[currentIndex] || null;
    // Storm cells go with the nearest EdgeWARN frame; in radar mode a step with none nearby shows no cells (-1).
    const cellIndex = timelineMode === 'scans'
        ? edgewarnIndexFor(currentTimestamp, timestamps, EDGEWARN_MAX_FRAME_GAP_MS) ?? -1
        : observedIndex;
    const currentScan = timelineMode === 'scans' ? playableNexradScans[observedIndex] ?? null : null;

    // Keep the cursor on the same time when the timeline changes (new frames, a new run, model on or
    // off). A forecast hour the new timeline lacks moves to its last published hour.
    const shownTimeRef = useRef<string | null>(null);
    /** The scan under the cursor in radar mode, and the station, product and angle it belongs to. */
    const shownScanRef = useRef<{ scope: string | null; key: string } | null>(null);
    const lastModeRef = useRef(timelineMode);
    const lastFieldKeyRef = useRef<string | null>(null);
    const lastObservedRef = useRef<{ count: number; newest: string | null }>({ count: 0, newest: null });
    const [cursorNotice, setCursorNotice] = useState<string | null>(null);
    useEffect(() => {
        if (!cursorNotice) return;
        const timer = setTimeout(() => setCursorNotice(null), CURSOR_NOTICE_MS);
        return () => clearTimeout(timer);
    }, [cursorNotice]);
    // A link's `t=`: the cursor goes there once the timeline has it (a forecast hour waits for the model run);
    // a frame that has aged out moves to the nearest one and says so. Runs before the re-anchor below.
    const pendingTimeRef = useRef<string | null>(null);
    // The requested time itself, so the address keeps the link's `t` while the timeline loads instead of dropping it.
    const [requestedTime, setRequestedTime] = useState<string | null>(null);
    const timeRequested = requestedTime !== null;
    const requestTime = useCallback((time: string | null) => {
        pendingTimeRef.current = time;
        setRequestedTime(time);
    }, []);
    useEffect(() => {
        const wanted = pendingTimeRef.current;
        if (wanted === null || timelineTimestamps.length === 0) return;
        const wantedMs = timestampToMs(wanted);
        const inObserved = observedEndMs !== null && wantedMs !== null && wantedMs <= observedEndMs;
        if (!inObserved && modelOn && forecastHours.length === 0) return;
        pendingTimeRef.current = null;
        setRequestedTime(null);
        const exact = timelineTimestamps.indexOf(wanted);
        const index = exact >= 0 ? exact : nearestIndexByTime(timelineTimestamps, wanted);
        if (index < 0) return;
        const movedTo = timestampToMs(timelineTimestamps[index]);
        if (exact < 0 && movedTo !== null) setCursorNotice(`Moved to ${formatSlotTime(movedTo, getSettings())}`);
        shownTimeRef.current = timelineTimestamps[index];
        setCurrentIndex(Math.min(index, Math.max(0, lastPlayableIndex)));
    }, [timelineTimestamps, timeRequested, observedEndMs, modelOn, forecastHours.length, lastPlayableIndex, setCurrentIndex]);
    /** Stop on the frame nearest a time (a river's forecast high, from its popup). */
    const seekTime = useCallback((ms: number) => {
        setIsPlaying(false);
        requestTime(msToTimestamp(ms));
    }, [requestTime]);
    // The time the address carries: absent at NOW (the newest observed frame) so a live link opens live.
    // An archive window has no NOW, so its cursor is always written.
    const atNow = archive === null && observedCount > 0 && currentIndex === observedCount - 1;
    const urlCursorTime = requestedTime ?? (!atNow ? timelineTimestamps[currentIndex] ?? null : null);

    // Archive mode: the timeline becomes the window's frames and the cursor goes to its centre (or a link's `t`,
    // which `requestTime` applies once the frames are in). LIVE goes back to EdgeWARN's newest frame.
    const showArchive = useCallback((span: ArchiveSpan) => {
        setIsPlaying(false);
        setIsBuffering(false);
        enterArchive(span);
        requestTime(msToTimestamp(span.centerMs));
    }, [enterArchive, requestTime]);
    const goLive = useCallback(() => {
        setIsPlaying(false);
        setIsBuffering(false);
        requestTime(null);
        exitArchive();
    }, [exitArchive, requestTime]);
    const archiveRef = useRef(archive);
    useEffect(() => { archiveRef.current = archive; }, [archive]);
    const applyLinkArchive = useCallback((asked: MapUrlArchive | null) => {
        const current = archiveRef.current;
        if (!asked) {
            if (current) goLive();
            return;
        }
        const centerMs = parseArchiveCenter(asked.center, Date.now());
        if (centerMs === null || (current && current.centerMs === centerMs && current.hours === asked.hours)) return;
        showArchive({ centerMs, hours: asked.hours });
    }, [goLive, showArchive]);
    const urlArchive = useMemo<MapUrlArchive | null>(
        () => (archive ? { center: msToTimestamp(archive.centerMs), hours: archive.hours } : null),
        [archive],
    );
    useEffect(() => {
        const shown = shownTimeRef.current;
        let index = shown ? timelineTimestamps.indexOf(shown) : -1;
        const fieldKey = activeModelField ? `${layers.modelId}:${activeModelField}` : null;
        const fieldSwitched = fieldKey !== null && fieldKey !== lastFieldKeyRef.current;
        // A new newest EdgeWARN frame moves the cursor to it (unless playing or on a forecast hour). This runs
        // here, with the re-anchor, so the re-anchor does not pull the cursor back to the old time.
        const previous = lastObservedRef.current;
        const newest = observedList[observedCount - 1] ?? null;
        lastObservedRef.current = { count: observedCount, newest };
        if (timelineMode === 'grid' && lastModeRef.current === timelineMode && followsNewestFrame({
            enabled: settings.autoSnapToLatest && archive === null, playing: isPlaying || isBuffering, cursorIndex: currentIndex, previous, newest,
        })) {
            index = observedCount - 1;
        }
        // Opening a station from NOW (or before any grid frame): the newest scan. Otherwise switching between the
        // EdgeWARN grid and NEXRAD scans keeps the time, on the nearest frame.
        if (index < 0 && lastModeRef.current !== timelineMode) {
            index = timelineMode === 'scans' && (!shown || shown === previous.newest) ? observedCount - 1
                : shown ? nearestIndexByTime(observedList, shown) : -1;
        }
        // Same scans, refined times (an estimate replaced by the decoded cut's): the same scan. Another elevation or
        // product: the newest of its scans at or before the cursor's time, so the moment is kept.
        if (index < 0 && shown && timelineMode === 'scans' && lastModeRef.current === timelineMode) {
            const held = shownScanRef.current;
            if (held && held.scope === nexradScope) index = playableNexradScans.findIndex((s) => scanKeyOf(s) === held.key);
            if (index < 0) index = indexAtOrBefore(observedList, shown);
            if (index < 0) index = nearestIndexByTime(observedList, shown);
        }
        // A forecast step the timeline no longer has (another field offers fewer steps): the step just before it.
        if (index < 0 && shown && lastModeRef.current === timelineMode && shown > (observedList[observedCount - 1] ?? '')) {
            index = indexAtOrBefore(timelineTimestamps, shown);
            // Say so when switching field or dataset left the cursor's time without a step (not a new run or model off).
            const movedTo = index >= 0 && index !== currentIndex ? timestampToMs(timelineTimestamps[index]) : null;
            if (movedTo !== null && fieldSwitched) setCursorNotice(`Moved to ${formatSlotTime(movedTo, getSettings())}`);
        }
        lastModeRef.current = timelineMode;
        if (index >= 0 && index <= lastPlayableIndex) {
            if (index !== currentIndex) setCurrentIndex(index);
        } else if (currentIndex > lastPlayableIndex && lastPlayableIndex >= 0) {
            setCurrentIndex(lastPlayableIndex);
        }
    // Only a change of timeline re-anchors; cursor moves are recorded below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [timelineTimestamps, lastPlayableIndex]);
    useEffect(() => { shownTimeRef.current = timelineTimestamps[currentIndex] ?? null; }, [timelineTimestamps, currentIndex]);
    useEffect(() => {
        shownScanRef.current = currentScan ? { scope: nexradScope, key: scanKeyOf(currentScan) } : null;
    }, [currentScan, nexradScope]);
    // After the re-anchor above has compared it, so a field change without a timeline change is still recorded.
    useEffect(() => { lastFieldKeyRef.current = activeModelField ? `${layers.modelId}:${activeModelField}` : null; }, [activeModelField, layers.modelId]);

    // The cursor sits on the newest scan already in when the next one starts arriving. It moves to that scan once it
    // has come in, so the map keeps its last scan until there is a newer one.
    const newestReadyScan = useMemo(() => {
        const receiving = nexradLog.log.receiving;
        for (let i = playableNexradScans.length - 1; i >= 0; i--) {
            const s = playableNexradScans[i];
            const arriving = receiving?.volumeId === s.volumeId && receiving.elevationId === s.elevationId && receiving.fraction < 1;
            if (s.kind === 'scan' && !arriving) return { index: i, key: scanKeyOf(s), time: s.time };
        }
        return null;
    }, [nexradLog.log.receiving, playableNexradScans]);
    // Follows the cursor when it was on the previous newest received scan, or past it on the one still arriving.
    const lastReadyScanRef = useRef<{ key: string; time: string; scope: string | null } | null>(null);
    useEffect(() => {
        const previous = lastReadyScanRef.current;
        lastReadyScanRef.current = newestReadyScan ? { key: newestReadyScan.key, time: newestReadyScan.time, scope: nexradScope } : null;
        // Another elevation or product is re-anchored by time above, not followed here.
        if (timelineMode !== 'scans' || !settings.autoSnapToLatest || isPlaying || isBuffering || !newestReadyScan || !previous || previous.scope !== nexradScope) return;
        const cursor = shownTimeRef.current;
        const onOrPastPrevious = shownScanRef.current?.key === previous.key || (cursor !== null && cursor >= previous.time);
        if (newestReadyScan.key !== previous.key && onOrPastPrevious) setCurrentIndex(newestReadyScan.index);
    }, [isBuffering, isPlaying, newestReadyScan, nexradScope, settings.autoSnapToLatest, timelineMode, setCurrentIndex]);

    // Changing the default radar opacity in Settings moves every radar layer to it, so the change shows at once.
    const radarDefault = settings.layerOpacity.radar / 100;
    const lastRadarDefault = useRef(radarDefault);
    useEffect(() => {
        if (lastRadarDefault.current === radarDefault) return;
        lastRadarDefault.current = radarDefault;
        setActiveLayers((previous) => Object.fromEntries(Object.entries(previous).map(([id, state]) => [id, isMrmsProduct(id) ? { ...state, opacity: radarDefault } : state])));
    }, [radarDefault, setActiveLayers]);

    // Radar and satellite keep their last scan in forecast hours, dimmed (Settings › Map › Dim radar) so the model reads first.
    const forecastRadarDim = settings.forecastRadarDim / 100;
    const mapActiveLayers = useMemo(() => {
        if (!inForecast) return activeLayers;
        return Object.fromEntries(Object.entries(activeLayers).map(([id, state]) => [id, { ...state, opacity: state.opacity * forecastRadarDim }]));
    }, [activeLayers, inForecast, forecastRadarDim]);

    const {
        mapContainerRef,
        mapInstanceRef,
        mapInstance,
        currentZoom,
    } = useMapLibreMapInstance(settings.mapRenderQuality);

    // The map's state in the address bar: reads a link once, writes what the map shows (see `url/`).
    const openModelsWindow = useCallback(() => {
        if (archive === null) windows.open('models');
    }, [archive, windows]);
    useMapUrlSync({
        layers, mapInstance, activeLayers, setActiveLayers,
        cursorTime: urlCursorTime, selectedAlertId, focusedCellId,
        archive: urlArchive, onArchive: applyLinkArchive,
        onTime: requestTime, onFocusCell: setFocusedCellId, onModelError: openModelsWindow,
    });

    useEffect(() => {
        if (!shouldRunLaunchIntro) return;

        let frameOne: number | null = null;
        let frameTwo: number | null = null;
        let introTimer: number | null = null;

        frameOne = window.requestAnimationFrame(() => {
            frameTwo = window.requestAnimationFrame(() => {
                setIsLaunchIntroReady(true);
            });
        });

        introTimer = window.setTimeout(() => {
            setShouldRunLaunchIntro(false);
            setIsLaunchIntroReady(false);
        }, HOME_TO_MAP_INTRO_DURATION_MS);

        return () => {
            if (frameOne !== null) window.cancelAnimationFrame(frameOne);
            if (frameTwo !== null) window.cancelAnimationFrame(frameTwo);
            if (introTimer !== null) window.clearTimeout(introTimer);
        };
    }, [shouldRunLaunchIntro]);

    useGoesActiveLayerSync(layers, activeLayers, setActiveLayers);
    useGoesSectorStatus({
        bandId: layers.activeGoesProductId,
        satellite: layers.goesSatellite,
        sector: layers.goesSector,
        setSector: layers.setGoesSector,
        enabled: layers.activeGoesProductId !== null,
    });

    const frameLoads = useFrameLoadLog();
    const currentCells = useStormCellData({
        apiRef,
        timestamps,
        // Storm cells exist only for observed frames; forecast hours keep the newest.
        currentIndex: cellIndex,
        isConnected: edgewarnLive,
        showStormCells: mapLayers.showStormCells,
        preload: preloadFrames,
        onFrameLoaded: frameLoads.recordCellFrame,
    });

    // Desktop: the focused cell opens the Storm cell window (phones keep the popup). Closing the window clears the focus.
    const focusedCell = useMemo(
        () => (mapLayers.showStormCells && focusedCellId !== null ? currentCells.find((cell) => cell.id === focusedCellId) : undefined),
        [currentCells, focusedCellId, mapLayers.showStormCells],
    );
    useEffect(() => {
        if (archive !== null) setFocusedCellId(null);
    }, [archive]);
    const cellFrameMs = parseSnapshotTimestampMs(timestamps[cellIndex] ?? null);
    const cellHistory = useCellHistory(apiRef, isPhone ? null : focusedCell?.id ?? null, cellFrameMs);
    const cellWindow = useMemo<CellWindowInput | null>(() => {
        if (isPhone || !focusedCell) return null;
        const rawTrackId = focusedCell.properties?.track_id;
        return {
            cell: focusedCell,
            history: cellHistory,
            frameMs: cellFrameMs,
            severityLabel: getCellSeverityStyle(getNumberProperty(focusedCell, 'ProbSevere', 'prob_severe')).label,
            trackId: typeof rawTrackId === 'string' || typeof rawTrackId === 'number' ? rawTrackId : focusedCell.id,
        };
    }, [isPhone, focusedCell, cellHistory, cellFrameMs]);
    const { open: openWindow, close: closeWindow, isOpen: isWindowOpenFor } = windows;
    // The wind profile belongs to the open station.
    useEffect(() => { if (!radarMode) closeWindow('profile'); }, [radarMode, closeWindow]);
    const cellWindowOpen = isWindowOpenFor('cell');
    const cellWindowWasOpen = useRef(false);
    useEffect(() => {
        if (focusedCellId === null || isPhone || archive !== null) closeWindow('cell');
        else openWindow('cell');
    }, [focusedCellId, isPhone, archive, openWindow, closeWindow]);
    useEffect(() => {
        if (cellWindowWasOpen.current && !cellWindowOpen) setFocusedCellId(null);
        cellWindowWasOpen.current = cellWindowOpen;
    }, [cellWindowOpen]);
    const clickContentRegistry = useMapClickContentRegistry();

    const visibleLayersOrder = useVisibleLayerOrder(mapLayers, activeLayers);

    const { setNexradSiteId, setNexradProduct, setNexradAngle, setNexradDealias, setNexradStormMotion } = layers;
    const nexradRadar = useMemo<NexradRadarBridge>(() => ({
        siteId: layers.nexradSiteId,
        setSiteId: setNexradSiteId,
        product: layers.nexradProduct,
        setProduct: setNexradProduct,
        angle: layers.nexradAngle,
        setAngle: setNexradAngle,
        dealias: layers.nexradDealias,
        setDealias: setNexradDealias,
        stormMotion: layers.nexradStormMotion,
        setStormMotion: setNexradStormMotion,
        volumes: nexradSourceVolumes,
        volumesStatus: nexradVolumes.status,
        scans: nexradScans,
        scan: currentScan,
        preload: preloadFrames,
        log: nexradLog.recorder,
        receiving: nexradLog.log.receiving,
        vcps: nexradVcps,
    }), [currentScan, layers.nexradAngle, layers.nexradDealias, layers.nexradProduct, layers.nexradSiteId, layers.nexradStormMotion,
        nexradLog.log.receiving, nexradVcps, nexradLog.recorder, nexradScans, nexradSourceVolumes, nexradVolumes.status, preloadFrames,
        setNexradAngle, setNexradDealias, setNexradProduct, setNexradSiteId, setNexradStormMotion]);

    const modelPreloadTimestamps = useMemo(() => timelineTimestamps.slice(0, lastPlayableIndex + 1), [timelineTimestamps, lastPlayableIndex]);
    const {
        nwsFeatures,
        nwsFeaturesWithGeometry,
        anyAlertsLoading,
        nwsAlertsFailed,
        cycloneStatus,
        getRawValueAt,
        model,
        nexradCardState,
        nexradLayerStatus,
        nexradActiveColormap,
        getNexradValueAt,
    } = useMapLibreWeatherLayers({
        mapInstance,
        mapInstanceRef,
        apiRef,
        apiUrl,
        isConnected,
        edgewarnTimestamp: timestamps[cellIndex] ?? null,
        newestEdgewarnTimestamp: timestamps.at(-1) ?? null,
        layers: mapLayers,
        settings,
        activeLayers: mapActiveLayers,
        productTimestamps,
        currentTimestamp,
        alertHistoricalTimestamp,
        currentZoom,
        currentCells,
        focusedCellId,
        setFocusedCellId,
        showCellPopup: isPhone,
        colormaps,
        isPlaying,
        preloadFrames,
        nexradRadar,
        modelRuns,
        modelId: layers.modelId,
        modelProduct: layers.modelProduct,
        modelTimestamp,
        observedEndMs,
        timelineEndMs: timestampToMs(timelineTimestamps[lastPlayableIndex] ?? ''),
        onSeekTime: seekTime,
        modelTimelineTimestamps: timelineTimestamps.slice(0, lastPlayableIndex + 1),
        filterSeverity,
        filterEventType,
        highlightedAlertId,
        alertToZoom,
        onRadarOverlayUpdate: setRadarReadyProducts,
        onRadarFrameContent: frameLoads.recordRadarFrame,
        onRadarShownFrames: setShownFrames,
        setClickItems: clickContentRegistry.setSourceItems,
        clearClickItems: clickContentRegistry.clearSourceItems,
    });

    const modelSource = useMemo(
        () => (activeModelDef ? { label: `${modelDataset.shortLabel} ${activeModelDef.label}`, has: model.hasFrame, shows: model.showsFrame } : null),
        [activeModelDef, modelDataset.shortLabel, model.hasFrame, model.showsFrame],
    );

    const arrivingVolumeIds = useMemo(() => new Set(nexradVolumes.volumes.filter((v) => !v.complete && v.source !== 'missing').map((v) => v.id)), [nexradVolumes.volumes]);
    const scanByTime = useMemo(() => new Map(playableNexradScans.map((s) => [s.time, s])), [playableNexradScans]);
    const nexradSource = useMemo(() => (timelineMode === 'scans' ? {
        label: `${tdwrOpen ? 'TDWR' : 'NEXRAD'} ${layers.nexradSiteId ?? ''}`.trim(),
        // Playback never waits on a volume that is still arriving, or on one that ended without its Doppler cut.
        has: (ts: string) => {
            const scan = scanByTime.get(ts);
            return !!scan && (scan.kind === 'missing' || isFrameReadyForPlayback(nexradLog.log.frames.get(scanKeyOf(scan)), !arrivingVolumeIds.has(scan.volumeId)));
        },
        partial: (ts: string) => { const scan = scanByTime.get(ts); return !!scan && !!nexradLog.log.frames.get(scanKeyOf(scan)); },
        shows: (ts: string) => { const scan = scanByTime.get(ts); return !!scan && (scan.kind === 'missing' || nexradLog.log.shown?.scanKey === scanKeyOf(scan)); },
    } : null), [arrivingVolumeIds, layers.nexradSiteId, nexradLog.log, scanByTime, tdwrOpen, timelineMode]);
    const cellFrameFor = useCallback((ts: string) => {
        if (timelineMode !== 'scans') return ts;
        const index = edgewarnIndexFor(ts, timestamps, EDGEWARN_MAX_FRAME_GAP_MS);
        return index === null ? null : timestamps[index];
    }, [timelineMode, timestamps]);

    // The right map's raster is listed and waited for like a main-map layer.
    const splitRasterId = splitRight && splitRight.kind !== 'model' ? splitRight.id : null;
    const splitRadarOpacity = (splitRight?.kind === 'goes'
        ? layers.goesOpacity
        : (splitRasterId ? activeLayers[splitRasterId]?.opacity : undefined) ?? radarOpacityDefault()) * (inForecast ? forecastRadarDim : 1);
    const timelineActiveLayers = useMemo(
        () => (splitRasterId ? { ...activeLayers, [splitRasterId]: { visible: true, opacity: splitRadarOpacity } } : activeLayers),
        [activeLayers, splitRasterId, splitRadarOpacity],
    );
    const timelineShownFrames = useMemo(
        () => (splitRasterId ? { ...shownFrames, ...splitShownFrames } : shownFrames),
        [shownFrames, splitShownFrames, splitRasterId],
    );

    const { frameStatus, lamps: timelineLamps, framesReady, readyToPlay, currentFrameReady } = useTimelineFrameStatus({
        nexrad: nexradSource,
        cellFrameFor,
        log: frameLoads.log,
        timestamps: timelineTimestamps,
        currentIndex,
        activeLayers: timelineActiveLayers,
        productTimestamps,
        shownFrames: timelineShownFrames,
        goesSatellite: layers.goesSatellite,
        goesSector: layers.goesSector,
        showStormCells: mapLayers.showStormCells,
        showNWSAlerts: mapLayers.showNWSAlerts,
        alertsLoading: anyAlertsLoading,
        model: modelSource,
        splitModel: splitRight?.kind === 'model' ? splitModelSource : null,
        observedEndMs,
    });

    useEffect(() => {
        if (!isBuffering) return;
        if (!timelineOnline) {
            setIsBuffering(false);
        } else if (readyToPlay) {
            setIsBuffering(false);
            setIsPlaying(true);
        }
    }, [isBuffering, timelineOnline, readyToPlay]);

    useEffect(() => {
        clickContentRegistry.setSourceItems('alerts', mapLayers.showNWSAlerts
            ? nwsFeaturesWithGeometry.map(({ feature, geometry }) => alertMapClickItem(feature, geometry)) : []);
    }, [clickContentRegistry, mapLayers.showNWSAlerts, nwsFeaturesWithGeometry]);

    useEffect(() => {
        const items: MapClickItem[] = !mapLayers.showStormCells ? [] : currentCells.flatMap(cell => {
            if (!cell.bbox || cell.bbox.length < 3) return [];
            const ring = normalizeCellBbox(cell.bbox as number[][]).map(([lat, lon]) => [lon, lat]);
            const properties = cell.properties ?? {};
            return [{ id: `cell:${cell.id}`, category: 'cell' as const, title: `Cell ${String(properties.track_id ?? cell.id)}`,
                subtitle: typeof properties.ProbSevere === 'number' ? `ProbSevere ${properties.ProbSevere}%` : 'Storm cell',
                geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] }, cell, priority: Number(properties.ProbSevere ?? properties.prob_severe ?? 0) }];
        });
        clickContentRegistry.setSourceItems('cells', items);
    }, [clickContentRegistry, currentCells, mapLayers.showStormCells]);

    const { stepForward, stepQueued, listing: noaaListing } = useMapTimelineControls({
        fetchLiveFrames,
        isConnected: timelineOnline,
        pollEdgewarn: archive === null,
        backToLive: archive ? goLive : undefined,
        timestamps: observedList,
        edgewarnTimestamps: timestamps,
        volumeMode: timelineMode === 'scans',
        skipIndices: timelineMode === 'scans' ? missingIndices(playableNexradScans) : undefined,
        playableCount: lastPlayableIndex + 1,
        currentIndex,
        setTimestamps,
        productTimestamps,
        setProductTimestamps,
        activeLayers: timelineActiveLayers,
        setCurrentIndex,
        setIsFlashing,
        settings,
        isPlaying,
        setIsPlaying,
        goesSatellite: layers.goesSatellite,
        goesSector: layers.goesSector,
        setServiceWarning,
        currentFrameReady,
        isBuffering,
        forecastDwell: forecastDwellMultiplier(modelDataset.stepMinutes),
        forecastDwellAt,
    });

    const {
        picker: mapClickPicker,
        anchor: mapClickPickerAnchor,
        close: closeMapClickPicker,
        show: showMapClickItems,
    } = useMapLibreClickPicker({
        mapInstance,
        mapInstanceRef,
        mapContainerRef,
        getItems: clickContentRegistry.getItems,
        setHighlightedAlertId,
        setFocusedCellId,
    });

    const liveNwsFeatures = useMemo(() => (archive === null ? nwsFeatures : []), [archive, nwsFeatures]);
    const liveNwsFeaturesWithGeometry = useMemo(
        () => (archive === null ? nwsFeaturesWithGeometry : []),
        [archive, nwsFeaturesWithGeometry],
    );
    const {
        activeLocationAlerts,
        handleDismissAlert,
        dismissedCount,
        restoreDismissedAlerts,
        switchToGps,
        isManual,
        manualLocationName,
        locationStatus,
    } = useLocationAlertState({
        settings,
        isConnected: edgewarnLive,
        apiUrl,
        showNWSAlerts: mapLayers.showNWSAlerts,
        nwsFeatures: liveNwsFeatures,
        nwsFeaturesWithGeometry: liveNwsFeaturesWithGeometry,
        apiRef,
    });

    const {
        activeColormap,
        availableColormaps,
        colormapIndex,
        setColormapIndex,
        visibleLayerData,
    } = useMapColormaps({
        layers: mapLayers,
        activeLayers,
        colormaps,
        modelColormap: model.displayColormap,
        nexradActiveColormap,
        visibleLayersOrder,
        radarReadyProducts,
    });

    // Radar mode turns MRMS radar off and remembers what was showing; leaving it brings that back.
    const activeLayersRef = useRef(activeLayers);
    activeLayersRef.current = activeLayers;
    const savedMrmsRef = useRef<string | null>(null);
    useEffect(() => {
        if (radarMode) {
            const visible = Object.entries(activeLayersRef.current).find(([id, state]) => isMrmsProduct(id) && state.visible)?.[0] ?? null;
            if (!visible) return;
            savedMrmsRef.current = visible;
            setActiveLayers((previous) => Object.fromEntries(Object.entries(previous).map(([id, state]) => [id, isMrmsProduct(id) ? { ...state, visible: false } : state])));
        } else if (savedMrmsRef.current) {
            const restore = savedMrmsRef.current;
            savedMrmsRef.current = null;
            setActiveLayers((previous) => (restore in previous
                ? Object.fromEntries(Object.entries(previous).map(([id, state]) => [id, isMrmsProduct(id) ? { ...state, visible: id === restore } : state]))
                : previous));
        }
    }, [radarMode, setActiveLayers]);

    const toggleLayer = useCallback((product: string) => {
        // MRMS rows are disabled in radar mode; this keeps URL and keyboard paths from turning one on.
        if (radarMode && isMrmsProduct(product)) return;
        // Categorical only: product ID + resulting visibility. Never coords or timestamps.
        trackEvent('map_layer_toggle', { layer: product, visible: !(activeLayers[product]?.visible ?? false) });
        setActiveLayers(prev => {
            // The S3 catalog has far more products than the connection pre-registers; add one on first use.
            const targetLayer = prev[product] ?? (isMrmsProduct(product) ? { visible: false, opacity: radarOpacityDefault() } : undefined);
            if (!targetLayer) return prev;

            if (targetLayer.visible) {
                return {
                    ...prev,
                    [product]: {
                        ...targetLayer,
                        visible: false,
                    },
                };
            }

            const next: Record<string, LayerState> = {};
            for (const [key, layerState] of Object.entries(prev)) {
                if (isGoesProduct(key) || isGoesCompositeId(key)) {
                    next[key] = layerState;
                } else {
                    next[key] = { ...layerState, visible: key === product };
                }
            }

            next[product] = { ...targetLayer, visible: true };
            return next;
        });
    }, [setActiveLayers, activeLayers, radarMode]);

    const changeOpacity = useCallback((product: string, opacity: number) => {
        setActiveLayers(prev => ({
            ...prev,
            [product]: {
                ...prev[product],
                opacity,
            },
        }));
    }, [setActiveLayers]);

    const handleCellClick = useCallback((cell: Cell) => {
        setFocusedCellId(prev => (prev === cell.id ? null : cell.id));
    }, []);

    const handleAlertClick = useCallback((feature: NWSAlertFeature) => {
        // Categorical only: official event name + severity. Never id, coords, or geometry.
        // Selecting an alert also zooms to it (alertToZoom); there is no separate
        // zoom action, so no distinct map_alert_zoom event is fired.
        trackEvent('map_alert_open', { event_type: feature.properties.event, severity: feature.properties.severity });
        setSelectedAlertId(getFeatureAlertCacheKey(feature));
        setAlertToZoom(feature.id as string);
    }, []);

    // Phone: an alert picked from the list (or the station chip). The sheet leaves first, the camera flies,
    // and the alert's text opens once the camera settles, so the popup never rides the camera.
    // MapLibre skips the flight under reduced motion, so moveend comes at once and the text opens at once.
    const alertTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const handleShowAlert = useCallback((feature: NWSAlertFeature) => {
        setIsMobileDrawerOpen(false);
        closeMapClickPicker();
        handleAlertClick(feature);
        const key = getFeatureAlertCacheKey(feature);
        const record = nwsFeaturesWithGeometry.find((candidate) => getFeatureAlertCacheKey(candidate.feature) === key);
        const map = mapInstanceRef.current;
        if (!map || !record) return;
        const item = alertMapClickItem(record.feature, record.geometry);
        if (alertTimer.current) clearTimeout(alertTimer.current);
        let opened = false;
        const open = () => {
            if (opened) return;
            opened = true;
            map.off('moveend', open);
            if (alertTimer.current) clearTimeout(alertTimer.current);
            const center = map.getCenter();
            showMapClickItems(center.lat, center.lng, [item]);
        };
        map.once('moveend', open);
        // The camera may already be on the alert (picked twice), in which case nothing moves.
        alertTimer.current = setTimeout(open, ALERT_FLY_FALLBACK_MS);
    }, [closeMapClickPicker, handleAlertClick, nwsFeaturesWithGeometry, showMapClickItems, mapInstanceRef]);
    useEffect(() => () => { if (alertTimer.current) clearTimeout(alertTimer.current); }, []);

    const handleAlertHover = useCallback((alertId: string | null) => {
        setHighlightedAlertId(alertId);
    }, []);

    const { setShowNWSAlerts } = layers;
    const { isOpen: isWindowOpen, toggle: toggleWindow } = windows;
    const handleToggleWindow = useCallback((id: FloatingWindowId) => {
        if (archive === null && id === 'alerts' && !isWindowOpen('alerts')) setShowNWSAlerts(true);
        toggleWindow(id);
    }, [archive, isWindowOpen, setShowNWSAlerts, toggleWindow]);

    const handleToggleSettings = useCallback(() => setIsSettingsOpen(open => !open), []);
    const handleCloseSettings = useCallback(() => setIsSettingsOpen(false), []);

    const handleMobilePanelChange = useCallback((panel: SheetPanel) => {
        if (archive === null && panel === 'alerts' && mobilePanel !== 'alerts') setShowNWSAlerts(true);
        setMobilePanel(panel);
    }, [archive, mobilePanel, setShowNWSAlerts]);

    // Track storm-cell focus from ANY path (cell click, map click picker, layers).
    // Skips the initial mount so URL-driven (?focusCell=) focus isn't counted.
    // Categorical only: whether forecast-cone data exists. Never position or values.
    const initialFocusSkipped = useRef(false);
    useEffect(() => {
        if (!initialFocusSkipped.current) {
            initialFocusSkipped.current = true;
            return;
        }
        if (focusedCellId === null) return;
        const cell = currentCells.find(candidate => candidate.id === focusedCellId);
        trackEvent('map_cell_focus', { has_forecast: cell ? getStormcastData(cell.modules) != null : false });
    }, [focusedCellId, currentCells]);

    // Dispatch-compatible wrappers: callers may pass a plain value or an updater.
    const handleSeverityFilter = useCallback((value: SetStateAction<string>) => {
        const resolved = typeof value === 'function' ? value(filterSeverity) : value;
        trackEvent('map_alert_filter', { kind: 'severity', value: resolved });
        setFilterSeverity(value);
    }, [filterSeverity]);

    const handleEventTypeFilter = useCallback((value: SetStateAction<string>) => {
        const resolved = typeof value === 'function' ? value(filterEventType) : value;
        trackEvent('map_alert_filter', { kind: 'event', value: resolved });
        setFilterEventType(value);
    }, [filterEventType]);

    const handleUpdateSetting = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
        // Only render-quality changes are tracked. No basemap setting exists.
        if (key === 'mapRenderQuality') {
            trackEvent('map_settings_change', { setting: 'render_quality', value: String(value) });
        }
        updateSetting(key, value);
    }, [updateSetting]);

    const nexradUnreachable = nexradVolumes.status === 'error'
        || (nexradLayerStatus.level === 'error' && /Can't reach/.test(nexradLayerStatus.message ?? ''));
    const nexradStation = useMemo(
        () => (radarMode && layers.nexradSiteId ? { siteId: layers.nexradSiteId, volumes: nexradVolumes.volumes } : null),
        [radarMode, layers.nexradSiteId, nexradVolumes.volumes],
    );
    const nexradScanTrack = useMemo<NexradScanTrack | null>(() => (timelineMode === 'scans' ? {
        scans: nexradScans,
        angleLabel: nexradCardState ? formatAngle(Number(nexradCardState.selection.elevation)) : null,
        receiving: nexradLog.log.receiving,
        newestIsLive: tdwrOpen && !archive,
        // A past window receives nothing: it is never overdue. Only a failed listing is still said.
        status: archive && !nexradUnreachable ? ARCHIVE_RECEIVING
            : receivingState({ now, volumes: nexradVolumes.volumes, receiving: nexradLog.log.receiving, unreachable: nexradUnreachable }),
    } : null), [archive, nexradCardState, nexradLog.log.receiving, nexradScans, nexradUnreachable, nexradVolumes.volumes, now, tdwrOpen, timelineMode]);
    // Up and down step the station's elevation (radar mode only; elsewhere the keys stay with the map and the page).
    const stepElevation = (direction: 1 | -1) => {
        if (!nexradCardState) return false;
        const options = nexradCardState.elevationOptions.filter((o) => !o.disabled);
        const at = options.findIndex((o) => o.value === nexradCardState.selection.elevation);
        const next = options[at < 0 ? 0 : at + direction];
        if (!next || next.value === nexradCardState.selection.elevation) return false;
        nexradCardState.onElevationChange(next.value);
    };
    useShortcuts({ 'timeline.tiltUp': () => stepElevation(1), 'timeline.tiltDown': () => stepElevation(-1) });
    const hasPlayback = timelineOnline && observedList.length > 0;
    const modelFrame = useMemo(() => model.frameInfo(modelTimestamp), [model, modelTimestamp]);

    // Split view: the main map's strip and linked cursor, the divider, and the right map.
    const describeSplitLayer = useSplitCatalog(products, layers.modelId, layers.modelProduct, tdwrOpen ? 'TDWR' : 'NEXRAD');
    useSyncedCameras(split.open ? mapInstance : null, split.open ? splitMap : null);
    // The 3D height view tilts the camera while a model field is on; the split map follows the main one.
    const reliefMaps = useMemo(() => [mapInstance, split.open ? splitMap : null].filter((m): m is MapLibreMap => m !== null), [mapInstance, split.open, splitMap]);
    useReliefCamera(reliefMaps, mapLayers.modelRelief.on && mapLayers.activeModelField !== null);
    const splitLeft = useMemo(() => mainLayer(splitRasters, radarMode ? layers.nexradProduct : null), [splitRasters, radarMode, layers.nexradProduct]);
    const splitLeftColormap = !splitLeft ? null
        : splitLeft.kind === 'model' ? model.displayColormap
            : splitLeft.kind === 'nexrad' ? nexradActiveColormap
                : resolveProductColormap(splitLeft.id, colormaps);
    const { getValueAt: getMainModelValueAt } = model;
    const splitLeftSample = useCallback(
        (point: { lat: number; lng: number }) => splitReading(splitLeft, point, {
            raw: getRawValueAt, model: getMainModelValueAt, nexrad: getNexradValueAt, colormap: splitLeftColormap,
        }),
        [splitLeft, getRawValueAt, getMainModelValueAt, getNexradValueAt, splitLeftColormap],
    );
    const { getItems: getClickItems } = clickContentRegistry;
    const handleSplitMapClick = useCallback((point: { lat: number; lng: number }) => {
        // The right map has no click popups of its own; a click on a storm cell focuses it, as on the main map.
        const hit = getClickItems()
            .filter((item) => item.category === 'cell' && item.cell && pointInGeometry(point.lat, point.lng, item.geometry))
            .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))[0];
        if (hit?.cell) handleCellClick(hit.cell);
    }, [getClickItems, handleCellClick]);
    const splitSwapBlocked = radarMode ? 'Swap is off while a radar station is open'
        : !splitRight ? 'Pick a layer for the right map first'
            : splitRasters.length === 0 ? 'Pick a layer for the left map first' : null;
    const splitLeftDescription = describeSplitLayer(splitLeft);
    // Each strip opens the app's own layer selector: the left one the main map's Map layers (or Models,
    // when a model field leads), the right one the same rows bound to the right map.
    const splitLeftWindow: FloatingWindowId = splitLeft?.kind === 'model' ? 'models' : 'layers';
    const splitLayerMemory = useFamilyMemory();
    const { open: openSplitWindow, close: closeSplitWindow } = windows;
    useEffect(() => {
        if (!split.open) closeSplitWindow('compare');
    }, [split.open, closeSplitWindow]);
    const splitSlots: SplitLayoutSlots | null = split.open ? {
        left: (
            <>
                <SplitStrip
                    side="left"
                    source={splitLeftDescription.source}
                    name={splitLeftDescription.name}
                    colormap={splitLeftColormap}
                    onOpenPicker={() => openSplitWindow(splitLeftWindow)}
                    pickerOpen={isWindowOpenFor(splitLeftWindow)}
                />
                <SplitCursor target={mapInstance} sources={split.linkCursor ? [splitMap] : []} sample={splitLeftSample} />
            </>
        ),
        window: {
            id: 'compare',
            label: 'Right map layers',
            title: 'Right map layers',
            subtitle: describeSplitLayer(splitRight).name ?? 'No layer',
            icon: <Columns2 aria-hidden="true" />,
            children: (
                <SplitLayersPanel
                    layerState={layers}
                    products={products}
                    activeLayers={activeLayers}
                    onOpacityChange={changeOpacity}
                    right={splitRight}
                    setRight={setSplitRight}
                    taken={splitRasters}
                    memory={splitLayerMemory}
                    models={{ runs: modelRuns, frame: modelFrame, status: model.status }}
                    colormaps={colormaps}
                    tempUnit={settings.tempUnit}
                    windSpeedUnit={settings.windSpeedUnit}
                    archive={archive !== null}
                />
            ),
        },
        divider: (
            <SplitDivider
                canSwap={split.canSwap}
                swapBlockedReason={splitSwapBlocked}
                onSwap={split.swap}
                linkCursor={split.linkCursor}
                onToggleLinkCursor={() => split.setLinkCursor((on) => !on)}
                onClose={split.close}
            />
        ),
        right: (
            <SplitPane
                choice={splitRight}
                describe={describeSplitLayer}
                onOpenPicker={() => openSplitWindow('compare')}
                pickerOpen={isWindowOpenFor('compare')}
                linkedMap={split.linkCursor ? mapInstance : null}
                onMap={setSplitMap}
                settings={settings}
                productTimestamps={productTimestamps}
                currentTimestamp={currentTimestamp}
                colormaps={colormaps}
                radarOpacity={splitRadarOpacity}
                goesSatellite={layers.goesSatellite}
                goesSector={layers.goesSector}
                isPlaying={isPlaying}
                preloadFrames={preloadFrames}
                onFrameContent={frameLoads.recordRadarFrame}
                onShownFrames={setSplitShownFrames}
                modelId={layers.modelId}
                modelProduct={layers.modelProduct}
                modelRuns={modelRuns}
                modelTimestamp={modelTimestamp}
                modelOpacity={layers.modelOpacity}
                modelRelief={mapLayers.activeModelField !== null ? reliefScaleOf(layers.modelRelief) : null}
                observedEndMs={observedEndMs}
                modelTimelineTimestamps={modelPreloadTimestamps}
                onModelSource={setSplitModelSource}
                apiRef={apiRef}
                showNWSAlerts={mapLayers.showNWSAlerts}
                nwsAlertOpacity={layers.nwsAlertOpacity}
                alertHistoricalTimestamp={alertHistoricalTimestamp}
                filterSeverity={filterSeverity}
                filterEventType={filterEventType}
                highlightedAlertId={highlightedAlertId}
                showStormCells={mapLayers.showStormCells}
                currentCells={currentCells}
                focusedCellId={focusedCellId}
                setFocusedCellId={setFocusedCellId}
                onMapClick={handleSplitMapClick}
            />
        ),
    } : null;

    return (
        <MapLayout
            mapContainerRef={mapContainerRef}
            mapInstance={mapInstance}
            shouldRunLaunchIntro={shouldRunLaunchIntro}
            isLaunchIntroReady={isLaunchIntroReady}
            windows={windows}
            cellWindow={cellWindow}
            onToggleWindow={handleToggleWindow}
            isSettingsOpen={isSettingsOpen}
            onToggleSettings={handleToggleSettings}
            onCloseSettings={handleCloseSettings}
            mobilePanel={mobilePanel}
            onMobilePanelChange={handleMobilePanelChange}
            isMobileDrawerOpen={isMobileDrawerOpen}
            setIsMobileDrawerOpen={setIsMobileDrawerOpen}
            onShowAlert={handleShowAlert}
            layerState={layers}
            apiUrl={apiUrl}
            isConnected={timelineOnline}
            connectionStatus={connectionStatus}
            degradedReasons={degradedReasons}
            loading={loading}
            error={error}
            coreAvailability={coreAvailability}
            liveLoading={liveLoading}
            cursorNotice={cursorNotice}
            handleConnect={handleConnect}
            products={products}
            activeLayers={activeLayers}
            toggleLayer={toggleLayer}
            changeOpacity={changeOpacity}
            anyAlertsLoading={anyAlertsLoading}
            nwsAlertsFailed={nwsAlertsFailed}
            cycloneStatus={cycloneStatus}
            handleCellClick={handleCellClick}
            nwsFeatures={liveNwsFeatures}
            alertHistoricalTimestamp={alertHistoricalTimestamp}
            archive={archive}
            archiveLoading={archive !== null && (noaaListing || (radarMode && nexradVolumes.status === 'loading'))}
            onShowArchive={showArchive}
            onGoLive={goLive}
            handleAlertClick={handleAlertClick}
            handleAlertHover={handleAlertHover}
            selectedAlertId={selectedAlertId}
            onSelectedAlertChange={setSelectedAlertId}
            settings={settings}
            updateSetting={handleUpdateSetting}
            filterSeverity={filterSeverity}
            setFilterSeverity={handleSeverityFilter}
            filterEventType={filterEventType}
            setFilterEventType={handleEventTypeFilter}
            currentIndex={currentIndex}
            timestamps={timelineTimestamps}
            timelineForecast={timelineForecast}
            lastPlayableIndex={lastPlayableIndex}
            setCurrentIndex={setCurrentIndex}
            isPlaying={isPlaying}
            setIsPlaying={setIsPlaying}
            isBuffering={isBuffering}
            setIsBuffering={setIsBuffering}
            readyToPlay={readyToPlay}
            framesReady={framesReady}
            stepForward={stepForward}
            stepQueued={stepQueued}
            isFlashing={isFlashing}
            hasPlayback={hasPlayback}
            frameStatus={frameStatus}
            timelineLamps={timelineLamps}
            activeColormap={activeColormap}
            availableColormaps={availableColormaps}
            colormapIndex={colormapIndex}
            setColormapIndex={setColormapIndex}
            visibleLayerData={visibleLayerData}
            getRawValueAt={getRawValueAt}
            getModelValueAt={activeModelDef ? model.getValueAt : undefined}
            getNexradValueAt={radarMode ? getNexradValueAt : undefined}
            modelStatus={model.status}
            modelRuns={modelRuns}
            modelFrame={modelFrame}
            colormaps={colormaps}
            nexradLayerStatus={nexradLayerStatus}
            nexradCardState={nexradCardState}
            nexradScanTrack={nexradScanTrack}
            nexradStation={nexradStation}
            mapClickPicker={mapClickPicker}
            mapClickPickerAnchor={mapClickPickerAnchor}
            closeMapClickPicker={closeMapClickPicker}
            apiRef={apiRef}
            activeLocationAlerts={activeLocationAlerts}
            handleDismissAlert={handleDismissAlert}
            dismissedAlertCount={dismissedCount}
            onRestoreDismissedAlerts={restoreDismissedAlerts}
            onUseGpsLocation={switchToGps}
            isManualLocation={isManual}
            manualLocationName={manualLocationName}
            locationStatus={locationStatus}
            split={splitSlots}
            onToggleSplit={split.toggle}
        />
    );
}
