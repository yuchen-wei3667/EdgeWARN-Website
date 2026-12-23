import type { LayerStateManager } from '@/types/layers';

/** The state the overlay tokens read and write. A subset of the layer manager, so tests can pass a small fake. */
type TokenLayers = Pick<LayerStateManager,
    | 'showStormCells' | 'showStormProb' | 'toggleStormProb' | 'showMCD' | 'showWpcMpd' | 'showNWSAlerts' | 'activeSpcDay' | 'showSpcStormReports'
    | 'showCoCoRaHS' | 'showLSR' | 'showWpc'
    | 'showWpcEroDay1' | 'showWpcEroDay2' | 'showWpcEroDay3' | 'showWpcEroDay4' | 'showWpcEroDay5'
    | 'showTropicalCyclones' | 'showWssiDay1' | 'showWssiDay2' | 'showWssiDay3'
    | 'showNOHRSCDepth' | 'showNOHRSCSWE' | 'showGibsSst' | 'showUsgsGauges' | 'showRiverStages' | 'showModelIsobars' | 'showModelBarbs'
    | 'toggleStormCells' | 'toggleMCD' | 'toggleWpcMpd' | 'toggleNWSAlerts' | 'toggleSpcDay' | 'toggleSpcStormReports'
    | 'toggleCoCoRaHS' | 'toggleLSR' | 'toggleWpc' | 'toggleWpcEroDay'
    | 'toggleTropicalCyclones' | 'toggleWssiDay' | 'toggleNOHRSCDepth' | 'toggleNOHRSCSWE'
    | 'toggleGibsSst' | 'toggleUsgsGauges' | 'toggleRiverStages'
    | 'toggleModelIsobars' | 'toggleModelBarbs'
    | 'showStationPlots' | 'toggleStationPlots' | 'showStormReports' | 'toggleStormReports'
    | 'showWarningReplay' | 'toggleWarningReplay' | 'showLightning' | 'toggleLightning'>;

/** The overlay tokens that are on. */
export function readOverlayTokens(layers: TokenLayers): Set<string> {
    const on = new Set<string>();
    const add = (token: string, value: boolean) => { if (value) on.add(token); };
    add('cells', layers.showStormCells);
    add('stormprob', layers.showStormProb);
    add('mcd', layers.showMCD);
    add('mpd', layers.showWpcMpd);
    add('nws', layers.showNWSAlerts);
    if (layers.activeSpcDay !== null) on.add(`spc${layers.activeSpcDay}`);
    add('spc-reports', layers.showSpcStormReports);
    add('cocorahs', layers.showCoCoRaHS);
    add('lsr', layers.showLSR);
    add('wpc', layers.showWpc);
    [layers.showWpcEroDay1, layers.showWpcEroDay2, layers.showWpcEroDay3, layers.showWpcEroDay4, layers.showWpcEroDay5]
        .forEach((value, index) => add(`ero${index + 1}`, value));
    add('tc', layers.showTropicalCyclones);
    [layers.showWssiDay1, layers.showWssiDay2, layers.showWssiDay3].forEach((value, index) => add(`wssi${index + 1}`, value));
    add('nohrsc-depth', layers.showNOHRSCDepth);
    add('nohrsc-swe', layers.showNOHRSCSWE);
    add('sst', layers.showGibsSst);
    add('gauges', layers.showUsgsGauges);
    add('rivers', layers.showRiverStages);
    add('isobars', layers.showModelIsobars);
    add('barbs', layers.showModelBarbs);
    add('plots', layers.showStationPlots);
    add('reports', layers.showStormReports);
    add('replay', layers.showWarningReplay);
    add('lightning', layers.showLightning);
    return on;
}

type Day<N extends number> = N;
const firstWith = (on: ReadonlySet<string>, prefix: string, count: number): number | null => {
    for (let day = 1; day <= count; day += 1) if (on.has(`${prefix}${day}`)) return day;
    return null;
};

/**
 * Make the overlays match `wanted` by calling the same toggles the layer picker uses. A group that allows one
 * day at a time (SPC, ERO, WSSI) is turned off by toggling the day that is on, then the wanted day is toggled on.
 */
export function applyOverlayTokens(layers: TokenLayers, wanted: ReadonlySet<string>): void {
    const flip = (token: string, current: boolean, toggle: () => void) => { if (wanted.has(token) !== current) toggle(); };
    flip('cells', layers.showStormCells, layers.toggleStormCells);
    flip('stormprob', layers.showStormProb, layers.toggleStormProb);
    flip('mcd', layers.showMCD, layers.toggleMCD);
    flip('mpd', layers.showWpcMpd, layers.toggleWpcMpd);
    flip('nws', layers.showNWSAlerts, layers.toggleNWSAlerts);
    flip('spc-reports', layers.showSpcStormReports, layers.toggleSpcStormReports);
    flip('cocorahs', layers.showCoCoRaHS, layers.toggleCoCoRaHS);
    flip('lsr', layers.showLSR, layers.toggleLSR);
    flip('wpc', layers.showWpc, layers.toggleWpc);
    flip('tc', layers.showTropicalCyclones, layers.toggleTropicalCyclones);
    flip('nohrsc-depth', layers.showNOHRSCDepth, layers.toggleNOHRSCDepth);
    flip('nohrsc-swe', layers.showNOHRSCSWE, layers.toggleNOHRSCSWE);
    flip('sst', layers.showGibsSst, layers.toggleGibsSst);
    flip('gauges', layers.showUsgsGauges, layers.toggleUsgsGauges);
    flip('rivers', layers.showRiverStages, layers.toggleRiverStages);
    flip('isobars', layers.showModelIsobars, layers.toggleModelIsobars);
    flip('barbs', layers.showModelBarbs, layers.toggleModelBarbs);
    flip('plots', layers.showStationPlots, layers.toggleStationPlots);
    flip('reports', layers.showStormReports, layers.toggleStormReports);
    flip('replay', layers.showWarningReplay, layers.toggleWarningReplay);
    flip('lightning', layers.showLightning, layers.toggleLightning);

    const spc = firstWith(wanted, 'spc', 8);
    if (spc !== layers.activeSpcDay) layers.toggleSpcDay((spc ?? layers.activeSpcDay) as Day<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8>);

    const eroNow = [layers.showWpcEroDay1, layers.showWpcEroDay2, layers.showWpcEroDay3, layers.showWpcEroDay4, layers.showWpcEroDay5].indexOf(true) + 1 || null;
    const ero = firstWith(wanted, 'ero', 5);
    if (ero !== eroNow) layers.toggleWpcEroDay((ero ?? eroNow) as Day<1 | 2 | 3 | 4 | 5>);

    const wssiNow = [layers.showWssiDay1, layers.showWssiDay2, layers.showWssiDay3].indexOf(true) + 1 || null;
    const wssi = firstWith(wanted, 'wssi', 3);
    if (wssi !== wssiNow) layers.toggleWssiDay((wssi ?? wssiNow) as Day<1 | 2 | 3>);
}
