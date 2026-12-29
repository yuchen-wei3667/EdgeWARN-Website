import type { LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import type { LayerFamily, LayerItem } from './buildLayerFamilies';
import { STORMPROB_COMING_SOON } from '@/config/stormProb';
import { LIVE_ONLY_FAMILIES, LIVE_ONLY_REASON, LIVE_ONLY_ROWS } from '../../../Map/archive/liveOnly';
import { CORE_ONLY_REASON, CORE_ONLY_ROWS } from '../../../Map/layers/coreOnly';

export interface OpacityBinding {
    value: number;
    set: (value: number) => void;
}

/** What a family row needs from the app's layer state. All changes go through the existing setters. */
interface FamilyBinding {
    /** The product showing now, or null when the family is off. */
    activeId: string | null;
    select: (productId: string) => void;
    clear: () => void;
    opacity?: OpacityBinding;
    /** Why the row cannot be switched on right now, shown in place of its controls. */
    disabledReason?: string;
}

interface ToggleBinding {
    on: boolean;
    toggle: () => void;
    opacity?: OpacityBinding;
    disabledReason?: string;
}

/** MRMS radar is off while a NEXRAD or TDWR station is open: the bar counts that station's volumes instead. */
export const MRMS_OFF_WHILE_STATION = 'Off while a station is on. Close the station to use MRMS.';

export interface LayerBindingInput {
    layerState: LayerStateManager;
    activeLayers: Record<string, LayerState>;
    onLayerToggle: (product: string) => void;
    onOpacityChange: (product: string, opacity: number) => void;
    /** 'nexrad' while a station is open. Defaults to 'mrms'. */
    radarSource?: 'mrms' | 'nexrad';
    /** Archive mode: the live-only rows are disabled and say why. */
    archive?: boolean;
    /** The map runs without EdgeWARN Core: the rows that need it are disabled and say why. */
    coreOff?: boolean;
}

/** `radar:` rows other than GOES-backed ones are MRMS mosaics. */
const isMrmsRadarId = (product: string) => !/^(goes|GOES)|^C\d{2}$/.test(product);

const dayOf = (productId: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 => Number(productId.match(/(\d+)$/)![1]) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export function familyBinding(family: LayerFamily, input: LayerBindingInput): FamilyBinding {
    const { layerState: s, activeLayers, onLayerToggle, onOpacityChange } = input;
    const ids = family.products.map((product) => product.id);
    const within = (id: string | null): string | null => (id && ids.includes(id) ? id : null);
    if (input.archive && LIVE_ONLY_FAMILIES.has(family.source)) {
        return { activeId: null, select: () => {}, clear: () => {}, disabledReason: LIVE_ONLY_REASON };
    }

    switch (family.source) {
        case 'mrms': {
            if (input.radarSource === 'nexrad') {
                return { activeId: null, select: () => {}, clear: () => {}, disabledReason: MRMS_OFF_WHILE_STATION };
            }
            // Showing a product hides the other radar products (the app's toggle handles that), so selecting
            // one is a toggle only when it is not already the one showing.
            const activeId = ids.find((id) => activeLayers[id]?.visible) ?? null;
            return {
                activeId,
                select: (id) => { if (id !== activeId) onLayerToggle(id); },
                clear: () => { if (activeId) onLayerToggle(activeId); },
                opacity: activeId ? { value: activeLayers[activeId].opacity, set: (value) => onOpacityChange(activeId, value) } : undefined,
            };
        }
        case 'goes': {
            const activeId = within(s.activeGoesProductId);
            return {
                activeId,
                select: (id) => s.setActiveGoesProductId(id),
                clear: () => s.setActiveGoesProductId(null),
                opacity: activeId ? { value: s.goesOpacity, set: s.setGoesOpacity } : undefined,
            };
        }
        case 'spc': {
            const activeId = s.activeSpcDay ? `spc_day${s.activeSpcDay}` : null;
            return {
                activeId,
                select: (id) => { if (id !== activeId) s.toggleSpcDay(dayOf(id)); },
                clear: () => { if (s.activeSpcDay) s.toggleSpcDay(s.activeSpcDay); },
            };
        }
        case 'ero': {
            const flags = [s.showWpcEroDay1, s.showWpcEroDay2, s.showWpcEroDay3, s.showWpcEroDay4, s.showWpcEroDay5];
            const day = flags.findIndex(Boolean) + 1;
            const activeId = day > 0 ? `ero_day${day}` : null;
            return {
                activeId,
                select: (id) => { if (id !== activeId) s.toggleWpcEroDay(dayOf(id) as 1 | 2 | 3 | 4 | 5); },
                clear: () => { if (day > 0) s.toggleWpcEroDay(day as 1 | 2 | 3 | 4 | 5); },
            };
        }
        case 'wssi': {
            const flags = [s.showWssiDay1, s.showWssiDay2, s.showWssiDay3];
            const day = flags.findIndex(Boolean) + 1;
            const activeId = day > 0 ? `wssi_day${day}` : null;
            return {
                activeId,
                select: (id) => { if (id !== activeId) s.toggleWssiDay(dayOf(id) as 1 | 2 | 3); },
                clear: () => { if (day > 0) s.toggleWssiDay(day as 1 | 2 | 3); },
            };
        }
        case 'snow': {
            const states = [s.snowProbState.day1, s.snowProbState.day2, s.snowProbState.day3];
            const day = states.findIndex((state) => state['04'] || state['08'] || state['12']) + 1;
            const activeId = day > 0 ? `snow_day${day}` : null;
            return {
                activeId,
                select: (id) => { if (id !== activeId) s.toggleSnowDay(dayOf(id) as 1 | 2 | 3); },
                clear: () => { if (day > 0) s.toggleSnowDay(day as 1 | 2 | 3); },
            };
        }
        case 'ice': {
            const states = [s.iceProbState.day1, s.iceProbState.day2, s.iceProbState.day3];
            const day = states.findIndex(Boolean) + 1;
            const activeId = day > 0 ? `ice_day${day}` : null;
            return {
                activeId,
                select: (id) => { if (id !== activeId) s.toggleIceProb(dayOf(id) as 1 | 2 | 3); },
                clear: () => { if (day > 0) s.toggleIceProb(day as 1 | 2 | 3); },
            };
        }
    }
}

export function toggleBinding(item: LayerItem, input: LayerBindingInput): ToggleBinding {
    const { layerState: s, activeLayers, onLayerToggle, onOpacityChange } = input;
    const flag = (on: boolean, toggle: () => void, opacity?: OpacityBinding): ToggleBinding => ({ on, toggle, opacity: on ? opacity : undefined });

    if (input.archive && LIVE_ONLY_ROWS.has(item.id)) {
        return { on: false, toggle: () => {}, disabledReason: LIVE_ONLY_REASON };
    }
    if (input.coreOff && CORE_ONLY_ROWS.has(item.id)) {
        return { on: false, toggle: () => {}, disabledReason: CORE_ONLY_REASON };
    }
    if (item.id.startsWith('radar:')) {
        const product = item.id.slice('radar:'.length);
        const layer = activeLayers[product];
        if (input.radarSource === 'nexrad' && isMrmsRadarId(product)) {
            return { on: false, toggle: () => {}, disabledReason: MRMS_OFF_WHILE_STATION };
        }
        return flag(!!layer?.visible, () => onLayerToggle(product), layer ? { value: layer.opacity, set: (value) => onOpacityChange(product, value) } : undefined);
    }
    switch (item.id) {
        case 'nexrad_station_radar': return flag(s.showNexradRadar, s.toggleNexradRadar, { value: s.nexradOpacity, set: s.setNexradOpacity });
        case 'tdwr_station_radar': return flag(s.showTdwrRadar, s.toggleTdwrRadar, { value: s.tdwrOpacity, set: s.setTdwrOpacity });
        case 'storm_cells': return flag(s.showStormCells, s.toggleStormCells);
        case 'stormprob':
            if (s.stormProbAvailable === false) return { on: false, toggle: () => {}, disabledReason: STORMPROB_COMING_SOON };
            return flag(s.showStormProb, s.toggleStormProb, { value: s.stormProbOpacity, set: s.setStormProbOpacity });
        case 'nws_alerts': return flag(s.showNWSAlerts, s.toggleNWSAlerts, { value: s.nwsAlertOpacity, set: s.setNwsAlertOpacity });
        case 'lsr': return flag(s.showLSR, s.toggleLSR);
        case 'spc_storm_reports': return flag(s.showSpcStormReports, s.toggleSpcStormReports);
        case 'storm_reports': return flag(s.showStormReports, s.toggleStormReports);
        case 'warning_replay': return flag(s.showWarningReplay, s.toggleWarningReplay);
        case 'mcd': return flag(s.showMCD, s.toggleMCD);
        case 'wpc_mpd': return flag(s.showWpcMpd, s.toggleWpcMpd);
        case 'station_plots': return flag(s.showStationPlots, s.toggleStationPlots);
        case 'lightning': return flag(s.showLightning, s.toggleLightning);
        case 'cocorahs': return flag(s.showCoCoRaHS, s.toggleCoCoRaHS);
        case 'wpc_surface': return flag(s.showWpc, s.toggleWpc);
        case 'tropical_cyclones': return flag(s.showTropicalCyclones, s.toggleTropicalCyclones);
        case 'nohrsc_depth': return flag(s.showNOHRSCDepth, s.toggleNOHRSCDepth, { value: s.nohrscOpacity, set: s.setNohrscOpacity });
        case 'nohrsc_swe': return flag(s.showNOHRSCSWE, s.toggleNOHRSCSWE, { value: s.nohrscOpacity, set: s.setNohrscOpacity });
        case 'gibs_sst': return flag(s.showGibsSst, s.toggleGibsSst, { value: s.gibsOpacity, set: s.setGibsOpacity });
        case 'usgs_gauges': return flag(s.showUsgsGauges, s.toggleUsgsGauges);
        case 'river_stages': return flag(s.showRiverStages, s.toggleRiverStages);
        default: return flag(false, () => {});
    }
}

/** Layers on, counting what the section counters do plus the radar products and the station radars. */
export function countActiveLayers({ layerState, activeLayers }: Pick<LayerBindingInput, 'layerState' | 'activeLayers'>, isGoesProduct: (id: string) => boolean): number {
    const radar = Object.entries(activeLayers).filter(([id, layer]) => layer.visible && !isGoesProduct(id)).length
        + (layerState.showNexradRadar ? 1 : 0) + (layerState.showTdwrRadar ? 1 : 0);
    return layerState.totalActiveCount + radar;
}
