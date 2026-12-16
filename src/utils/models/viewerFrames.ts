import type { ModelFrameRef } from '../../components/Map/layers/models/ModelTilePipeline.ts';
import { getModelField, needsForecastStep } from '@edgewarn/web-utils/models';
import type { EnsembleProduct, ModelDataset, ModelId } from '@edgewarn/web-utils/models';
import type { ExceedThreshold } from '@edgewarn/web-utils/models';
import { runCycle, type ModelRunInfo } from '@edgewarn/web-utils/models';

/**
 * Forecast steps of one run, indexed by lead time, for the `/models` page: the pure model behind its step
 * bar, play controls and layer frames. The map's timeline is wall-clock; this one is lead time.
 */

export interface ViewerStep {
    /** Minutes since the cycle: the step's lead time. */
    minutes: number;
    /** Valid time, ms since the epoch. */
    validMs: number;
    /** The object holding it has been published (a pending step is drawn differently). */
    published: boolean;
}

/** Steps the run holds for a field, ascending: the field's own cadence when thinner, no analysis for a windowed field. */
export function viewerSteps(
    dataset: ModelDataset, run: Pick<ModelRunInfo, 'initMs' | 'published'>, fieldId: string | null | undefined,
): ViewerStep[] {
    const cycle = runCycle(run.initMs);
    const def = getModelField(fieldId);
    const first = def && needsForecastStep(def, dataset.id) ? (dataset.minStep + 1) * 60 : 0;
    const minutes = (dataset.fieldSteps(fieldId, cycle) ?? dataset.stepsFor(cycle)).filter((m) => m >= first);
    return minutes.map((m) => ({
        minutes: m,
        validMs: run.initMs + m * 60_000,
        published: dataset.fileIndexOf(m) < run.published,
    }));
}

/** The index of the step at, or nearest to, a lead time (earlier wins a tie); -1 for an empty list. */
export function nearestStepIndex(steps: readonly ViewerStep[], minutes: number): number {
    let best = -1;
    for (let k = 0; k < steps.length; k++) {
        if (best < 0 || Math.abs(steps[k].minutes - minutes) < Math.abs(steps[best].minutes - minutes)) best = k;
    }
    return best;
}

/**
 * The next step to move to from `index` in a direction, skipping steps that are not published yet.
 * Null at either end of the published steps.
 */
export function stepFrom(steps: readonly ViewerStep[], index: number, direction: 1 | -1): number | null {
    for (let k = index + direction; k >= 0 && k < steps.length; k += direction) if (steps[k].published) return k;
    return null;
}

/** The published step nearest to a lead time, for "go to nearest" when a step is missing; null when none is published. */
export function nearestPublishedIndex(steps: readonly ViewerStep[], minutes: number): number | null {
    let best: number | null = null;
    for (let k = 0; k < steps.length; k++) {
        if (!steps[k].published) continue;
        if (best === null || Math.abs(steps[k].minutes - minutes) < Math.abs(steps[best].minutes - minutes)) best = k;
    }
    return best;
}

/** `F+024` for 24 h; `F+006:15` for a quarter-hour step. */
export function leadLabel(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `F+${String(hours).padStart(3, '0')}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

/** The pipeline frame that draws a field at a step of a run. */
export function viewerFrame(
    model: ModelId, product: EnsembleProduct, fieldId: string, initMs: number, minutes: number,
    ensemble: { member?: number; threshold?: ExceedThreshold } = {},
): ModelFrameRef {
    return {
        model, product, fieldId, initMs, minutes,
        ...(product === 'member' && ensemble.member !== undefined ? { member: ensemble.member } : {}),
        ...(product === 'exceed' && ensemble.threshold ? { threshold: ensemble.threshold } : {}),
    };
}

/** Steps to load ahead of the playhead during playback: the next `count` published ones, wrapping to the first at the end. */
export function playbackWindow(steps: readonly ViewerStep[], index: number, count: number): number[] {
    const published = steps.map((s, k) => (s.published ? k : -1)).filter((k) => k >= 0);
    if (!published.length) return [];
    const start = Math.max(0, published.findIndex((k) => k > index));
    const out: number[] = [];
    for (let n = 0; n < Math.min(count, published.length); n++) out.push(published[(start + n) % published.length]);
    return out;
}
