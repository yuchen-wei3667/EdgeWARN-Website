'use client';

import { ExpiringMap } from '@/utils/helpers/expiringMap';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Cell } from '@/types';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';

const HISTORY_REFRESH_MS = 30_000;
const HISTORY_CACHE_LIMIT = 16;
const EMPTY_HISTORY: Cell[] = [];

/** Fetch on selection and reuse histories during scrubbing; live tracks refresh each 30 seconds. */
export function useStormCellHistory(apiRef: MutableRefObject<EdgeWARNAPI | null>, cellId: string | number | null, timestamp: string | null): Cell[] {
    const cacheRef = useRef<{ api: EdgeWARNAPI | null; entries: ExpiringMap<string, { fetchedAt: number; data: Promise<Cell[]> }> }>({ api: null, entries: new ExpiringMap() });
    const [loaded, setLoaded] = useState<{ id: string; history: Cell[] } | null>(null);
    const id = cellId === null ? null : String(cellId);

    useEffect(() => {
        const api = apiRef.current;
        if (!api || id === null) return;
        if (cacheRef.current.api !== api) cacheRef.current = { api, entries: new ExpiringMap() };
        const cache = cacheRef.current.entries;
        let entry = cache.get(id);
        if (!entry || Date.now() - entry.fetchedAt >= HISTORY_REFRESH_MS) {
            entry = { fetchedAt: Date.now(), data: api.downloadCellHistory(id) };
        }
        cache.delete(id);
        cache.set(id, entry);
        while (cache.size > HISTORY_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
        let cancelled = false;
        void entry.data.then((history) => {
            if (!cancelled) setLoaded({ id, history });
        }).catch(() => {
            if (cache.get(id) === entry) cache.delete(id);
            if (!cancelled) setLoaded({ id, history: EMPTY_HISTORY });
        });
        return () => { cancelled = true; };
    }, [apiRef, id, timestamp]);

    return loaded?.id === id ? loaded.history : EMPTY_HISTORY;
}
