import { jobProgress, type ExportJobState } from './job.ts';

type AutomationStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled';

interface AutomationInputs {
    /** Problems with the link itself; any of them stops the export. */
    issues: readonly string[];
    /** Why there is nothing to export yet (null when ready). */
    reason: string | null;
    /** The reason is only that data is still loading. */
    waiting: boolean;
    autostart: boolean;
    jobState: ExportJobState | null;
    running: boolean;
    hasResult: boolean;
}

/**
 * What the page tells a script, as the values of `data-export-status`, `data-export-progress` and `data-export-error`.
 * A page that has not started yet reads `running` when it will start by itself and `idle` when it waits for a click.
 */
export function automationStatus({ issues, reason, waiting, autostart, jobState, running, hasResult }: AutomationInputs): { status: AutomationStatus; progress: number; error: string } {
    if (issues.length) return { status: 'error', progress: 0, error: issues.join(' ') };
    if (hasResult) return { status: 'done', progress: 1, error: '' };
    if (jobState?.phase === 'error') return { status: 'error', progress: jobState ? jobProgress(jobState) : 0, error: jobState.error ?? 'The export failed.' };
    if (jobState?.phase === 'cancelled') return { status: 'cancelled', progress: jobState ? jobProgress(jobState) : 0, error: '' };
    if (running) return { status: 'running', progress: jobState ? jobProgress(jobState) : 0, error: '' };
    if (reason && !waiting) return { status: 'error', progress: 0, error: reason };
    return { status: autostart ? 'running' : 'idle', progress: 0, error: '' };
}
