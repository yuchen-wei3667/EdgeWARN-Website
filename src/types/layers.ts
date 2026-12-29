import type { GoesSectorId } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '@/config/goes';
import type { EnsembleProduct, ModelId } from '@edgewarn/web-utils/models';
import type { NexradProduct } from './nexrad';
import type { StormMotion } from '@/utils/nexrad/velocity';
import type { ObsLayerState } from './obsLayers';
// Layer state types for the map overlay system

/** The 3D height view of a model field, as a viewer keeps it: on or off, and the height scale it returns to when turned on again. */
export interface ReliefView { on: boolean; scale: number }

export interface SpcConfig {
    categorical: boolean;
    tornado: boolean;
    hail: boolean;
    wind: boolean;
}

export interface SnowProbDayState {
    '04': boolean;
    '08': boolean;
    '12': boolean;
}

export interface SnowProbState {
    day1: SnowProbDayState;
    day2: SnowProbDayState;
    day3: SnowProbDayState;
}

export interface IceProbState {
    day1: boolean;
    day2: boolean;
    day3: boolean;
}

/** Section-level active layer counts for UI badges. Model fields are counted in the Models window, not here. */
export interface SectionActiveCounts {
    edgewarn: number;
    alerts: number;
    observations: number;
    forecasts: number;
    winter: number;
    satellite: number;
}

/**
 * Complete state + actions for all map overlay layers.
 * Produced by useLayerState(), consumed by the layer picker and layer hooks.
 */
export type RadarSource = 'mrms' | 'nexrad';

/** `showStations`: the layer the open station belongs to is on. */
export function deriveRadarSource(showStations: boolean, siteId: string | null): RadarSource {
    return showStations && siteId ? 'nexrad' : 'mrms';
}

export interface LayerStateManager extends ObsLayerState {
    // --- Model fields ---
    /** Which dataset the Models window is showing. */
    modelId: ModelId;
    /** Field ID within `modelId`, or null when no model field is on. */
    activeModelField: string | null;
    /** Field picked last per dataset, kept while the model is off so switching back restores it. */
    lastModelFields: Readonly<Record<ModelId, string>>;
    modelOpacity: number;
    /** Run pin per dataset: 'latest' follows new runs, a number pins that run (init time, ms). */
    modelRuns: Readonly<Record<ModelId, 'latest' | number>>;
    /** Which REFS ensemble product to draw, for datasets that have more than the mean. */
    modelProduct: EnsembleProduct;
    showModelBarbs: boolean;
    /** Isobars and Highs/Lows from MSLP, over whatever field is on (or alone). */
    showModelIsobars: boolean;
    /** The 3D height view of the model field: on or off, and its height scale. */
    modelRelief: ReliefView;
    setModelRelief: (patch: Partial<ReliefView>) => void;
    /**
     * Why a model asked for in the URL is not showing (an unknown model id), naming the id and the models
     * there are; null when nothing is wrong. The Models window shows it; the layer stays off meanwhile.
     */
    modelRequestError: string | null;
    setModelRequestError: (message: string | null) => void;
    /** Switch dataset. `field` turns a field on in the new dataset in the same state update. */
    setModelId: (model: ModelId, field?: string | null) => void;
    /** Accepts current field IDs and old RAP IDs (resolved through the catalog's legacy IDs). */
    setActiveModelField: (field: string | null) => void;
    setModelOpacity: (opacity: number) => void;
    setModelRun: (run: 'latest' | number) => void;
    setModelProduct: (product: EnsembleProduct) => void;
    toggleModelBarbs: () => void;
    toggleModelIsobars: () => void;

    // --- NEXRAD Station Radar ---
    showNexradRadar: boolean;
    nexradOpacity: number;
    toggleNexradRadar: () => void;
    setShowNexradRadar: (show: boolean) => void;
    setNexradOpacity: (opacity: number) => void;
    /** The airport radars (TDWR), a layer of their own. A station of either opens in the same card, one at a time. */
    showTdwrRadar: boolean;
    tdwrOpacity: number;
    toggleTdwrRadar: () => void;
    setShowTdwrRadar: (show: boolean) => void;
    setTdwrOpacity: (opacity: number) => void;
    /** The open station of either network, or null. */
    nexradSiteId: string | null;
    nexradProduct: NexradProduct;
    /** Target nominal elevation angle in degrees. */
    nexradAngle: number;
    /** 'nexrad' while a station of either network is open on its visible layer; MRMS radar is off then. */
    radarSource: RadarSource;
    setNexradSiteId: (siteId: string | null) => void;
    setNexradProduct: (product: NexradProduct) => void;
    setNexradAngle: (angle: number) => void;
    /** Radial velocity is shown with its folds taken out. */
    nexradDealias: boolean;
    setNexradDealias: (on: boolean) => void;
    /** The storm motion set by hand for storm-relative velocity; null follows the NWS storm track. */
    nexradStormMotion: StormMotion | null;
    setNexradStormMotion: (motion: StormMotion | null) => void;

