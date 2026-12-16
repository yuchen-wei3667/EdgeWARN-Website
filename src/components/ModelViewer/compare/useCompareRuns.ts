'use client';

import { useEffect, useState } from 'react';
import { MODEL_RELIST_MS } from '@/config/models';
import { resolveRuns } from '@edgewarn/web-utils/models';
import type { ComparisonSpec, OperandId } from '@/utils/models/compare/types';
import { getDataset, type ModelId } from '@edgewarn/web-utils/models';
import { countPublishedSteps, findNewestRun, rangeProbe, type ModelRunInfo } from '@edgewarn/web-utils/models';
import { runMemory } from '@/utils/models/runCache';

type OperandRuns = Partial<Record<OperandId, ModelRunInfo>>;

interface State { key: string; runs: OperandRuns; error: string | null }

/** Everything that changes which runs a comparison reads. A new run of a model is picked up on the next relist. */
const runsKey = (spec: ComparisonSpec) => JSON.stringify(spec.operands.map(o => [o.id, o.model, o.run]));

/**
 * The run each operand of a comparison reads: the newest of its model, a pinned cycle, or an older cycle probed directly,
 * so a 24 h offset does not depend on the six cycles the picker lists. Relists like `useModelRuns`.
 */
export function useCompareRuns(spec: ComparisonSpec | null, enabled: boolean): { runs: OperandRuns; loading: boolean; error: string | null } {
    const key = spec ? runsKey(spec) : '';
    const [state, setState] = useState<State>({ key: '', runs: {}, error: null });
    useEffect(() => {
        if (!enabled || !spec) return;
        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const newest: Partial<Record<ModelId, ModelRunInfo>> = {};
        const load = async () => {
            try {
                const models = [...new Set(spec.operands.map(o => o.model))];
                for (const model of models) {
                    const found = await findNewestRun(Date.now(), rangeProbe, signal, getDataset(model), { runs: runMemory });
                    if (found && (!newest[model] || found.initMs >= newest[model]!.initMs)) newest[model] = found;
                }
                if (signal.aborted) return;
                const inits = resolveRuns(spec.operands, Object.fromEntries(models.map(m => [m, newest[m]?.initMs])));
                const runs: OperandRuns = {};
                for (const o of spec.operands) {
                    const initMs = inits[o.id]!;
                    const known = newest[o.model];
                    const published = known?.initMs === initMs ? known.published : await countPublishedSteps(getDataset(o.model), initMs, rangeProbe, signal);
                    if (signal.aborted) return;
                    const dataset = getDataset(o.model);
                    if (published > 0) runs[o.id] = { initMs, maxSteps: dataset.runSteps(new Date(initMs).getUTCHours()), published };
                }
                setState({ key, runs, error: Object.keys(runs).length === spec.operands.length ? null : 'A run in this comparison is not published yet' });
            } catch (error) {
                if (!signal.aborted) setState({ key, runs: {}, error: (error as Error).message });
            } finally {
                if (!signal.aborted) timer = setTimeout(() => { void load(); }, MODEL_RELIST_MS);
            }
        };
        void load();
        return () => { controller.abort(); if (timer) clearTimeout(timer); };
        // The key stands for the spec's run inputs; other fields of it do not change what is listed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, key]);
    const current = state.key === key;
    return { runs: current ? state.runs : {}, loading: enabled && !!spec && (!current), error: current ? state.error : null };
}
