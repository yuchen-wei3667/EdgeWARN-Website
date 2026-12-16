'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { MODEL_RELIST_MS, MODEL_RUN_PICKER_CYCLES } from '@/config/models';
import { setHafsStorm, getDataset, type ModelId, countPublishedSteps, findNewestRun, floorHour, HOUR_MS, listRecentRuns, rangeProbe, runCycle, runKey, type ModelRunInfo } from '@edgewarn/web-utils/models';
import { getRun, lastListing, runMemory, setLastListing, setRun } from '@/utils/models/runCache';

export interface ModelRunsState {
    /** Newest run whose first step is out. */
    newest: ModelRunInfo | null;
    /** Runs for the picker, newest first, including cycles not published yet (published 0). */
    runs: ModelRunInfo[];
    /** The run forecast frames come from: the pinned one if it is listed, else the newest. */
    selected: ModelRunInfo | null;
    loading: boolean;
    error: string | null;
    /**
     * Looks up any older cycle of this model, outside the picker's recent window. Resolves with how far it was
     * published (0: not there, e.g. past the bucket's retention) and adds it to `runs` when it is out; rejects
     * when the time is not one of the model's cycles or the data host cannot be asked.
     */
    lookup: (initMs: number) => Promise<ModelRunInfo>;
}

/**
 * Lists runs of one dataset while a model field is on: finds the newest run, how far each recent
 * cycle has been published, and re-checks every MODEL_RELIST_MS so new steps and new runs appear on
 * their own. Switching datasets restarts the listing, since the cycles and lengths differ.
 */
export function useModelRuns({ enabled, model, run, storm = null }: { enabled: boolean; model: ModelId; run: 'latest' | number; storm?: string | null }): ModelRunsState {
    const dataset = getDataset(model);
    const [runs, setRuns] = useState<ModelRunInfo[]>([]);
    const [newest, setNewest] = useState<ModelRunInfo | null>(null);
    /** The model the listed runs belong to: after a switch they are another model's until the new listing lands. */
    const [listed, setListed] = useState<ModelId>(model);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Older runs found by search or pinned from before; the dataset's own, reset on a switch. */
    const [searched, setSearched] = useState<ModelRunInfo[]>([]);

    const lookup = useCallback(async (initMs: number): Promise<ModelRunInfo> => {
        if (!Number.isFinite(initMs) || initMs % HOUR_MS !== 0 || !dataset.cycleHours.includes(runCycle(initMs))) {
            throw new Error(`${dataset.label} runs at ${dataset.cycleHours.map((h) => String(h).padStart(2, '0')).join(', ')}Z`);
        }
        const info: ModelRunInfo = {
            initMs, maxSteps: dataset.runSteps(runCycle(initMs)), published: await countPublishedSteps(dataset, initMs, rangeProbe),
        };
        if (info.published > 0) setSearched((prev) => [...prev.filter((r) => r.initMs !== initMs), info]);
        return info;
    }, [dataset]);

    // A pinned run outside the recent window (searched earlier, or restored from a link) still has to resolve.
    useEffect(() => {
        if (enabled && run !== 'latest') lookup(run).catch(() => undefined);
    }, [enabled, run, lookup]);

    useEffect(() => {
        if (!enabled) return;
        // A hurricane model's objects are per storm: the probes below build their paths from it, and a new storm lists afresh.
        if (storm) setHafsStorm(storm);
        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let current: ModelRunInfo | null = null;
        // Show the last finished listing of this model while the next one is on its way (its counts only grow).
        const seeded = lastListing(dataset.id, storm);
        setRuns(seeded?.runs ?? []);
        setSearched([]);
        setNewest(seeded?.newest ?? null);
        if (seeded) setListed(dataset.id);
        setError(null);

        const list = async () => {
            try {
                const now = Date.now();
                let found = current;
                // A newer cycle may have come out; otherwise refresh how far the newest one has got.
                const next = await findNewestRun(now, rangeProbe, signal, dataset, {
                    seed: (initMs) => getRun(runKey(dataset.id, storm, initMs))?.published ?? 0,
                    runs: runMemory,
                });
                if (next && (!found || next.initMs >= found.initMs)) found = next;
                else if (found && found.published <= found.maxSteps + 1) {
                    found = { ...found, published: await countPublishedSteps(dataset, found.initMs, rangeProbe, signal, found.published) };
                }
                if (signal.aborted) return;
                if (!found) { setError(`No ${dataset.label} run is published yet`); return; }
                current = found;
                setRun(runKey(dataset.id, storm, found.initMs), found);
                // The newest run is enough to draw the first frame; the older cycles only feed the run picker.
                setNewest(found);
                setListed(dataset.id);
                const recent = await listRecentRuns(found, MODEL_RUN_PICKER_CYCLES, rangeProbe, signal, dataset, { storm, runs: runMemory });
                if (signal.aborted) return;
                // Cycles after the newest one, up to the current hour, that this model actually runs
                // at: listed as not out yet so the picker shows the whole set.
                const pending: ModelRunInfo[] = [];
                for (let t = floorHour(now); t > found.initMs; t -= HOUR_MS) {
                    const cycleHour = new Date(t).getUTCHours();
                    if (dataset.cycleHours.includes(cycleHour)) pending.push({ initMs: t, maxSteps: dataset.runSteps(cycleHour), published: 0 });
                }
                setRuns([...pending, ...recent]);
                setLastListing(dataset.id, storm, { newest: found, runs: [...pending, ...recent] });
                setError(null);
            } catch (e) {
                if (signal.aborted) return;
                setError((e as Error).message);
            } finally {
                if (!signal.aborted) {
                    setLoading(false);
                    timer = setTimeout(list, MODEL_RELIST_MS);
                }
            }
        };
        setLoading(true);
        void list();
        return () => {
            controller.abort();
            if (timer) clearTimeout(timer);
        };
    }, [enabled, dataset, storm]);

    // A run of the model that was on before the switch has a cycle this one may not run at, so it is never handed out.
    const current = listed === model;
    const ownNewest = current ? newest : null;
    const ownRuns = useMemo(() => {
        if (!current) return [];
        const extra = searched.filter((s) => !runs.some((r) => r.initMs === s.initMs));
        return extra.length ? [...runs, ...extra].sort((a, b) => b.initMs - a.initMs) : runs;
    }, [current, runs, searched]);
    const selected = useMemo(() => {
        if (run === 'latest') return ownNewest;
        return ownRuns.find((r) => r.initMs === run && r.published > 0) ?? ownNewest;
    }, [ownNewest, run, ownRuns]);

    return { newest: ownNewest, runs: ownRuns, selected, loading, error, lookup };
}
