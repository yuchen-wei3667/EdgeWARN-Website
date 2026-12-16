/** The map's time-following observation overlays, part of the layer manager. */
export interface ObsLayerState {
    /** Surface METAR station plots for the map's time. */
    showStationPlots: boolean;
    toggleStationPlots: () => void;
    /** NWS local storm reports and SPC reports of the hour up to the map's time. */
    showStormReports: boolean;
    toggleStormReports: () => void;
    /** Archived warning polygons in effect at a past map time, with their verification. */
    showWarningReplay: boolean;
    toggleWarningReplay: () => void;
    /** GOES GLM flashes and NLDN cloud-to-ground cells of the minutes up to the map's time. */
    showLightning: boolean;
    toggleLightning: () => void;
}
