import { CACHE_RETENTION_MS } from '../helpers/expiringMap.ts';
import { runKey, type ModelRunInfo, type ModelRunMemory } from '@edgewarn/web-utils/models';

/**
 * Runs and listings remembered for the session. The counts of runs (not the listings) are also kept in localStorage
 * for six hours, so the first discovery after a reload is seeded like a later one: a count only grows within a run.
 */
const RUN_ENTRIES = 256;
const STORE_KEY = 'edgewarn-model-runs-v1';
const SAVE_DELAY_MS = 1000;

interface Held { info: ModelRunInfo; at: number }
const runs = new Map<string, Held>();
const listings = new Map<string, Listing>();
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

interface Listing { newest: ModelRunInfo; runs: ModelRunInfo[] }

const store = (): Storage | null => {
    try { return globalThis.localStorage ?? null; } catch { return null; }
};

const validRun = (info: unknown): info is ModelRunInfo => {
    const run = info as ModelRunInfo | null;
    return !!run && Number.isFinite(run.initMs) && Number.isFinite(run.maxSteps) && Number.isFinite(run.published) && run.published >= 0;
};

/** Read the saved counts once; entries older than the retention are left behind. */
function load(): void {
    if (loaded) return;
    loaded = true;
    try {
        const saved = JSON.parse(store()?.getItem(STORE_KEY) ?? 'null') as Record<string, Held> | null;
        const now = Date.now();
        for (const [key, held] of Object.entries(saved ?? {})) {
            if (validRun(held?.info) && Number.isFinite(held.at) && held.at <= now && now - held.at < CACHE_RETENTION_MS) runs.set(key, held);
        }
    } catch { /* unreadable or blocked storage: start cold */ }
}

function scheduleSave(): void {
    if (saveTimer !== null || !store()) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        try { store()?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(runs))); } catch { /* full or blocked storage */ }
    }, SAVE_DELAY_MS);
    (saveTimer as unknown as { unref?: () => void }).unref?.();
}

export function getRun(key: string): ModelRunInfo | undefined {
    load();
    const held = runs.get(key);
    if (held) { runs.delete(key); runs.set(key, held); }
    return held?.info;
}

/** Remember a run; a count never shrinks within a run, so the larger of the old and new `published` is kept. */
export function setRun(key: string, info: ModelRunInfo): void {
    load();
    const held = runs.get(key)?.info;
    runs.delete(key);
    runs.set(key, { info: held && held.published > info.published ? { ...info, published: held.published } : info, at: Date.now() });
    if (runs.size > RUN_ENTRIES) runs.delete(runs.keys().next().value!);
    scheduleSave();
}

/** The newest run and picker runs of a dataset (and storm) as last listed, shown while the next listing is on its way. */
export function lastListing(datasetId: string, storm?: string | null): Listing | undefined {
    return listings.get(runKey(datasetId, storm, 0));
}

export function setLastListing(datasetId: string, storm: string | null | undefined, value: Listing): void {
    listings.set(runKey(datasetId, storm, 0), value);
}

/** Datasets whose run listing spans several pages (NBM), kept in localStorage across loads: a property of the bucket, not of a run. */
const MULTI_PAGE_KEY = 'edgewarn-model-multipage-v1';
let multiPage: Set<string> | null = null;

function multiPageSet(): Set<string> {
    if (multiPage) return multiPage;
    multiPage = new Set();
    try {
        const saved = JSON.parse(store()?.getItem(MULTI_PAGE_KEY) ?? 'null') as unknown;
        if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') multiPage.add(id);
    } catch { /* unreadable or blocked storage: learn again */ }
    return multiPage;
}

const isMultiPageDataset = (datasetId: string): boolean => multiPageSet().has(datasetId);

function markMultiPageDataset(datasetId: string): void {
    const set = multiPageSet();
    if (set.has(datasetId)) return;
    set.add(datasetId);
    try { store()?.setItem(MULTI_PAGE_KEY, JSON.stringify([...set])); } catch { /* full or blocked storage */ }
}

/** This session's run memory, handed to the run listing of `@edgewarn/web-utils/models`. */
export const runMemory: ModelRunMemory = { getRun, setRun, isMultiPageDataset, markMultiPageDataset };

/** Forget everything held in memory and cancel a pending save; what is in localStorage stays (tests, and a clean slate). */
export function resetRunCache(): void {
    runs.clear();
    listings.clear();
    multiPage = null;
    loaded = false;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
}
