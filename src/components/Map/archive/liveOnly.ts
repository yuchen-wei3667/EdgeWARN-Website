import type { IceProbState, LayerStateManager, SnowProbDayState } from '../../../types/layers.ts';

/**
 * The layers archive mode cannot show. Each reads only the current feed (EdgeWARN Core, a product's latest
 * issue, a live gauge reading), so a past window would show today's data. One list, read by the map
 * (`archiveLayerView`) and the layer picker (`layerBindings`), so the two never disagree.
 */
export const LIVE_ONLY_REASON = 'Live only. Press LIVE to use it.';

/** Layer picker toggle rows (`LayerItem.id`) with no archive. */
export const LIVE_ONLY_ROWS: ReadonlySet<string> = new Set([
    'storm_cells', 'stormprob', 'mcd', 'wpc_mpd', 'spc_storm_reports', 'station_plots', 'wpc_surface',
    'tropical_cyclones', 'nohrsc_depth', 'nohrsc_swe', 'gibs_sst', 'usgs_gauges', 'river_stages',
]);

/** Layer picker families (`LayerFamily.source`) with no archive: the outlooks, which only have today's issue. */
export const LIVE_ONLY_FAMILIES: ReadonlySet<string> = new Set(['spc', 'ero', 'wssi', 'snow', 'ice']);

const SNOW_OFF: SnowProbDayState = { '04': false, '08': false, '12': false };
const ICE_OFF: IceProbState = { day1: false, day2: false, day3: false };

/**
 * What the map draws in archive mode: the live-only layers off, NWS alerts from the IEM warning archive (Warning
 * Replay) in place of EdgeWARN's feed, and no model field. The setters are the real ones, and the person's own
 * choices are untouched, so LIVE brings every layer back as it was.
 */
export function archiveLayerView(layers: LayerStateManager): LayerStateManager {
    const view: LayerStateManager = {
        ...layers,
        showStormCells: false,
        showStormProb: false,
        showMCD: false,
        showWpcMpd: false,
        showSpcStormReports: false,
        showStationPlots: false,
        showWpc: false,
        showTropicalCyclones: false,
        showNOHRSCDepth: false,
        showNOHRSCSWE: false,
        showGibsSst: false,
        showUsgsGauges: false,
        showRiverStages: false,
        activeSpcDay: null,
        showWpcEroDay1: false,
        showWpcEroDay2: false,
        showWpcEroDay3: false,
        showWpcEroDay4: false,
        showWpcEroDay5: false,
        showWssiDay1: false,
        showWssiDay2: false,
        showWssiDay3: false,
        snowProbState: { day1: SNOW_OFF, day2: SNOW_OFF, day3: SNOW_OFF },
        iceProbState: ICE_OFF,
        showNWSAlerts: false,
        showWarningReplay: layers.showWarningReplay || layers.showNWSAlerts,
        activeModelField: null,
        showModelIsobars: false,
        showModelBarbs: false,
    };
    const sectionActiveCounts = {
        edgewarn: 0,
        alerts:
            (view.showLSR ? 1 : 0) +
            (view.showStormReports ? 1 : 0) +
            (view.showWarningReplay ? 1 : 0),
        observations:
            (view.showCoCoRaHS ? 1 : 0) +
            (view.showStationPlots ? 1 : 0) +
            (view.showLightning ? 1 : 0),
        forecasts: 0,
        winter: 0,
        satellite: view.activeGoesProductId ? 1 : 0,
    };
    const totalActiveCount =
        sectionActiveCounts.edgewarn +
        sectionActiveCounts.alerts +
        sectionActiveCounts.observations +
        sectionActiveCounts.forecasts +
        sectionActiveCounts.winter +
        sectionActiveCounts.satellite;
    return { ...view, sectionActiveCounts, totalActiveCount };
}
