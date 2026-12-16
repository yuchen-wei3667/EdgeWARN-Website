import type { ModelDataset } from '@edgewarn/web-utils/models';
import { HOST_UNREACHABLE } from '@edgewarn/web-utils/models';
import type { ModelLayerPhase } from '../Map/maplibre/ModelMapLibreLayer';

/** Whether the last run listing could not reach the data host. */
export const hostUnreachable = (runsError: string | null): boolean => runsError === HOST_UNREACHABLE;

/** What the page tells the person about the frame they asked for, most urgent first. */
type ViewerStatus =
    | { kind: 'host-unreachable' }
    | { kind: 'no-run'; message: string }
    | { kind: 'finding-runs' }
    | { kind: 'step-pending'; nearest: number | null }
    | { kind: 'step-missing'; nearest: number | null }
    | { kind: 'error'; message: string }
    | { kind: 'loading'; done: number; total: number }
    | { kind: 'inputs-loading'; message: string }
    | { kind: 'members-loading'; done: number; total: number }
    | { kind: 'members-partial'; used: number; expected: number }
    | { kind: 'ok' };

interface ViewerStatusInput {
    /** The run listing's error text, if it failed. */
    runsError: string | null;
    /** A run is selected, so there are steps to show. */
    hasRun: boolean;
    /** The step on the bar has been published. */
    stepPublished: boolean;
    /** The published step nearest to the one on the bar, for "go to nearest". */
    nearestPublished: number | null;
    layer: { phase: ModelLayerPhase; message: string | null; done: number; total: number };
    /** Members read so far by a computed ensemble product, while it reads them. */
    loadingMessage?: string | null;
    members?: { done: number; total: number } | null;
    /** How many members the frame on screen was computed from. */
    membersUsed?: { used: number; expected: number } | null;
}

/**
 * The page's one status. A listing that failed to reach the host is its own state, not "no run yet";
 * a step that is not out yet and a step the run does not hold are told apart, and both point at the
 * nearest step that can be drawn.
 */
export function viewerStatus(input: ViewerStatusInput): ViewerStatus {
    const { runsError, hasRun, stepPublished, nearestPublished, layer } = input;
    if (!hasRun) {
        if (hostUnreachable(runsError)) return { kind: 'host-unreachable' };
        if (runsError) return { kind: 'no-run', message: runsError };
        return { kind: 'finding-runs' };
    }
    if (!stepPublished) return { kind: 'step-pending', nearest: nearestPublished };
    if (layer.phase === 'missing') return { kind: 'step-missing', nearest: nearestPublished };
    if (layer.phase === 'error') return { kind: 'error', message: layer.message ?? 'This frame could not be read.' };
    if (layer.phase === 'loading' && input.members) return { kind: 'members-loading', ...input.members };
    if (layer.phase === 'loading' && input.loadingMessage && layer.done === 0) return { kind: 'inputs-loading', message: input.loadingMessage };
    if (layer.phase === 'loading') return { kind: 'loading', done: layer.done, total: layer.total };
    if (input.membersUsed && input.membersUsed.used < input.membersUsed.expected) return { kind: 'members-partial', ...input.membersUsed };
    return { kind: 'ok' };
}

/** The sentence for a status; null when there is nothing to say. */
export function statusText(status: ViewerStatus, dataset: ModelDataset): string | null {
    switch (status.kind) {
        case 'host-unreachable': return `Cannot reach the ${dataset.label} data host. Check your connection; this page retries on its own.`;
        case 'no-run': return `No ${dataset.label} run to show. ${status.message}`;
        case 'finding-runs': return `Finding the newest ${dataset.label} run`;
        case 'step-pending': return 'This step is not published yet';
        case 'step-missing': return 'Not in this run at this step';
        case 'error': return status.message;
        case 'loading': return status.total > 0 ? `Preparing map: ${status.done} of ${status.total} tiles` : 'Preparing forecast';
        case 'inputs-loading': return status.message;
        case 'members-loading': return `Reading members ${status.done} of ${status.total}`;
        case 'members-partial': return `Incomplete: computed from ${status.used} of ${status.expected} members`;
        case 'ok': return null;
    }
}

type ViewerLoadState = 'loading' | 'ready' | 'unavailable';

/**
 * The one word a panel shows for its frame. A frame that can never draw is not "loading", and a frame
 * the layer has not put on screen yet is not "ready", whatever the status says.
 */
export function viewerLoadState(status: ViewerStatus, unavailable: boolean, framePending: boolean): ViewerLoadState {
    if (unavailable) return 'unavailable';
    switch (status.kind) {
        case 'finding-runs': case 'loading': case 'inputs-loading': case 'members-loading': return 'loading';
        case 'ok': case 'members-partial': return framePending ? 'loading' : 'ready';
        default: return 'unavailable';
    }
}

/** Whether the page can offer to jump to a step that can be drawn. */
export function statusAction(status: ViewerStatus): { label: string; index: number } | null {
    if ((status.kind === 'step-pending' || status.kind === 'step-missing') && status.nearest !== null) {
        return { label: 'Go to nearest step', index: status.nearest };
    }
    return null;
}

/** The credit for the data on screen: provider line, and the note that it is a third party's copy. Null for the producer's own data. */
export function dataCredit(dataset: ModelDataset): { attribution: string | null; derived: string | null } | null {
    const { attribution, derivedFrom } = dataset.about;
    if (!attribution && !derivedFrom) return null;
    return { attribution: attribution ?? null, derived: derivedFrom ? `Derived data: ${derivedFrom}` : null };
}
