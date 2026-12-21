'use client';

import { useEffect, useMemo, useState } from 'react';
import { sectionField, sectionGrid, sectionRequest, sectionSamples, sectionTarget, type SectionFieldId, type SectionGrid, type SectionLine } from '@/utils/models/crossSection';
import type { PointSectionProgress } from '@/utils/models/pointSeriesProtocol';
import { getPointSeriesClient } from '../pointSeries';

/** Where a read is: no run picked yet, sent but not heard from, or the worker's last report. */
export type SectionLoadStep = { stage: 'waiting' } | { stage: 'starting' } | Omit<PointSectionProgress, 'type' | 'id'>;

type CrossSectionState =
    | { kind: 'idle' }
    | { kind: 'unsupported'; message: string }
    | { kind: 'loading'; model: string; step: SectionLoadStep }
    | { kind: 'ready'; grid: SectionGrid; kb: number; requests: number }
    | { kind: 'error'; message: string };

interface Args {
    line: SectionLine | null;
    model: string;
    initMs: number | null;
    validMs: number | null;
    field: SectionFieldId;
}

/**
 * Reads the cross section for the line on screen whenever the line, model, run, valid time or field changes. A newer
 * request cancels the one in flight, so stepping through hours never queues stale reads.
 */
export function useCrossSection({ line, model, initMs, validMs, field }: Args): CrossSectionState {
    const target = useMemo(() => sectionTarget(model), [model]);
    const samples = useMemo(() => (target && line ? sectionSamples(target.projection, line) : null), [target, line]);
    // What can be told without reading, or the request to make. A new request object is a new read.
    const plan = useMemo((): CrossSectionState | { kind: 'read'; request: ReturnType<typeof sectionRequest> } => {
        if (!line) return { kind: 'idle' };
        if (!target) return { kind: 'unsupported', message: 'This model has no pressure-level copy to cut a section from. Pick another model.' };
        if (!samples) return { kind: 'unsupported', message: `Keep both ends of the line inside the ${target.label} domain.` };
        if (initMs === null || validMs === null) return { kind: 'loading', model: target.label, step: { stage: 'waiting' } };
        return { kind: 'read', request: sectionRequest(target, samples, sectionField(field), initMs, validMs) };
    }, [line, target, samples, initMs, validMs, field]);
    const [result, setResult] = useState<{ request: unknown; state: CrossSectionState } | null>(null);

    useEffect(() => {
        if (plan.kind !== 'read' || !target || !samples) return;
        const { request } = plan;
        const client = getPointSeriesClient();
        if (!client) return;
        const controller = new AbortController();
        const def = sectionField(field);
        const onProgress = ({ stage, done, total, bytes }: PointSectionProgress) =>
            setResult({ request, state: { kind: 'loading', model: target.label, step: { stage, done, total, bytes } } });
        client.section(request, controller.signal, onProgress).then((done) => {
            setResult({ request, state: { kind: 'ready', grid: sectionGrid(done, target.levels, samples.km, def), kb: Math.round(done.bytesFetched / 1024), requests: done.requests } });
        }, (error: unknown) => {
            if (controller.signal.aborted) return;
            setResult({ request, state: { kind: 'error', message: error instanceof Error ? error.message : String(error) } });
        });
        return () => controller.abort();
    }, [plan, target, samples, field]);

    if (plan.kind !== 'read') return plan;
    if (typeof Worker === 'undefined') return { kind: 'error', message: 'This browser cannot run the section reader.' };
    return result?.request === plan.request ? result.state : { kind: 'loading', model: target!.label, step: { stage: 'starting' } };
}