    // --- EdgeWARN ---
    showStormCells: boolean;
    toggleStormCells: () => void;
    /** StormProb swept probability field (T+15 to T+60) from EdgeWARN Core. */
    showStormProb: boolean;
    stormProbOpacity: number;
    toggleStormProb: () => void;
    setStormProbOpacity: (opacity: number) => void;
    /** Whether the connected Core publishes StormProb fields; null until the current server has answered. */
    stormProbAvailable: boolean | null;
    setStormProbAvailable: (available: boolean | null) => void;

    // --- SPC ---
    activeSpcDay: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | null;
    spcConfig: SpcConfig;
    showMCD: boolean;
    showWpcMpd: boolean;
    showSpcStormReports: boolean;
    toggleSpcDay: (day: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) => void;
    setSpcConfig: (config: SpcConfig) => void;
    toggleMCD: () => void;
    toggleWpcMpd: () => void;
    toggleSpcStormReports: () => void;

    // --- Surface ---
    showCoCoRaHS: boolean;
    showLSR: boolean;
    showNWSAlerts: boolean;
    nwsAlertOpacity: number;
    showWpc: boolean;
    toggleCoCoRaHS: () => void;
    toggleLSR: () => void;
    toggleNWSAlerts: () => void;
    setNwsAlertOpacity: (opacity: number) => void;
    setShowNWSAlerts: (show: boolean) => void;
    toggleWpc: () => void;

    // --- GOES Satellite ---
    activeGoesProductId: string | null;
    goesOpacity: number;
    /** Which satellite and which of its sectors the band comes from. Both are kept when the band changes. */
    goesSatellite: GoesSatellite;
    goesSector: GoesSectorId;
    setActiveGoesProductId: (productId: string | null) => void;
    setGoesOpacity: (opacity: number) => void;
    setGoesSatellite: (satellite: GoesSatellite) => void;
    setGoesSector: (sector: GoesSectorId) => void;

    // --- WPC ERO (mutually exclusive) ---
    showWpcEroDay1: boolean;
    showWpcEroDay2: boolean;
    showWpcEroDay3: boolean;
    showWpcEroDay4: boolean;
    showWpcEroDay5: boolean;
    toggleWpcEroDay: (day: 1 | 2 | 3 | 4 | 5) => void;

    // --- Latest NHC tropical cyclone advisories ---
    showTropicalCyclones: boolean;
    toggleTropicalCyclones: () => void;

    // --- WSSI (mutually exclusive) ---
    showWssiDay1: boolean;
    showWssiDay2: boolean;
    showWssiDay3: boolean;
    toggleWssiDay: (day: 1 | 2 | 3) => void;

    // --- NOHRSC ---
    showNOHRSCDepth: boolean;
    showNOHRSCSWE: boolean;
    nohrscOpacity: number;
    toggleNOHRSCDepth: () => void;
    toggleNOHRSCSWE: () => void;
    setNohrscOpacity: (opacity: number) => void;

    // --- GIBS raster overlays ---
    /** NASA GIBS sea surface temperature (GHRSST MUR), a daily raster that does not follow the timeline. */
    showGibsSst: boolean;
    gibsOpacity: number;
    toggleGibsSst: () => void;
    setGibsOpacity: (opacity: number) => void;

    // --- USGS NWIS ---
    /** Observed discharge at USGS gauges in view; a live feed, so it ignores the timeline. */
    showUsgsGauges: boolean;
    toggleUsgsGauges: () => void;

    // --- NOAA NWPS ---
    /** River flood stages and official forecasts. Past now, the gauges follow the timeline into the forecast. */
    showRiverStages: boolean;
    toggleRiverStages: () => void;

    // --- Snow/Ice Prob ---
    snowProbState: SnowProbState;
    iceProbState: IceProbState;
    toggleSnowProb: (day: 1 | 2 | 3, threshold: '04' | '08' | '12') => void;
    toggleSnowDay: (day: 1 | 2 | 3) => void;
    toggleIceProb: (day: 1 | 2 | 3) => void;

    // --- Derived / UI ---
    sectionActiveCounts: SectionActiveCounts;
    totalActiveCount: number;
    clearAll: () => void;
}
