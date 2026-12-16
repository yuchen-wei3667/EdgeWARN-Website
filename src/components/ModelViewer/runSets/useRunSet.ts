'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Colormap } from '@/types';
import { getModelField, resolveModelFieldId } from '@edgewarn/web-utils/models';
import type { ModelDataset } from '@edgewarn/web-utils/models';
import type { ModelRunsState } from '../../Map/hooks/useModelRuns';
import { resolveModelColormap } from '../../Map/layers/models/modelColormap';
import type { useModelViewer } from '../useModelViewer';
import { dprogdtLookups, dprogdtSet } from './runSets';

interface DprogdtArgs {
    dataset: ModelDataset;
    runs: ModelRunsState;
    validMs: number | null;
    count: number;
    fieldId: string;
    pin: 'latest' | number;
    enabled: boolean;
}

/**
 * The dprog/dt set at the valid time from the panel's own run listing. Cycles older than the listing are looked up
 * once each, so a set at a long lead still fills.
 */
export function useDprogdtSet({ dataset, runs, validMs, count, fieldId, pin, enabled }: DprogdtArgs) {
    const listed = runs.runs;
    const entries = useMemo(() => enabled && validMs !== null ? dprogdtSet(dataset, listed, validMs, { count, fieldId, pin }) : [],
        [enabled, dataset, listed, validMs, count, fieldId, pin]);
    const lookupKey = useMemo(() => enabled && validMs !== null ? dprogdtLookups(dataset, listed, validMs, { count, fieldId, pin }).join(',') : '',
        [enabled, dataset, listed, validMs, count, fieldId, pin]);
    const asked = useRef(new Set<string>());
    const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());
    const { lookup } = runs;
    const keys = useMemo(() => lookupKey.split(',').filter(Boolean).map(text => `${dataset.id}|${text}`), [lookupKey, dataset.id]);
    useEffect(() => {
        for (const key of keys) {
            if (asked.current.has(key)) continue;
            asked.current.add(key);
            const done = () => setSettled(current => new Set(current).add(key));
            lookup(Number(key.split('|')[1])).then(done, done);
        }
    }, [keys, lookup]);
    return { entries, looking: keys.some(key => !settled.has(key)) };
}

/** The one legend a run set shares: the field's colour scale, as every map in the set draws it. */
export function useRunSetLegend(viewer: ReturnType<typeof useModelViewer>): Colormap | null {
    const { runSet, model, field, product, colormaps, units } = viewer;
    const kind = runSet?.kind ?? null;
    return useMemo(() => {
        if (!kind) return null;
        const fieldId = kind === 'stamps' ? resolveModelFieldId(field, model, 'member') ?? field : field;
        const def = getModelField(fieldId);
        return def && colormaps.length ? resolveModelColormap(def, colormaps, units, kind === 'stamps' ? 'member' : product).display : null;
    }, [kind, model, field, product, colormaps, units]);
}
