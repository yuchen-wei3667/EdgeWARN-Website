/**
 * The export job as a pure state machine. The renderer reports what it sees (frame drawable or failed, basemap idle,
 * frame drawn, frame captured, file finished) and the reducer decides the next phase; the hook only wires events to
 * effects. Each frame goes loading → drawing → capturing, then the next frame or, after the last, finishing.
 */

export type ExportJobPhase = 'loading' | 'drawing' | 'capturing' | 'finishing' | 'done' | 'error' | 'cancelled';

export interface ExportJobState {
    phase: ExportJobPhase;
    /** Valid times to render, ms. */
    times: readonly number[];
    /** Frame being worked on. */
    index: number;
    error: string | null;
}

export type ExportJobEvent =
    /** What the export map shows for the current frame. `failed` means the layer gave up on it. */
    | { type: 'observe'; drawable: boolean; failed: boolean; basemapIdle: boolean }
    | { type: 'drawn' }
    | { type: 'captured' }
    | { type: 'finished' }
    | { type: 'cancel' }
    | { type: 'fail'; message: string };

const TERMINAL: ReadonlySet<ExportJobPhase> = new Set(['done', 'error', 'cancelled']);
export const isJobRunning = (state: ExportJobState) => !TERMINAL.has(state.phase);

const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function startExportJob(times: readonly number[]): ExportJobState {
    if (times.length === 0) return { phase: 'error', times, index: 0, error: 'Nothing to export.' };
    return { phase: 'loading', times, index: 0, error: null };
}

export function exportJobReducer(state: ExportJobState, event: ExportJobEvent): ExportJobState {
    if (!isJobRunning(state)) return state;
    switch (event.type) {
        case 'cancel': return { ...state, phase: 'cancelled' };
        case 'fail': return { ...state, phase: 'error', error: event.message };
        case 'observe':
            if (state.phase !== 'loading') return state;
            // A missing frame stops the job rather than leaving a gap in the video.
            if (event.failed) return { ...state, phase: 'error', error: `No data could be read for ${utc.format(state.times[state.index])} UTC.` };
            return event.drawable && event.basemapIdle ? { ...state, phase: 'drawing' } : state;
        case 'drawn': return state.phase === 'drawing' ? { ...state, phase: 'capturing' } : state;
        case 'captured':
            if (state.phase !== 'capturing') return state;
            return state.index + 1 < state.times.length ? { ...state, phase: 'loading', index: state.index + 1 } : { ...state, phase: 'finishing' };
        case 'finished': return state.phase === 'finishing' ? { ...state, phase: 'done' } : state;
    }
}

/** The progress line: `Frame 7 of 36 · loading data`, then `drawing`, then `Finishing MP4`. */
export function jobProgressText(state: ExportJobState, format: string): string {
    const frame = `Frame ${state.index + 1} of ${state.times.length}`;
    switch (state.phase) {
        case 'loading': return `${frame} · loading data`;
        case 'drawing':
        case 'capturing': return `${frame} · drawing`;
        case 'finishing': return `Finishing ${format}`;
        case 'done': return 'Done';
        case 'cancelled': return 'Cancelled';
        case 'error': return state.error ?? 'Export failed';
    }
}

/** Share of the job done, 0-1, for the progress bar. */
export function jobProgress(state: ExportJobState): number {
    if (state.phase === 'done') return 1;
    const total = state.times.length;
    if (!total) return 0;
    const done = state.index + (state.phase === 'capturing' ? 0.5 : 0) + (state.phase === 'finishing' ? 1 : 0);
    return Math.min(1, done / (total + 1));
}
