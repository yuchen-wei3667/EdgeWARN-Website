'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Cell } from '@/types';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { cellEntryMs } from '../utils/cellMetrics';

/** Least time between two history downloads for one cell while the timeline moves. */
const REFETCH_MIN_MS = 10_000;

export interface CellHistoryState {
    history: Cell[];
    status: 'idle' | 'loading' | 'ready' | 'error';
}

interface Loaded extends CellHistoryState {
    cellId: string | number;
}

const IDLE: CellHistoryState = { history: [], status: 'idle' };
const LOADING: CellHistoryState = { history: [], status: 'loading' };

/**
 * The full history of one cell (`/api/v3/cells/{id}`). It loads when the cell changes and loads again, without
 * showing the loading state, once the timeline reaches a frame newer than anything downloaded.
 */
export function useCellHistory(apiRef: MutableRefObject<EdgeWARNAPI | null>, cellId: string | number | null, frameMs: number | null): CellHistoryState {
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const fetched = useRef<{ cellId: string | number | null; at: number; newest: number | null }>({ cellId: null, at: 0, newest: null });

    useEffect(() => {
        const api = apiRef.current;
        if (cellId === null || !api) return;
        if (fetched.current.cellId !== cellId) fetched.current = { cellId, at: 0, newest: null };
        const { newest, at } = fetched.current;
        const stale = newest === null || (frameMs !== null && newest < frameMs);
        if (!stale || Date.now() - at < REFETCH_MIN_MS) return;
        fetched.current.at = Date.now();
        let cancelled = false;
        api.downloadCellHistory(cellId).then((history) => {
            if (cancelled) return;
            let latest: number | null = null;
            for (const entry of history) {
                const ms = cellEntryMs(entry);
                if (ms !== null && (latest === null || ms > latest)) latest = ms;
            }
            // A history with no readable times would otherwise be downloaded again on every frame.
            fetched.current.newest = latest ?? Number.POSITIVE_INFINITY;
            setLoaded({ cellId, history, status: 'ready' });
        }).catch(() => {
            if (!cancelled) setLoaded((previous) => (previous?.cellId === cellId ? { ...previous, status: previous.history.length > 0 ? 'ready' : 'error' } : { cellId, history: [], status: 'error' }));
        });
        return () => {
            cancelled = true;
        };
    }, [apiRef, cellId, frameMs]);

    if (cellId === null) return IDLE;
    return loaded?.cellId === cellId ? loaded : LOADING;
}
