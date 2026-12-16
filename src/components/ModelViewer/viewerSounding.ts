import type { ModelId } from '@edgewarn/web-utils/models';
import { soundingFromViewer, type SoundingHandoff } from '@/utils/sounding/handoff';
import type { AnalysisPoint } from './pointAnalysis';

/**
 * The sounding for the point held on the map: the panel's model, run and field at the valid time on screen. Null while no point
 * is held; a handoff that is not ok says why the model cannot give one (the disabled button's title).
 */
export function viewerSounding(
    panel: { model: ModelId; run: 'latest' | number; field: string; initMs: number | null },
    point: AnalysisPoint | null,
    validMs: number | null,
): SoundingHandoff | null {
    if (!point) return null;
    // The run in view, by its init time, so the sounding opens on the run the person was looking at rather than a newer one.
    const run = panel.initMs ?? panel.run;
    return soundingFromViewer({ model: panel.model, run, field: panel.field }, { lat: point.lat, lon: point.lng }, validMs);
}
