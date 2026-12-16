'use client';

import { useEffect, useState } from 'react';
import type { ModelDataset } from '@edgewarn/web-utils/models';
import { memberIds } from '@edgewarn/web-utils/models';
import { modelFileUrl, rangeProbe, stepIndexOf } from '@edgewarn/web-utils/models';

export function useMemberAvailability(dataset: ModelDataset, initMs: number | undefined, minutes: number | undefined, enabled: boolean) {
    const key = `${dataset.id}|${initMs}|${minutes}`;
    const [result, setResult] = useState<{ key: string; states: Record<number, 'yes' | 'no' | 'error'> } | null>(null);
    useEffect(() => {
        if (!enabled || !dataset.ensemble || dataset.ensemble.addressing !== 'file' || initMs === undefined || minutes === undefined) return;
        const controller = new AbortController();
        const ids = memberIds(dataset.ensemble);
        void Promise.all(ids.map(async id => {
            const url = modelFileUrl(dataset, initMs, 'member', stepIndexOf(dataset, minutes), id);
            const status = await rangeProbe(url, controller.signal);
            return [id, status === true ? 'yes' : status === false ? 'no' : status] as const;
        })).then(entries => { if (!controller.signal.aborted) setResult({ key, states: Object.fromEntries(entries) }); }).catch(() => {});
        return () => controller.abort();
    }, [dataset, initMs, minutes, enabled, key]);
    return result?.key === key ? result.states : null;
}
