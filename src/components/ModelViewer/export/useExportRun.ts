'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXPORT_LIMITS } from '@/config/models/export';
import { exportFileName } from '@/utils/models/export/compose';
import type { ExportJobState } from '@/utils/models/export/job';
import { planExport } from '@/utils/models/export/plan';
import { toPanelEntry, type ExportSettings } from '@/utils/models/export/settings';
import type { ViewerStep } from '@/utils/models/viewerFrames';
import { usePanelCatalog } from '../useViewerPanel';
import type { ComparisonPanel, PanelEntry, PanelSelection } from '../viewerComparison';
import type { ExportJobSpec } from './ExportRenderer';
import type { ExportJobResult } from './useExportJob';

type ExportResult = { url: string; name: string; video: boolean };

interface Options {
    settings: ExportSettings;
    /** The panel read while the source cannot be built yet (a blend with too few models). */
    fallback: PanelSelection;
    /** The viewer's comparison, for `source.kind === 'active'`; null where there is none. */
    activeCompare: ComparisonPanel | null;
    storm: string | null;
    /** False holds back every data request (a link that has not been checked yet). */
    enabled?: boolean;
    /** Fail instead of using the other video container when the browser cannot encode the format. */
    strictFormat?: boolean;
    /**
     * Settles times the settings leave open once the run's steps are known. Must be stable between renders.
     * Its settings replace the input; its error becomes the reason there is nothing to export.
     */
    resolveTimes?: (settings: ExportSettings, steps: readonly ViewerStep[]) => { settings: ExportSettings; error: string | null };
}

const FINDING = 'Finding the run…';

/**
 * One export from settings to a file: the panel catalog, the plan, the job state and the finished file with its
 * lifetime (replaced on a new run, freed after `resultTtlMs` and on unmount). The studio and `/automation/models`
 * both use it; each renders `<ExportRenderer job={job} …/>` while `job` is set.
 */
export function useExportRun({ settings: input, fallback, activeCompare, storm, enabled = true, strictFormat = false, resolveTimes }: Options) {
    // A blend entry is a new comparison on every call, so it is made once per source.
    const { entry, entryError } = useMemo((): { entry: PanelEntry | null; entryError: string | null } => {
        try {
            return { entry: toPanelEntry(input, activeCompare), entryError: null };
        } catch (error) {
            return { entry: null, entryError: error instanceof Error ? error.message : String(error) };
        }
        // Only the source decides the entry.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [input.source, activeCompare]);
    const catalog = usePanelCatalog(entry ?? fallback, enabled && entry !== null, storm);
    const resolved = useMemo(
        () => (resolveTimes && catalog.steps.length ? resolveTimes(input, catalog.steps) : { settings: input, error: null }),
        [resolveTimes, input, catalog.steps],
    );
    const settings = resolved.settings;
    const plan = useMemo(
        () => planExport(settings, entry, catalog.steps, { fallbackModel: fallback.model, strictFormat }),
        [settings, entry, catalog.steps, fallback.model, strictFormat],
    );
    const reason = entryError ?? plan.domainError ?? (catalog.finding ? FINDING : resolved.error ?? plan.timeError);
    const spec = reason ? null : plan.spec;

    const [job, setJob] = useState<ExportJobSpec | null>(null);
    const [jobState, setJobState] = useState<ExportJobState | null>(null);
    const [result, setResult] = useState<ExportResult | null>(null);
    const [expired, setExpired] = useState(false);

    const start = useCallback(() => {
        if (!spec) return;
        setResult(current => { if (current) URL.revokeObjectURL(current.url); return null; });
        setExpired(false);
        setJobState(null);
        setJob(spec);
    }, [spec]);
    const onState = useCallback((state: ExportJobState) => {
        setJobState(state);
        if (state.phase === 'error') setJob(null);
    }, []);
    const onFail = useCallback((message: string) => {
        setJobState(state => (state ? { ...state, phase: 'error', error: message } : { phase: 'error', times: [], index: 0, error: message }));
        setJob(null);
    }, []);
    const jobRef = useRef(job);
    useEffect(() => { jobRef.current = job; }, [job]);
    const onDone = useCallback(({ blob, ext }: ExportJobResult) => {
        const current = jobRef.current;
        if (!current) return;
        setResult({ url: URL.createObjectURL(blob), name: exportFileName(current.entry, current.times, ext), video: current.mode === 'video' });
        setJob(null);
    }, []);
    const cancel = useCallback(() => {
        setJob(null);
        setJobState(state => (state ? { ...state, phase: 'cancelled' } : null));
    }, []);
    /** Drops a finished or stopped export and its file. */
    const dismiss = useCallback(() => {
        setResult(current => { if (current) URL.revokeObjectURL(current.url); return null; });
        setJobState(null);
    }, []);

    // A finished export is kept for a limited time; after that its file is freed.
    useEffect(() => {
        if (!result) return;
        const url = result.url;
        const timer = window.setTimeout(() => {
            URL.revokeObjectURL(url);
            setResult(null);
            setJobState(null);
            setExpired(true);
        }, EXPORT_LIMITS.resultTtlMs);
        return () => window.clearTimeout(timer);
    }, [result]);
    const resultUrl = useRef<string | null>(null);
    useEffect(() => { resultUrl.current = result?.url ?? null; }, [result]);
    useEffect(() => () => { if (resultUrl.current) URL.revokeObjectURL(resultUrl.current); }, []);

    return { entry, catalog, plan, settings, reason, spec, job, jobState, result, expired, running: job !== null, start, cancel, dismiss, onState, onFail, onDone };
}
