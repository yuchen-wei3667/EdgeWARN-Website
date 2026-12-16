import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { getDataset, isModelId } from '@edgewarn/web-utils/models';
import { soundingFromMap } from '@/utils/sounding/handoff';

/** The link and its words for the map popup's sounding link: null when no map model has pressure levels. */
interface MapSoundingLink { href: string; label: string }

interface Input {
    /** The model the map shows. */
    modelId: string;
    /** Init time of the run the map shows, or null while it is not known. */
    runInitMs: number | null;
    /** The timeline frame the model field is drawn at (`YYYYMMDD-HHMMSS`). */
    modelTimestamp: string | null;
    lat: number;
    lon: number;
}

export function mapSoundingLink({ modelId, runInitMs, modelTimestamp, lat, lon }: Input): MapSoundingLink | null {
    const frame = modelTimestamp ? parseTimestampUTC(modelTimestamp)?.getTime() ?? null : null;
    // A frame before the run began is an observed one; the sounding then opens on the run's first step.
    const validMs = frame !== null && (runInitMs === null || frame >= runInitMs) ? frame : null;
    const handoff = soundingFromMap({ modelId, runs: runInitMs === null ? {} : { [modelId]: runInitMs }, point: { lat, lon }, validMs });
    if (!handoff.ok) return null;
    const model = handoff.ctx.model;
    return { href: handoff.href, label: `${isModelId(model) ? getDataset(model).shortLabel : model} sounding` };
}
