'use client';

import { ExpiringMap } from '@/utils/helpers/expiringMap';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Cell } from '@/types';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { normalizeStormcellFeatures } from '@edgewarn/web-utils/net';
import { isFilledFrame } from '@/utils/helpers/timelineGaps';

/** Cell lists downloaded at once while preloading the timeline. */
const PRELOAD_CONCURRENCY = 4;

interface UseStormCellDataProps {
    apiRef: MutableRefObject<EdgeWARNAPI | null>;
    timestamps: string[];
    currentIndex: number;
    isConnected: boolean;
    showStormCells: boolean;
    /** Download every frame's cell list now, ahead of playback. */
    preload?: boolean;
    /** A frame's cell list arrived (or failed, so playback is not held for it). */
    onFrameLoaded?: (timestamp: string) => void;
}

async function downloadCells(api: EdgeWARNAPI, timestamp: string): Promise<Cell[]> {
    // A frame added to fill a gap in EdgeWARN's timeline has no cells.
    if (isFilledFrame(timestamp)) return [];
    const data = await api.downloadStormcellList(timestamp);
    return normalizeStormcellFeatures(data).filter((cell: Cell) =>
        cell.bbox && Array.isArray(cell.bbox) && cell.bbox.length > 0
    );
}

export function useStormCellData({
    apiRef,
    timestamps,
    currentIndex,
    isConnected,
    showStormCells,
    preload = false,
    onFrameLoaded,
}: UseStormCellDataProps) {
    const [currentCells, setCurrentCells] = useState<Cell[]>([]);
    // Cell lists per frame, so preloaded frames play without another request.
    const cacheRef = useRef(new ExpiringMap<string, Cell[]>());
    const onFrameLoadedRef = useRef(onFrameLoaded);
    useEffect(() => { onFrameLoadedRef.current = onFrameLoaded; }, [onFrameLoaded]);

    // Frames that left the timeline are dropped from the cache.
    useEffect(() => {
        const live = new Set(timestamps);
        for (const ts of [...cacheRef.current.keys()]) if (!live.has(ts)) cacheRef.current.delete(ts);
    }, [timestamps]);

    const loadData = useCallback(async (index: number) => {
        // A negative index means no EdgeWARN frame goes with this step (radar mode): show no cells.
        if (index < 0) {
            setCurrentCells((previous) => (previous.length ? [] : previous));
            return;
        }
        if (!timestamps[index] || !apiRef.current) return;
        const ts = timestamps[index];

        if (!showStormCells) {
            setCurrentCells([]);
            return;
        }
        const cached = cacheRef.current.get(ts);
        if (cached) {
            setCurrentCells(cached);
            return;
        }

        try {
            // The previous frame's cells stay up until this frame's list arrives.
            const cells = await downloadCells(apiRef.current, ts);
            cacheRef.current.set(ts, cells);
            setCurrentCells(cells);
            onFrameLoadedRef.current?.(ts);
        } catch (err) {
            console.warn(`Error loading cell data for ${ts}:`, err);
        }
    }, [apiRef, timestamps, showStormCells]);

    useEffect(() => {
        if (showStormCells) return;
        const timer = setTimeout(() => setCurrentCells((previous) => (previous.length ? [] : previous)), 0);
        return () => clearTimeout(timer);
    }, [showStormCells]);

    useEffect(() => {
        if (!isConnected || timestamps.length === 0) return;
        // A cached frame shows on the next tick, so playback is not held for it; a download waits for scrubbing to settle.
        const cached = showStormCells && cacheRef.current.has(timestamps[currentIndex]);
        const timer = setTimeout(() => loadData(currentIndex), cached ? 0 : 200);
        return () => clearTimeout(timer);
    }, [currentIndex, isConnected, loadData, showStormCells, timestamps]);

    useEffect(() => {
        if (!preload || !showStormCells || !isConnected || !apiRef.current) return;
        const api = apiRef.current;
        let cancelled = false;
        const queue = timestamps.filter((ts) => {
            if (!cacheRef.current.has(ts)) return true;
            onFrameLoadedRef.current?.(ts);
            return false;
        });
        const worker = async () => {
            for (let ts = queue.shift(); ts !== undefined && !cancelled; ts = queue.shift()) {
                try {
                    cacheRef.current.set(ts, await downloadCells(api, ts));
                } catch (err) {
                    console.warn(`Error preloading cell data for ${ts}:`, err);
                }
                if (!cancelled) onFrameLoadedRef.current?.(ts);
            }
        };
        void Promise.all(Array.from({ length: PRELOAD_CONCURRENCY }, worker));
        return () => { cancelled = true; };
    }, [preload, showStormCells, isConnected, apiRef, timestamps]);

    return showStormCells ? currentCells : [];
}
