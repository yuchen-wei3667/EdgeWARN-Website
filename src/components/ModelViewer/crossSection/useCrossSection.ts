'use client';

import { useEffect, useMemo, useState } from 'react';
import { sectionGrid, sectionRequest, sectionSamples, sectionTarget, type SectionGrid, type SectionLine } from '@/utils/models/crossSection';
import { sectionField, type SectionFieldId } from '@/utils/models/sectionFields';
import type { PointSectionProgress } from '@/utils/models/pointSeriesProtocol';
import { getPointSeriesClient } from '../pointSeries';

/** Where a read is: no run picked yet, sent but not heard from, or the worker's last report. */
export type SectionLoadStep = { stage: 'waiting' } | { stage: 'starting' } | Omit<PointSectionProgress, 'type' | 'id'>;

type CrossSectionState =
    | { kind: 'idle' }
    | { kind: 'unsupported'; message: string }
    /** `grid`: the same line and field at the hour just left, to look at until the new one is in. */
    | { kind: 'loading'; model: string; step: SectionLoadStep; grid: SectionGrid | null }
    | { kind: 'ready'; grid: SectionGrid; kb: number; requests: number }
    | { kind: 'error'; message: string };

interface Args {
    line: SectionLine | null;
    model: string;
    initMs: number | null;
    validMs: number | null;
    /** The hour after `validMs`, read ahead once this one is drawn; null for none. */
    nextValidMs: number | null;
    field: SectionFieldId;
}

/**
 * Reads the cross section for the line on screen whenever the line, model, run, valid time or field changes. A newer
 * request cancels the one in flight, so stepping through hours never queues stale reads. Once a section is drawn, the
 * next hour's is read ahead, so a step forward draws from the worker's memory.
 */
export function useCrossSection({ line, model, initMs, validMs, nextValidMs, field }: Args): CrossSectionState {
    const target = useMemo(() => sectionTarget(model), [model]);
    const samples = useMemo(() => (target && line ? sectionSamples(target.projection, line) : null), [target, line]);
    // What can be told without reading, or the request to make. A new request object is a new read.
    const plan = useMemo((): CrossSectionState | { kind: 'read'; request: ReturnType<typeof sectionRequest> } => {
        if (!line) return { kind: 'idle' };
        if (!target) return { kind: 'unsupported', message: 'This model has no pressure-level copy to cut a section from. Pick another model.' };
        if (!samples) return { kind: 'unsupported', message: `Keep both ends of the line inside the ${target.label} domain.` };
        if (initMs === null || validMs === null) return { kind: 'loading', model: target.label, step: { stage: 'waiting' }, grid: null };
        return { kind: 'read', request: sectionRequest(target, samples, sectionField(field), initMs, validMs) };
    }, [line, target, samples, initMs, validMs, field]);
    const [step, setStep] = useState<{ request: unknown; step: SectionLoadStep } | null>(null);
    const [failure, setFailure] = useState<{ request: unknown; message: string } | null>(null);
    const [drawn, setDrawn] = useState<{ request: unknown; samples: unknown; field: SectionFieldId; grid: SectionGrid; kb: number; requests: number } | null>(null);

    useEffect(() => {
        if (plan.kind !== 'read' || !target || !samples) return;
        const { request } = plan;
        const client = getPointSeriesClient();
        if (!client) return;
        const controller = new AbortController();
        const def = sectionField(field);
        client.section(request, controller.signal, ({ stage, done, total, bytes }) => setStep({ request, step: { stage, done, total, bytes } })).then((done) => {
            setDrawn({ request, samples, field, grid: sectionGrid(done, target.levels, samples.km, def), kb: Math.round(done.bytesFetched / 1024), requests: done.requests });
        }, (error: unknown) => {
            if (controller.signal.aborted) return;
            setFailure({ request, message: error instanceof Error ? error.message : String(error) });
        });
        return () => controller.abort();
    }, [plan, target, samples, field]);

    const isDrawn = plan.kind === 'read' && drawn?.request === plan.request;
    useEffect(() => {
        if (!isDrawn || !target || !samples || initMs === null || nextValidMs === null) return;
        const controller = new AbortController();
        // Nothing is shown for it: an hour that is missing or fails says so when it is stepped to.
        getPointSeriesClient()?.section(sectionRequest(target, samples, sectionField(field), initMs, nextValidMs), controller.signal).catch(() => {});
        return () => controller.abort();
    }, [isDrawn, target, samples, field, initMs, nextValidMs]);

    if (plan.kind !== 'read') return plan;
    if (typeof Worker === 'undefined') return { kind: 'error', message: 'This browser cannot run the section reader.' };
    if (drawn && isDrawn) return { kind: 'ready', grid: drawn.grid, kb: drawn.kb, requests: drawn.requests };
    if (failure?.request === plan.request) return { kind: 'error', message: failure.message };
    return {
        kind: 'loading', model: target!.label, step: step?.request === plan.request ? step.step : { stage: 'starting' },
        grid: drawn && drawn.samples === samples && drawn.field === field ? drawn.grid : null,
    };
}
