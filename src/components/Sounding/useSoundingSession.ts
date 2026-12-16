'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { SOUNDING_COMPARE_MAX_EXTRA, SOUNDING_PLAY_MS } from '@/config/sounding';
import { analysisContextParams, parseAnalysisContext, type AnalysisContext } from '@/utils/analysisContext';
import { analyzeSounding } from '@edgewarn/web-utils/met';
import { columnAtValidTime, planComparison, type ComparePlan } from '@/utils/sounding/compare';
import { viewerHrefForContext } from '@/utils/sounding/handoff';
import type { SoundingResponse } from '@/utils/sounding/protocol';
import { nearestTime } from '@/utils/sounding/sources/types';
import type { Column, ColumnSeries, SoundingAnalysis, StormMotion } from '@/utils/sounding/types';
import { SoundingClient } from './soundingClient';
import {
    applyProfileEdit, mergeColumns, problemFromError, seriesSteps, soundingModelIds, type Problem, type ProfileEdit,
} from './soundingModel';

/** What one model's reads have given so far: the run's description, the columns read, and what is in flight. */
export interface ModelStore {
    series: ColumnSeries | null;
    columns: Map<number, Column>;
    loading: number;
    progress: { done: number; total: number } | null;
    problem: Problem | null;
    /** Notes of every read, newest first, without repeats. */
    notes: string[];
    bytes: number;
    requests: number;
}

const EMPTY_STORE: ModelStore = { series: null, columns: new Map(), loading: 0, progress: null, problem: null, notes: [], bytes: 0, requests: 0 };

type StoreAction =
    | { type: 'start'; at: string }
    | { type: 'progress'; at: string; done: number; total: number }
    | { type: 'answer'; at: string; series: ColumnSeries }
    | { type: 'fail'; at: string; problem: Problem }
    | { type: 'clear-problem' }
    | { type: 'idle' }
    | { type: 'keep'; keys: readonly string[] };

type Stores = Record<string, ModelStore>;

function reduceStores(stores: Stores, action: StoreAction): Stores {
    if (action.type === 'keep') return Object.fromEntries(Object.entries(stores).filter(([key]) => action.keys.includes(key)));
    if (action.type === 'idle') return Object.fromEntries(Object.entries(stores).map(([key, store]) => [key, { ...store, loading: 0, progress: null }]));
    if (action.type === 'clear-problem') return Object.fromEntries(Object.entries(stores).map(([key, store]) => [key, { ...store, problem: null }]));
    const store = stores[action.at] ?? EMPTY_STORE;
    switch (action.type) {
        case 'start': return { ...stores, [action.at]: { ...store, loading: store.loading + 1, problem: null } };
        case 'progress': return { ...stores, [action.at]: { ...store, progress: { done: action.done, total: action.total } } };
        case 'fail': return { ...stores, [action.at]: { ...store, loading: Math.max(0, store.loading - 1), progress: null, problem: action.problem } };
        case 'answer': {
            const { series } = action;
            return {
                ...stores,
                [action.at]: {
                    series: { ...series, columns: [] },
                    columns: mergeColumns(store.columns, series),
                    loading: Math.max(0, store.loading - 1),
                    progress: null,
                    problem: null,
                    notes: [...new Set([...series.notes, ...store.notes])],
                    bytes: store.bytes + series.provenance.bytes,
                    requests: store.requests + series.provenance.urls.length,
                },
            };
        }
    }
}

const storeAt = (stores: Stores, at: string): ModelStore => stores[at] ?? EMPTY_STORE;
const runText = (run: AnalysisContext['run']): string => (run === 'latest' ? 'latest' : String(run));
const storeId = (model: string, ctx: AnalysisContext): string => `${model}|${ctx.lat.toFixed(4)}|${ctx.lon.toFixed(4)}|${runText(ctx.run)}`;

function safeAnalyze(column: Column, stormMotion: StormMotion | undefined): SoundingAnalysis | null {
    try { return analyzeSounding(column, { stormMotion }); } catch { return null; }
}

interface ModelView {
    model: string;
    store: ModelStore;
    /** The column at the valid time on the playhead; null when this model has none. */
    column: Column | null;
    /** Why it has none ("No step at 12Z"), or null. */
    note: string | null;
    analysis: SoundingAnalysis | null;
}

interface SoundingSession {
    ctx: AnalysisContext | null;
    notes: string[];
    models: ModelView[];
    primary: ModelView | null;
    /** The primary column with the surface edit applied. */
    shown: Column | null;
    validMs: number | null;
    steps: ReturnType<typeof seriesSteps>;
    index: number;
    plan: ComparePlan | null;
    problem: Problem | null;
    loading: boolean;
    backHref: string | null;
    stormMotion: StormMotion | undefined;
    dragMotion: StormMotion | null;
    /** Edited temperatures and dewpoints; `shown` is the column with them applied and the held column is never changed. */
    profileEdit: ProfileEdit | null;
    playing: boolean;
    setPoint(lat: number, lon: number): void;
    setModel(model: string): void;
    setCompare(models: string[]): void;
    seek(index: number): void;
    step(direction: 1 | -1): void;
    togglePlay(): void;
    previewMotion(motion: StormMotion | null): void;
    commitMotion(motion: StormMotion | undefined): void;
    editProfile(edit: ProfileEdit | null | ((previous: ProfileEdit | null) => ProfileEdit | null)): void;
    retry(): void;
}

