import { knowsModelField } from '@edgewarn/web-utils/models';
import { getDataset, isMapModelId, MAP_MODEL_IDS, type ModelId } from '@edgewarn/web-utils/models';

/** What the map's URL asks the Models window to show. */
type ModelParams =
    | { ok: true; dataset: ModelId | null; field: string | null }
    | { ok: false; message: string };

/** The models the map offers as the person would name them, for an error line: `HRRR (hrrr), NBM (nbm)`. */
function availableModelsText(): string {
    return MAP_MODEL_IDS.map((id) => `${getDataset(id).label} (${id})`).join(', ');
}

/**
 * Read `?modelDataset=` (a registered model id), `?model=` (a model id, or the field to turn on) and
 * `?field=` (the field to turn on). A model id that is not registered, or that the map does not offer
 * (viewer-only models), is an error to show, never a silent fall back to another model: the layer stays off.
 */
export function parseModelParams(params: { model?: string | null; modelDataset?: string | null; field?: string | null }): ModelParams {
    const model = params.model || null;
    const requested = params.modelDataset || (model !== null && isMapModelId(model) ? model : null);
    if (params.modelDataset && !isMapModelId(params.modelDataset)) {
        return { ok: false, message: `Unknown model "${params.modelDataset}". Available: ${availableModelsText()}.` };
    }
    // `model` that is not a model id is the field to turn on (a current field id or an old RAP name); if it
    // is neither, it was meant as a model that does not exist.
    if (model !== null && !isMapModelId(model) && !params.field && !knowsModelField(model)) {
        return { ok: false, message: `Unknown model "${model}". Available: ${availableModelsText()}.` };
    }
    const field = params.field || (model !== null && !isMapModelId(model) ? model : null);
    return { ok: true, dataset: requested as ModelId | null, field };
}
