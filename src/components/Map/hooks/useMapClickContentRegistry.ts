'use client';

import { useCallback, useRef } from 'react';
import type { MapClickItem } from '../utils/mapClickContent';

/** Mutable registry keeps map layer refreshes out of React's render path. */
export function useMapClickContentRegistry() {
    const sourcesRef = useRef(new Map<string, MapClickItem[]>());
    const setSourceItems = useCallback((source: string, items: MapClickItem[]) => {
        sourcesRef.current.set(source, items);
    }, []);
    const clearSourceItems = useCallback((source: string) => {
        sourcesRef.current.delete(source);
    }, []);
    const getItems = useCallback(() => [...sourcesRef.current.values()].flat(), []);
    return { setSourceItems, clearSourceItems, getItems };
}