interface Options {
    maxExtra?: number;
}

const bootContext = (): { ctx: AnalysisContext | null; notes: string[] } =>
    parseAnalysisContext(new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search));

/**
 * The /sounding page's one controller: the URL context becomes worker requests, their columns become an analysis, and the
 * single interactive recompute (a dragged storm motion, an edited surface) runs here on the main thread over the held column.
 * A store is named by model, snapped request point and run, so a new point starts fresh without clearing anything.
 */
export function useSoundingSession({ maxExtra = SOUNDING_COMPARE_MAX_EXTRA }: Options): SoundingSession {
    const [boot] = useState(bootContext);
    const [ctx, setCtx] = useState<AnalysisContext | null>(boot.ctx);
    const [valid, setValid] = useState<number | null>(boot.ctx?.validMs ?? null);
    const [stores, dispatch] = useReducer(reduceStores, {} as Stores);
    const [dragMotion, setDragMotion] = useState<StormMotion | null>(null);
    const [profileEdit, setProfileEdit] = useState<ProfileEdit | null>(null);
    const [playing, setPlaying] = useState(false);

    const clientRef = useRef<SoundingClient | null>(null);
    const inflight = useRef(new Map<string, { id: number; at: string }>());
    const client = useCallback((): SoundingClient => {
        clientRef.current ??= new SoundingClient(() => new Worker(new URL('../../workers/sounding.worker.ts', import.meta.url)) as never);
        return clientRef.current;
    }, []);
    // Disposing drops every request in flight with the worker, so the next mount (StrictMode remounts in dev) must be free to send them again.
    useEffect(() => () => {
        clientRef.current?.dispose();
        clientRef.current = null;
        inflight.current.clear();
        dispatch({ type: 'idle' });
    }, []);

    const primaryModel = ctx?.model ?? null;
    const extraModels = useMemo(
        () => (ctx?.compare ?? []).filter((m) => m !== ctx?.model).slice(0, maxExtra),
        [ctx?.compare, ctx?.model, maxExtra],
    );
    const models = useMemo(() => (primaryModel ? [primaryModel, ...extraModels] : []), [primaryModel, extraModels]);
    const primaryStore = ctx && primaryModel ? storeAt(stores, storeId(primaryModel, ctx)) : EMPTY_STORE;
    const validMs = valid ?? (primaryStore.series ? [...primaryStore.columns.keys()].sort((a, b) => a - b)[0] ?? null : null);

    /* ---- reads ---- */

    const request = useCallback((model: string, at: string, run: AnalysisContext['run'], validTimes: number[] | null, nearest = false) => {
        if (!ctx) return;
        const mark = `${at}|${validTimes ? validTimes.join(',') : 'first'}`;
        if (inflight.current.has(mark)) return;
        dispatch({ type: 'start', at });
        const finish = () => { inflight.current.delete(mark); };
        const id = client().send({ type: 'column', model, lat: ctx.lat, lon: ctx.lon, run, validTimes, nearest }, (response: SoundingResponse) => {
            if (response.type === 'progress') dispatch({ type: 'progress', at, done: response.done, total: response.total });
            else if (response.type === 'column') { finish(); dispatch({ type: 'answer', at, series: response.series }); }
            else if (response.type === 'error') { finish(); dispatch({ type: 'fail', at, problem: problemFromError(model, { kind: response.kind, message: response.message }) }); }
        });
        inflight.current.set(mark, { id, at });
    }, [ctx, client]);

    const currentIds = useMemo(() => (ctx ? models.map((m) => storeId(m, ctx)) : []), [ctx, models]);
    useEffect(() => {
        dispatch({ type: 'keep', keys: currentIds });
        for (const [mark, { id, at }] of inflight.current) {
            if (currentIds.includes(at)) continue;
            clientRef.current?.cancel(id);
            inflight.current.delete(mark);
        }
    }, [currentIds]);

    // Every model needs the column at the valid time on the playhead; a model whose run lists no such time is left with a note.
    useEffect(() => {
        if (!ctx) return;
        for (const model of models) {
            const at = storeId(model, ctx);
            const store = storeAt(stores, at);
            if (store.problem) continue;
            if (!store.series) {
                // The first read of an extra model waits for the primary to name a time it lists; the primary's own may be the
                // run's first step, or the nearest one to a time the run does not list.
                const isPrimary = model === primaryModel;
                if (!isPrimary && (validMs === null || !primaryStore.series?.validTimes.includes(validMs))) continue;
                request(model, at, ctx.run, validMs === null ? null : [validMs], isPrimary);
                continue;
            }
            if (validMs === null || store.columns.has(validMs) || !store.series.validTimes.includes(validMs)) continue;
            request(model, at, store.series.initMs, [validMs]);
        }
    }, [ctx, models, stores, validMs, primaryModel, primaryStore.series, request]);

    // A time the primary run does not list (a stale link, another model) moves to the nearest one it does.
    const listed = primaryStore.series?.validTimes ?? null;
    useEffect(() => {
        if (!listed || valid === null || listed.includes(valid) || listed.length === 0) return;
        setValid(nearestTime(listed, valid));
    }, [listed, valid]);

    const stormMotion = ctx?.stormMotion;

    /* ---- the url ---- */

    useEffect(() => {
        if (!ctx) return;
        const initMs = primaryStore.series?.initMs;
        const next: AnalysisContext = { ...ctx, run: initMs ?? ctx.run, validMs };
        try { window.history.replaceState(null, '', `?${analysisContextParams(next).toString()}`); } catch { /* history unavailable */ }
    }, [ctx, validMs, primaryStore.series?.initMs]);

    /* ---- views ---- */

    const column = validMs !== null ? primaryStore.columns.get(validMs) ?? null : null;
    const shown = useMemo(() => (column ? applyProfileEdit(column, profileEdit) : null), [column, profileEdit]);
    const motion = dragMotion ?? stormMotion;
    const analysis = useMemo(() => (shown ? safeAnalyze(shown, motion) : null), [shown, motion]);

    const modelViews = useMemo<ModelView[]>(() => {
        if (!ctx) return [];
        return models.map((model, k) => {
            const store = storeAt(stores, storeId(model, ctx));
            if (k === 0) return { model, store, column: shown, note: null, analysis };
            const at = validMs === null ? null : store.columns.get(validMs) ?? null;
            const found = validMs === null || at ? null : columnAtValidTime(null, validMs);
            return {
                model, store, column: at, note: found && 'note' in found ? found.note : null,
                analysis: at ? safeAnalyze(at, stormMotion) : null,
            };
        });
    }, [ctx, models, stores, validMs, shown, analysis, stormMotion]);

    const steps = useMemo(() => (primaryStore.series ? seriesSteps(primaryStore.series.validTimes, primaryStore.series.initMs) : []), [primaryStore.series]);
    const index = validMs === null ? -1 : steps.findIndex((s) => s.validMs === validMs);
    const plan = useMemo(() => (ctx ? planComparison(ctx.model, extraModels, ctx, maxExtra) : null), [ctx, extraModels, maxExtra]);

    /* ---- controls ---- */

    const seek = useCallback((k: number) => {
        const target = steps[k];
        if (!target) return;
        setProfileEdit(null);
        setValid(target.validMs);
    }, [steps]);
    const step = useCallback((direction: 1 | -1) => { if (index >= 0) seek(Math.min(steps.length - 1, Math.max(0, index + direction))); }, [index, seek, steps.length]);

    // Playing waits for a step to be drawn before it moves on, so a slow read slows the loop instead of skipping steps.
    const settled = primaryStore.loading === 0;
    useEffect(() => {
        if (!playing || !settled || steps.length < 2) return;
        const timer = window.setTimeout(() => seek((index + 1) % steps.length), SOUNDING_PLAY_MS);
        return () => window.clearTimeout(timer);
    }, [playing, settled, index, steps.length, seek]);

    const setPoint = useCallback((lat: number, lon: number) => {
        setProfileEdit(null);
        setCtx((current) => {
            const model = current?.model ?? soundingModelIds()[0];
            if (!model) return current;
            return { ...(current ?? { v: 1 as const, run: 'latest' as const, validMs: null }), lat, lon, model };
        });
    }, []);
    const setModel = useCallback((model: string) => {
        setProfileEdit(null);
        setCtx((current) => (current ? { ...current, model, compare: current.compare?.filter((m) => m !== model) } : current));
    }, []);
    const setCompare = useCallback((list: string[]) => { setCtx((current) => (current ? { ...current, compare: list.length ? list : undefined } : current)); }, []);
    const commitMotion = useCallback((next: StormMotion | undefined) => {
        setDragMotion(null);
        setCtx((current) => (current ? { ...current, stormMotion: next } : current));
    }, []);

    const retry = useCallback(() => { dispatch({ type: 'clear-problem' }); }, []);

    const problem = primaryStore.problem;

    return {
        ctx, notes: boot.notes, models: modelViews, primary: modelViews[0] ?? null, shown, validMs, steps, index, plan, problem,
        loading: models.length > 0 && modelViews.some((m) => m.store.loading > 0),
        backHref: ctx ? viewerHrefForContext(ctx) : null,
        stormMotion, dragMotion, profileEdit, playing,
        setPoint, setModel, setCompare, seek, step,
        togglePlay: () => setPlaying((on) => !on),
        previewMotion: setDragMotion, commitMotion,
        editProfile: setProfileEdit,
        retry,
    };
}
