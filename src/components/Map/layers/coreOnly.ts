import type { LayerStateManager } from '../../../types/layers.ts';

/**
 * The layers only EdgeWARN Core can give the map, for when it runs on MRMS alone. One list, read by the map
 * (`coreOffLayerView`) and the layer picker (`layerBindings`), so the two never disagree.
 */
export const CORE_ONLY_REASON = 'Needs EdgeWARN-Core.';

/** Layer picker toggle rows (`LayerItem.id`) whose data comes from Core. */
export const CORE_ONLY_ROWS: ReadonlySet<string> = new Set(['storm_cells', 'stormprob']);

/**
 * What the map draws without Core: no storm cells or StormProb, and NWS alerts from the IEM warning archive (Warning
 * Replay) in place of Core's alert feed. The person's own choices are untouched, so they come back when Core connects.
 */
export function coreOffLayerView(layers: LayerStateManager): LayerStateManager {
    const replayAlerts = layers.showWarningReplay || layers.showNWSAlerts;
    const counts = layers.sectionActiveCounts;
    // NWS alerts and Warning Replay become one layer: the count drops by one only when both were on.
    const alerts = counts.alerts - (layers.showNWSAlerts && layers.showWarningReplay ? 1 : 0);
    const sectionActiveCounts = { ...counts, edgewarn: 0, alerts };
    return {
        ...layers,
        showStormCells: false,
        showStormProb: false,
        showNWSAlerts: false,
        showWarningReplay: replayAlerts,
        sectionActiveCounts,
        totalActiveCount: layers.totalActiveCount - counts.edgewarn - (counts.alerts - alerts),
    };
}
