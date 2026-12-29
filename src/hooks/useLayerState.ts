'use client';

import { useState, useMemo, useCallback } from 'react';
import { trackEvent } from '@/utils/analytics';
import { useObsLayerState } from './useObsLayerState';
import { deriveRadarSource } from '@/types/layers';
import type { NexradProduct } from '@/types/nexrad';
import { isTdwrSite } from '@/utils/nexrad/tdwr';
import type { StormMotion } from '@/utils/nexrad/velocity';
import { resolveSpcConfig } from '@/utils/spcConfig';
import type { GoesSectorId } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '@/config/goes';
import { useSettings } from './useSettings';
import { fieldsForModel, modelHasField, resolveModelFieldId } from '@edgewarn/web-utils/models';
import { getDataset, initialModelFields, initialModelRuns, MAP_MODEL_IDS, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';
import { nextReliefView, RELIEF_OFF } from '@/components/Map/layers/models/modelRelief';
import type {
    ReliefView,
    SpcConfig,
    SnowProbState,
    IceProbState,
    SectionActiveCounts,
    LayerStateManager,
} from '@/types/layers';

const SNOW_OFF = { '04': false, '08': false, '12': false } as const;
/**
 * Centralized hook for all map overlay layer state.
 *
 * Extracts ~20 individual useState calls and ~6 mutual-exclusion handlers
 * from the map component into a single, self-contained hook.
 *
 * Note: Radar product layers (activeLayers/products) remain in useMapConnection
 * since they're tied to the map connection lifecycle.
 */
export function useLayerState(): LayerStateManager {
    // Opacities and the satellite sector start from Settings › Layers and colours, and follow it when it changes.
    const { settings } = useSettings();
    const defaults = settings.layerOpacity;

    // ── Model fields ─────────────────────────────────────
    const [modelId, setModelId] = useState<ModelId>(MAP_MODEL_IDS[0]);
    const [activeModelField, setActiveModelFieldRaw] = useState<string | null>(null);
    const [lastModelFields, setLastModelFields] = useState<Record<ModelId, string>>(initialModelFields);
    const [modelOpacity, setModelOpacityRaw] = useState(() => defaults.model / 100);
    const [modelRuns, setModelRuns] = useState<Record<ModelId, 'latest' | number>>(initialModelRuns);
    const [modelProduct, setModelProductRaw] = useState<EnsembleProduct>('mean');
    const [showModelBarbs, setShowModelBarbs] = useState(false);
    const [showModelIsobars, setShowModelIsobars] = useState(false);
    const [modelRelief, setModelReliefRaw] = useState<ReliefView>(RELIEF_OFF);
    const setModelRelief = useCallback((patch: Partial<ReliefView>) => setModelReliefRaw((view) => nextReliefView(view, patch)), []);
    const [modelRequestError, setModelRequestError] = useState<string | null>(null);
    const setActiveModelField = useCallback((field: string | null) => {
        const resolved = resolveModelFieldId(field, modelId, modelProduct);
        trackEvent('map_product_change', { product: resolved ?? 'none' });
        setModelRequestError(null);
        setActiveModelFieldRaw(resolved);
        if (resolved) setLastModelFields((all) => ({ ...all, [modelId]: resolved }));
    }, [modelId, modelProduct]);
    /**
     * Switching datasets turns the layer off unless the new dataset offers the field already on, so
     * one field ID can be shared across datasets without drawing the wrong one. `field` switches and
     * turns a field on together, for deep links, where the two must land on the same dataset.
     */
    const changeModel = useCallback((next: ModelId, field?: string | null) => {
        setModelRequestError(null);
        setModelId(next);
        if (field !== undefined) {
            const resolved = resolveModelFieldId(field, next);
            setActiveModelFieldRaw(resolved);
            if (resolved) setLastModelFields((all) => ({ ...all, [next]: resolved }));
            return;
        }
        setActiveModelFieldRaw((current) => (current && modelHasField(current, next) ? current : null));
        setModelProductRaw((p) => (getDataset(next).ensembles.includes(p) ? p : 'mean'));
    }, []);
    const setModelOpacity = useCallback((opacity: number) => setModelOpacityRaw(opacity), []);
    const setModelRun = useCallback((run: 'latest' | number) => {
        trackEvent('map_product_change', { product: run === 'latest' ? 'model_run_latest' : 'model_run_pinned' });
        setModelRuns((all) => ({ ...all, [modelId]: run }));
    }, [modelId]);
    const setModelProduct = useCallback((product: EnsembleProduct) => {
        setModelProductRaw(product);
        setModelRequestError(null);
        setActiveModelFieldRaw((current) => current
            ? resolveModelFieldId(current, modelId, product) ?? fieldsForModel(modelId, product)[0]?.id ?? null
            : null);
    }, [modelId]);
    const toggleModelBarbs = useCallback(() => setShowModelBarbs(prev => !prev), []);
    const toggleModelIsobars = useCallback(() => setShowModelIsobars(prev => !prev), []);

    // ── NEXRAD Station Radar ─────────────────────────────
    const [showNexradRadar, setShowNexradRadarRaw] = useState(false);
    const [nexradOpacity, setNexradOpacityRaw] = useState(0.75);
    const [nexradSiteId, setNexradSiteIdRaw] = useState<string | null>(null);
    const [nexradProduct, setNexradProductRaw] = useState<NexradProduct>('DBZH');
    const [nexradAngle, setNexradAngleRaw] = useState(0.5);
    const [nexradDealias, setNexradDealiasRaw] = useState(true);
    const [nexradStormMotion, setNexradStormMotionRaw] = useState<StormMotion | null>(null);
    const [showTdwrRadar, setShowTdwrRadarRaw] = useState(false);
    const [tdwrOpacity, setTdwrOpacityRaw] = useState(0.75);
    // Switching a layer off closes its station, which ends radar mode; a station of the other network stays open.
    const setShowNexradRadar = useCallback((show: boolean) => {
        if (!show) setNexradSiteIdRaw((open) => (isTdwrSite(open) ? open : null));
        setShowNexradRadarRaw(show);
    }, []);
    const setShowTdwrRadar = useCallback((show: boolean) => {
        if (!show) setNexradSiteIdRaw((open) => (isTdwrSite(open) ? null : open));
        setShowTdwrRadarRaw(show);
    }, []);
    const toggleNexradRadar = useCallback(() => {
        trackEvent('map_layer_toggle', { layer: 'nexrad_radar', visible: !showNexradRadar });
        setShowNexradRadar(!showNexradRadar);
    }, [setShowNexradRadar, showNexradRadar]);
    const toggleTdwrRadar = useCallback(() => {
        trackEvent('map_layer_toggle', { layer: 'tdwr_radar', visible: !showTdwrRadar });
        setShowTdwrRadar(!showTdwrRadar);
    }, [setShowTdwrRadar, showTdwrRadar]);
    const setNexradOpacity = useCallback((opacity: number) => setNexradOpacityRaw(opacity), []);
    const setTdwrOpacity = useCallback((opacity: number) => setTdwrOpacityRaw(opacity), []);
    /** Picking a station starts radar mode with that station's lowest elevation of reflectivity; null closes it. */
    const setNexradSiteId = useCallback((siteId: string | null) => {
        setNexradSiteIdRaw(siteId);
        if (siteId) {
            setNexradProductRaw('DBZH');
            setNexradAngleRaw(0.5);
            // A storm motion belongs to the storms of one radar; the dealiasing choice is the user's and stays.
            setNexradStormMotionRaw(null);
        }
    }, []);
    const setNexradDealias = useCallback((on: boolean) => setNexradDealiasRaw(on), []);
    const setNexradStormMotion = useCallback((motion: StormMotion | null) => setNexradStormMotionRaw(motion), []);
    const setNexradProduct = useCallback((product: NexradProduct) => setNexradProductRaw(product), []);
    const setNexradAngle = useCallback((angle: number) => setNexradAngleRaw(angle), []);
    const radarSource = deriveRadarSource(isTdwrSite(nexradSiteId) ? showTdwrRadar : showNexradRadar, nexradSiteId);

    // ── EdgeWARN ─────────────────────────────────────────
    const [showStormCells, setShowStormCells] = useState(true);
    const toggleStormCells = useCallback(() => setShowStormCells(prev => {
        trackEvent('map_layer_toggle', { layer: 'storm_cells', visible: !prev });
        return !prev;
    }), []);
    const [showStormProb, setShowStormProb] = useState(false);
    const [stormProbOpacity, setStormProbOpacityRaw] = useState(() => defaults.stormProb / 100);
    const [stormProbAvailable, setStormProbAvailable] = useState<boolean | null>(null);
    const toggleStormProb = useCallback(() => setShowStormProb(prev => { trackEvent('map_layer_toggle', { layer: 'stormprob', visible: !prev }); return !prev; }), []);
    const setStormProbOpacity = useCallback((opacity: number) => setStormProbOpacityRaw(opacity), []);
    // ── SPC ──────────────────────────────────────────────
    const [activeSpcDay, setActiveSpcDay] = useState<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | null>(null);
    const [spcConfig, setSpcConfigRaw] = useState<SpcConfig>({
        categorical: true,
        tornado: false,
        hail: false,
        wind: false,
    });
    const [showMCD, setShowMCD] = useState(true);
    const [showWpcMpd, setShowWpcMpd] = useState(true);
    const [showSpcStormReports, setShowSpcStormReports] = useState(false);

    const toggleSpcDay = useCallback((day: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) => {
        setActiveSpcDay(prev => {
            trackEvent('map_layer_toggle', { layer: `spc_day${day}`, visible: prev !== day });
            if (prev === day) return null;
            // Reset config to categorical-only when switching days
            setSpcConfigRaw({ categorical: true, tornado: false, hail: false, wind: false });
            return day;
        });
    }, []);

    const setSpcConfig = useCallback((config: SpcConfig) => {
        setSpcConfigRaw(previous => resolveSpcConfig(previous, config));
    }, []);

    const toggleMCD = useCallback(() => setShowMCD(prev => { trackEvent('map_layer_toggle', { layer: 'spc_mcd', visible: !prev }); return !prev; }), []);
    const toggleWpcMpd = useCallback(() => setShowWpcMpd(prev => { trackEvent('map_layer_toggle', { layer: 'wpc_mpd', visible: !prev }); return !prev; }), []);
    const toggleSpcStormReports = useCallback(() => setShowSpcStormReports(prev => { trackEvent('map_layer_toggle', { layer: 'spc_storm_reports', visible: !prev }); return !prev; }), []);

    // ── Surface ──────────────────────────────────────────
    const [showCoCoRaHS, setShowCoCoRaHS] = useState(false);
    const [showLSR, setShowLSR] = useState(false);
    const [showNWSAlerts, setShowNWSAlertsRaw] = useState(true);
    const [nwsAlertOpacity, setNwsAlertOpacityRaw] = useState(() => defaults.alertFill / 100);
    const [showWpc, setShowWpc] = useState(false);

    const toggleCoCoRaHS = useCallback(() => setShowCoCoRaHS(prev => { trackEvent('map_layer_toggle', { layer: 'cocorahs', visible: !prev }); return !prev; }), []);
    const toggleLSR = useCallback(() => setShowLSR(prev => { trackEvent('map_layer_toggle', { layer: 'lsr', visible: !prev }); return !prev; }), []);
    const toggleNWSAlerts = useCallback(() => setShowNWSAlertsRaw(prev => { trackEvent('map_layer_toggle', { layer: 'nws_alerts', visible: !prev }); return !prev; }), []);
    const setNwsAlertOpacity = useCallback((opacity: number) => setNwsAlertOpacityRaw(opacity), []);
    const setShowNWSAlerts = useCallback((show: boolean) => setShowNWSAlertsRaw(show), []);
    const toggleWpc = useCallback(() => setShowWpc(prev => { trackEvent('map_layer_toggle', { layer: 'wpc_surface', visible: !prev }); return !prev; }), []);

    // ── GOES Satellite (single-select S3 products) ─────
    const [activeGoesProductId, setActiveGoesProductIdRaw] = useState<string | null>(null);
    const [goesOpacity, setGoesOpacityRaw] = useState(() => defaults.satellite / 100);

    const setActiveGoesProductId = useCallback((productId: string | null) => {
        trackEvent('map_product_change', { product: productId ?? 'none' });
        setActiveGoesProductIdRaw(productId);
    }, []);

    const setGoesOpacity = useCallback((opacity: number) => {
        setGoesOpacityRaw(opacity);
    }, []);

    const [goesSatellite, setGoesSatelliteRaw] = useState<GoesSatellite>(() => settings.goesSatellite);
    const setGoesSatellite = useCallback((satellite: GoesSatellite) => {
        trackEvent('map_product_change', { product: `goes_satellite_${satellite}` });
        setGoesSatelliteRaw(satellite);
    }, []);

    const [goesSector, setGoesSectorRaw] = useState<GoesSectorId>(() => settings.goesSector);
    const setGoesSector = useCallback((sector: GoesSectorId) => {
        trackEvent('map_product_change', { product: `goes_sector_${sector}` });
        setGoesSectorRaw(sector);
    }, []);

    // A change in Settings (or the stored settings arriving after the first render) moves the layer to it.
    const [seenDefaults, setSeenDefaults] = useState(defaults);
    if (seenDefaults !== defaults) {
        setSeenDefaults(defaults);
        if (defaults.model !== seenDefaults.model) setModelOpacityRaw(defaults.model / 100);
        if (defaults.stormProb !== seenDefaults.stormProb) setStormProbOpacityRaw(defaults.stormProb / 100);
        if (defaults.alertFill !== seenDefaults.alertFill) setNwsAlertOpacityRaw(defaults.alertFill / 100);
        if (defaults.satellite !== seenDefaults.satellite) setGoesOpacityRaw(defaults.satellite / 100);
    }
    const [seenSatellite, setSeenSatellite] = useState(settings.goesSatellite);
    if (seenSatellite !== settings.goesSatellite) {
        setSeenSatellite(settings.goesSatellite);
        setGoesSatelliteRaw(settings.goesSatellite);
    }
    const [seenSector, setSeenSector] = useState(settings.goesSector);
    if (seenSector !== settings.goesSector) {
        setSeenSector(settings.goesSector);
        setGoesSectorRaw(settings.goesSector);
    }

    // ── WPC ERO (mutually exclusive) ─────────────────────
    const [showWpcEroDay1, setShowWpcEroDay1] = useState(false);
    const [showWpcEroDay2, setShowWpcEroDay2] = useState(false);
    const [showWpcEroDay3, setShowWpcEroDay3] = useState(false);
    const [showWpcEroDay4, setShowWpcEroDay4] = useState(false);
    const [showWpcEroDay5, setShowWpcEroDay5] = useState(false);

    const toggleWpcEroDay = useCallback((day: 1 | 2 | 3 | 4 | 5) => {
        const current = [showWpcEroDay1, showWpcEroDay2, showWpcEroDay3, showWpcEroDay4, showWpcEroDay5][day - 1] ?? false;
        trackEvent('map_layer_toggle', { layer: `wpc_ero_day${day}`, visible: !current });
        setShowWpcEroDay1(prev => day === 1 ? !prev : false);
        setShowWpcEroDay2(prev => day === 2 ? !prev : false);
        setShowWpcEroDay3(prev => day === 3 ? !prev : false);
        setShowWpcEroDay4(prev => day === 4 ? !prev : false);
        setShowWpcEroDay5(prev => day === 5 ? !prev : false);
    }, [showWpcEroDay1, showWpcEroDay2, showWpcEroDay3, showWpcEroDay4, showWpcEroDay5]);

    const [showTropicalCyclones, setShowTropicalCyclones] = useState(false);
    const toggleTropicalCyclones = useCallback(() => setShowTropicalCyclones(prev => {
        trackEvent('map_layer_toggle', { layer: 'tropical_cyclones', visible: !prev });
        return !prev;
    }), []);

    // ── WSSI (mutually exclusive) ────────────────────────
    const [showWssiDay1, setShowWssiDay1] = useState(false);
    const [showWssiDay2, setShowWssiDay2] = useState(false);
    const [showWssiDay3, setShowWssiDay3] = useState(false);

    const toggleWssiDay = useCallback((day: 1 | 2 | 3) => {
        const current = [showWssiDay1, showWssiDay2, showWssiDay3][day - 1] ?? false;
        trackEvent('map_layer_toggle', { layer: `wssi_day${day}`, visible: !current });
        setShowWssiDay1(prev => day === 1 ? !prev : false);
        setShowWssiDay2(prev => day === 2 ? !prev : false);
        setShowWssiDay3(prev => day === 3 ? !prev : false);
    }, [showWssiDay1, showWssiDay2, showWssiDay3]);

    // ── NOHRSC ───────────────────────────────────────────
    const [showNOHRSCDepth, setShowNOHRSCDepth] = useState(false);
    const [showNOHRSCSWE, setShowNOHRSCSWE] = useState(false);
    const [nohrscOpacity, setNohrscOpacityRaw] = useState(0.65);

    const toggleNOHRSCDepth = useCallback(() => setShowNOHRSCDepth(prev => { trackEvent('map_layer_toggle', { layer: 'nohrsc_depth', visible: !prev }); return !prev; }), []);
    const toggleNOHRSCSWE = useCallback(() => setShowNOHRSCSWE(prev => { trackEvent('map_layer_toggle', { layer: 'nohrsc_swe', visible: !prev }); return !prev; }), []);
    const setNohrscOpacity = useCallback((opacity: number) => setNohrscOpacityRaw(opacity), []);

    // ── GIBS raster (sea surface temperature) ────────────
    const [showGibsSst, setShowGibsSst] = useState(false);
    const [gibsOpacity, setGibsOpacityRaw] = useState(0.7);

    const toggleGibsSst = useCallback(() => setShowGibsSst(prev => { trackEvent('map_layer_toggle', { layer: 'gibs_sst', visible: !prev }); return !prev; }), []);
    const setGibsOpacity = useCallback((opacity: number) => setGibsOpacityRaw(opacity), []);

    // ── USGS NWIS stream gauges ──────────────────────────
    const [showUsgsGauges, setShowUsgsGauges] = useState(false);

    const toggleUsgsGauges = useCallback(() => setShowUsgsGauges(prev => { trackEvent('map_layer_toggle', { layer: 'usgs_gauges', visible: !prev }); return !prev; }), []);

    // ── NOAA NWPS river stages and forecasts ─────────────
    const [showRiverStages, setShowRiverStages] = useState(false);

    const toggleRiverStages = useCallback(() => setShowRiverStages(prev => { trackEvent('map_layer_toggle', { layer: 'river_stages', visible: !prev }); return !prev; }), []);

    // ── Snow Probability ─────────────────────────────────
    const [snowProbState, setSnowProbState] = useState<SnowProbState>({
        day1: { '04': false, '08': false, '12': false },
        day2: { '04': false, '08': false, '12': false },
        day3: { '04': false, '08': false, '12': false },
    });

    const toggleSnowProb = useCallback((day: 1 | 2 | 3, threshold: '04' | '08' | '12') => {
        const dayKey = `day${day}` as keyof SnowProbState;
        trackEvent('map_layer_toggle', { layer: `snow_prob_${dayKey}_${threshold}`, visible: !snowProbState[dayKey][threshold] });
        setSnowProbState(prev => {
            return {
                // Clear other days (mutually exclusive)
                day1: day === 1 ? { ...prev.day1, [threshold]: !prev.day1[threshold] } : SNOW_OFF,
                day2: day === 2 ? { ...prev.day2, [threshold]: !prev.day2[threshold] } : SNOW_OFF,
                day3: day === 3 ? { ...prev.day3, [threshold]: !prev.day3[threshold] } : SNOW_OFF,
            };
        });
    }, [snowProbState]);

    const toggleSnowDay = useCallback((day: 1 | 2 | 3) => {
        setSnowProbState(prev => {
            const dayKey = `day${day}` as keyof SnowProbState;
            const currentDay = prev[dayKey];
            const anyActive = currentDay['04'] || currentDay['08'] || currentDay['12'];
            trackEvent('map_layer_toggle', { layer: `snow_prob_${dayKey}`, visible: !anyActive });

            // Mutually exclusive: clear all other days
            const base = { day1: SNOW_OFF, day2: SNOW_OFF, day3: SNOW_OFF };
            if (anyActive) {
                return base; // Turn off the active day
            } else {
                return { ...base, [dayKey]: { '04': true, '08': false, '12': false } };
            }
        });
    }, []);

    // ── Ice Probability (mutually exclusive) ─────────────
    const [iceProbState, setIceProbState] = useState<IceProbState>({
        day1: false,
        day2: false,
        day3: false,
    });

    const toggleIceProb = useCallback((day: 1 | 2 | 3) => {
        setIceProbState(prev => {
            const dayKey = `day${day}` as keyof IceProbState;
            const wasActive = prev[dayKey];
            trackEvent('map_layer_toggle', { layer: `ice_prob_${dayKey}`, visible: !wasActive });
            return { day1: false, day2: false, day3: false, [dayKey]: !wasActive };
        });
    }, []);

    // ── Derived state ────────────────────────────────────

    const snowProbDayCount =
        ((snowProbState.day1['04'] || snowProbState.day1['08'] || snowProbState.day1['12']) ? 1 : 0) +
        ((snowProbState.day2['04'] || snowProbState.day2['08'] || snowProbState.day2['12']) ? 1 : 0) +
        ((snowProbState.day3['04'] || snowProbState.day3['08'] || snowProbState.day3['12']) ? 1 : 0);

    const iceProbCount = (iceProbState.day1 ? 1 : 0) + (iceProbState.day2 ? 1 : 0) + (iceProbState.day3 ? 1 : 0);

    const obs = useObsLayerState();
    const { clear: clearObs } = obs;

    const sectionActiveCounts: SectionActiveCounts = useMemo(() => ({
        edgewarn: (showStormCells ? 1 : 0) + (showStormProb ? 1 : 0),
        alerts:
            (showMCD ? 1 : 0) +
            (showWpcMpd ? 1 : 0) +
            (showSpcStormReports ? 1 : 0) +
            (showLSR ? 1 : 0) +
            (showNWSAlerts ? 1 : 0) +
            (showRiverStages ? 1 : 0) +
            obs.counts.alerts,
        observations:
            (showCoCoRaHS ? 1 : 0) +
            (showWpc ? 1 : 0) +
            (showGibsSst ? 1 : 0) +
            (showUsgsGauges ? 1 : 0) +
            obs.counts.observations,
        forecasts:
            (showTropicalCyclones ? 1 : 0) +
            (activeSpcDay !== null ? 1 : 0) +
            (showWpcEroDay1 ? 1 : 0) +
            (showWpcEroDay2 ? 1 : 0) +
            (showWpcEroDay3 ? 1 : 0) +
            (showWpcEroDay4 ? 1 : 0) +
            (showWpcEroDay5 ? 1 : 0),
        winter:
            (showWssiDay1 ? 1 : 0) +
            (showWssiDay2 ? 1 : 0) +
            (showWssiDay3 ? 1 : 0) +
            (showNOHRSCDepth ? 1 : 0) +
            (showNOHRSCSWE ? 1 : 0) +
            snowProbDayCount +
            iceProbCount,
        satellite:
            (activeGoesProductId ? 1 : 0),
    }), [
        showTropicalCyclones,
        showStormCells, showStormProb,
        activeSpcDay, showMCD, showWpcMpd, showSpcStormReports, showWpcEroDay1, showWpcEroDay2, showWpcEroDay3, showWpcEroDay4, showWpcEroDay5,
        showCoCoRaHS, showLSR, showNWSAlerts, showWpc, showGibsSst, showUsgsGauges, showRiverStages,
        showWssiDay1, showWssiDay2, showWssiDay3,
        showNOHRSCDepth, showNOHRSCSWE, snowProbDayCount, iceProbCount,
        activeGoesProductId, obs.counts,
    ]);

    const totalActiveCount =
        sectionActiveCounts.edgewarn +
        sectionActiveCounts.alerts +
        sectionActiveCounts.observations +
        sectionActiveCounts.forecasts +
        sectionActiveCounts.winter +
        sectionActiveCounts.satellite;

    // ── clearAll ─────────────────────────────────────────
    const clearAll = useCallback(() => {
        setShowNexradRadarRaw(false);
        setShowTdwrRadarRaw(false);
        setNexradSiteIdRaw(null);
        setShowStormCells(false);
        setShowStormProb(false);
        setShowTropicalCyclones(false);
        setActiveSpcDay(null);
        setSpcConfigRaw({ categorical: true, tornado: false, hail: false, wind: false });
        setShowMCD(false);
        setShowWpcMpd(false);
        setShowSpcStormReports(false);
        setShowCoCoRaHS(false);
        setShowLSR(false);
        setShowNWSAlertsRaw(false);
        setShowWpc(false);
        setShowWpcEroDay1(false);
        setShowWpcEroDay2(false);
        setShowWpcEroDay3(false);
        setShowWpcEroDay4(false);
        setShowWpcEroDay5(false);
        setShowWssiDay1(false);
        setShowWssiDay2(false);
        setShowWssiDay3(false);
        setShowNOHRSCDepth(false);
        setShowNOHRSCSWE(false);
        setShowGibsSst(false);
        setShowUsgsGauges(false);
        setShowRiverStages(false);
        setSnowProbState({
            day1: { '04': false, '08': false, '12': false },
            day2: { '04': false, '08': false, '12': false },
            day3: { '04': false, '08': false, '12': false },
        });
        setIceProbState({ day1: false, day2: false, day3: false });
        setActiveGoesProductIdRaw(null);
        clearObs();
    }, [clearObs]);

    return {
        // Models
        modelId, activeModelField, lastModelFields, modelOpacity, modelRuns,
        modelProduct, showModelBarbs, showModelIsobars, modelRelief, setModelRelief, modelRequestError, setModelRequestError,
        setModelId: changeModel, setActiveModelField, setModelOpacity, setModelRun, setModelProduct, toggleModelBarbs, toggleModelIsobars,
        // NEXRAD
        showNexradRadar, nexradOpacity, toggleNexradRadar, setShowNexradRadar, setNexradOpacity,
        showTdwrRadar, tdwrOpacity, toggleTdwrRadar, setShowTdwrRadar, setTdwrOpacity,
        nexradSiteId, nexradProduct, nexradAngle, radarSource, setNexradSiteId, setNexradProduct, setNexradAngle,
        nexradDealias, setNexradDealias, nexradStormMotion, setNexradStormMotion,
        // EdgeWARN
        showStormCells, toggleStormCells,
        showStormProb, stormProbOpacity, toggleStormProb, setStormProbOpacity, stormProbAvailable, setStormProbAvailable,
        // SPC
        activeSpcDay, spcConfig, showMCD, showWpcMpd, showSpcStormReports,
        toggleSpcDay, setSpcConfig, toggleMCD, toggleWpcMpd, toggleSpcStormReports,
        // Surface
        showCoCoRaHS, showLSR, showNWSAlerts, nwsAlertOpacity, showWpc,
        toggleCoCoRaHS,toggleLSR, toggleNWSAlerts, setNwsAlertOpacity, setShowNWSAlerts, toggleWpc,
        // GOES
        activeGoesProductId, goesOpacity, goesSatellite, goesSector, setActiveGoesProductId, setGoesOpacity, setGoesSatellite, setGoesSector,
        // ERO
        showWpcEroDay1, showWpcEroDay2, showWpcEroDay3, showWpcEroDay4, showWpcEroDay5, toggleWpcEroDay,
        showTropicalCyclones, toggleTropicalCyclones,
        // WSSI
        showWssiDay1, showWssiDay2, showWssiDay3, toggleWssiDay,
        // NOHRSC
        showNOHRSCDepth, showNOHRSCSWE, nohrscOpacity,
        toggleNOHRSCDepth, toggleNOHRSCSWE, setNohrscOpacity,
        // GIBS
        showGibsSst, gibsOpacity, toggleGibsSst, setGibsOpacity,
        // USGS
        showUsgsGauges, toggleUsgsGauges,
        // NWPS
        showRiverStages, toggleRiverStages,
        // Snow/Ice
        snowProbState, iceProbState,
        toggleSnowProb, toggleSnowDay, toggleIceProb,
        // Station plots, storm reports, warning replay
        ...obs.state,
        // Derived
        sectionActiveCounts, totalActiveCount, clearAll,
    };
}
