import { SOUNDING_RETURN_ZOOM } from '../../config/sounding.ts';
import { analysisContextParams, parseAnalysisContext, type AnalysisContext } from '../analysisContext.ts';
import { resolveModelFieldId } from '@edgewarn/web-utils/models';
import { getDataset, isModelId, MAP_MODEL_IDS, VIEWER_MODEL_IDS, type ModelId } from '@edgewarn/web-utils/models';
import { serializeViewerParams, type ViewerState } from '../models/viewerParams.ts';

/**
 * The logic of the handoffs between `/models`, the map and `/sounding`, with no page in it: what link a map
 * point or a viewer point makes, which model the map offers, and how a context finds its way back to `/models`. A link
 * carries an `AnalysisContext`; reading one back is `parseAnalysisContext`.
 */

/** @public */
export const SOUNDING_PATH = '/sounding';
const MODELS_PATH = '/models';
const MS_PER_MINUTE = 60_000;

/** @public */
export type SoundingHandoff = { ok: true; ctx: AnalysisContext; href: string } | { ok: false; reason: string };

/** Why a model cannot open a sounding, in a sentence for a disabled button; null when it can. */
export function soundingBlockReason(model: string): string | null {
    if (!isModelId(model)) return `"${model}" is not a model.`;
    const dataset = getDataset(model);
    if (dataset.capabilities.profiles) return null;
    return dataset.ensemble ? 'Soundings are not available for ensembles yet.' : `${dataset.label} has no pressure levels to build a sounding from.`;
}

/** The model the map's sounding link uses: the active one when it has profiles (an hourly parent serves a sub-hourly one), else the first map model that has. */
export function soundingModelForMap(active: string, candidates: readonly string[] = MAP_MODEL_IDS): ModelId | null {
    const usable = (id: string): id is ModelId => isModelId(id) && soundingBlockReason(id) === null;
    return [active, ...candidates].find(usable) ?? null;
}

interface HandoffInput {
    from: NonNullable<AnalysisContext['from']>;
    point: { lat: number; lon: number };
    model: string;
    run: AnalysisContext['run'];
    /** Valid time in ms; null is the run's first step. */
    validMs: number | null;
    field?: string;
}

function handoff({ from, point, model, run, validMs, field }: HandoffInput): SoundingHandoff {
    const reason = soundingBlockReason(model);
    if (reason) return { ok: false, reason };
    const ctx: AnalysisContext = { v: 1, lat: point.lat, lon: point.lon, model, run, validMs, from, ...(field ? { field } : {}) };
    return { ok: true, ctx, href: `${SOUNDING_PATH}?${analysisContextParams(ctx)}` };
}

/** The sounding for a point held on `/models`: the viewer's model, run and field, at the valid time of the step on screen. */
export const soundingFromViewer = (state: Pick<ViewerState, 'model' | 'run' | 'field'>, point: { lat: number; lon: number }, validMs: number | null): SoundingHandoff =>
    handoff({ from: 'models', point, model: state.model, run: state.run, validMs, field: state.field });

/** The sounding for a map point. The model is the active map model, or the first one with profiles; the run is the one the map shows for it. */
export function soundingFromMap(map: { modelId: string; runs: Partial<Record<string, 'latest' | number>>; point: { lat: number; lon: number }; validMs: number | null }): SoundingHandoff {
    const model = soundingModelForMap(map.modelId);
    if (!model) return { ok: false, reason: 'No map model has pressure levels to build a sounding from.' };
    return handoff({ from: 'map', point: map.point, model, run: map.runs[model] ?? 'latest', validMs: map.validMs });
}

/**
 * The `/models` link a sounding returns to: the same model, run and field, centred on the point, at the sounding's valid
 * time when it is after the run. Null when the sounding did not come from `/models` or the model is not one the viewer offers.
 */
export function viewerHrefForContext(ctx: AnalysisContext): string | null {
    if (ctx.from !== 'models' || !isModelId(ctx.model) || !VIEWER_MODEL_IDS.includes(ctx.model)) return null;
    const dataset = getDataset(ctx.model);
    const product = dataset.ensembles[0];
    const leadMinutes = typeof ctx.run === 'number' && ctx.validMs !== null && ctx.validMs >= ctx.run ? Math.round((ctx.validMs - ctx.run) / MS_PER_MINUTE) : null;
    const field = resolveModelFieldId(ctx.field, ctx.model, product) ?? dataset.defaultField;
    return `${MODELS_PATH}?${serializeViewerParams({ model: ctx.model, product, run: ctx.run, field, leadMinutes, view: { lat: ctx.lat, lon: ctx.lon, zoom: SOUNDING_RETURN_ZOOM } })}`;
}

/** A sounding link, absolute or relative, read back into a context; the notes say what was dropped. */
export function parseSoundingHref(href: string): ReturnType<typeof parseAnalysisContext> {
    const query = href.includes('?') ? href.slice(href.indexOf('?') + 1).split('#')[0] : '';
    return parseAnalysisContext(new URLSearchParams(query));
}
