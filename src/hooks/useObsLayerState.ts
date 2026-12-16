'use client';

import { useCallback, useMemo, useState } from 'react';
import { trackEvent } from '@/utils/analytics';
import type { ObsLayerState } from '@/types/obsLayers';

/** The observation overlays' switches, what they add to the section counts, and a reset for Clear all. */
export function useObsLayerState(): { state: ObsLayerState; counts: { alerts: number; observations: number }; clear: () => void } {
    const [showStationPlots, setShowStationPlots] = useState(false);
    const [showStormReports, setShowStormReports] = useState(false);
    const [showWarningReplay, setShowWarningReplay] = useState(false);

    const [showLightning, setShowLightning] = useState(false);

    const toggleLightning = useCallback(() => setShowLightning((previous) => {
        trackEvent('map_layer_toggle', { layer: 'lightning', visible: !previous });
        return !previous;
    }), []);
    const toggleStationPlots = useCallback(() => setShowStationPlots((previous) => {
        trackEvent('map_layer_toggle', { layer: 'station_plots', visible: !previous });
        return !previous;
    }), []);
    const toggleStormReports = useCallback(() => setShowStormReports((previous) => {
        trackEvent('map_layer_toggle', { layer: 'storm_reports', visible: !previous });
        return !previous;
    }), []);
    const toggleWarningReplay = useCallback(() => setShowWarningReplay((previous) => {
        trackEvent('map_layer_toggle', { layer: 'warning_replay', visible: !previous });
        return !previous;
    }), []);

    const clear = useCallback(() => {
        setShowStationPlots(false);
        setShowStormReports(false);
        setShowWarningReplay(false);
        setShowLightning(false);
    }, []);

    const state = useMemo<ObsLayerState>(() => ({
        showStationPlots, toggleStationPlots,
        showStormReports, toggleStormReports,
        showWarningReplay, toggleWarningReplay,
        showLightning, toggleLightning,
    }), [showStationPlots, toggleStationPlots, showStormReports, toggleStormReports, showWarningReplay, toggleWarningReplay, showLightning, toggleLightning]);
    const counts = useMemo(() => ({
        alerts: (showStormReports ? 1 : 0) + (showWarningReplay ? 1 : 0),
        observations: (showStationPlots ? 1 : 0) + (showLightning ? 1 : 0),
    }), [showStationPlots, showStormReports, showWarningReplay, showLightning]);

    return { state, counts, clear };
}
