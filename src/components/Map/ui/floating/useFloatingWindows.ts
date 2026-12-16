'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { clampRect, defaultRect, sameRect, type FloatingWindowId, type FloatMetrics, type Rect } from './floatingGeometry';

interface WindowsState {
    open: FloatingWindowId[];
    /** Back to front: the last id is on top. */
    order: FloatingWindowId[];
    /** Rects the person has set by moving or resizing. Windows without one sit at their default place. */
    rects: Partial<Record<FloatingWindowId, Rect>>;
}

export interface FloatingWindowsApi {
    isOpen: (id: FloatingWindowId) => boolean;
    open: (id: FloatingWindowId) => void;
    close: (id: FloatingWindowId) => void;
    closeAll: () => void;
    toggle: (id: FloatingWindowId) => void;
    front: (id: FloatingWindowId) => void;
    /** The open windows, back to front. */
    openIds: FloatingWindowId[];
    frontId: FloatingWindowId | null;
    metrics: FloatMetrics | null;
    setMetrics: (metrics: FloatMetrics) => void;
    /** The window's rect, clamped to the current map size. Null until the map has been measured. */
    rectOf: (id: FloatingWindowId) => Rect | null;
    moveTo: (id: FloatingWindowId, x: number, y: number) => void;
    resizeTo: (id: FloatingWindowId, w: number, h: number) => void;
}

const raise = (order: FloatingWindowId[], id: FloatingWindowId): FloatingWindowId[] => (order.at(-1) === id ? order : [...order.filter((other) => other !== id), id]);

/**
 * Open set, stacking order and placement for the floating panels. A page whose windows open somewhere other
 * than the map's default places passes `placement`; it must be a stable function.
 */
export function useFloatingWindows(
    initialOpen: FloatingWindowId[] = [],
    placement: (id: FloatingWindowId, m: FloatMetrics) => Rect = defaultRect,
): FloatingWindowsApi {
    const [state, setState] = useState<WindowsState>(() => ({ open: initialOpen, order: initialOpen, rects: {} }));
    const [metrics, setMetricsState] = useState<FloatMetrics | null>(null);
    const metricsRef = useRef<FloatMetrics | null>(null);

    const setMetrics = useCallback((next: FloatMetrics) => {
        metricsRef.current = next;
        setMetricsState(next);
    }, []);

    const open = useCallback((id: FloatingWindowId) => {
        setState((previous) => ({ ...previous, open: previous.open.includes(id) ? previous.open : [...previous.open, id], order: raise(previous.order, id) }));
    }, []);

    const close = useCallback((id: FloatingWindowId) => {
        setState((previous) => (previous.open.includes(id) ? { ...previous, open: previous.open.filter((other) => other !== id) } : previous));
    }, []);

    const closeAll = useCallback(() => {
        setState((previous) => (previous.open.length ? { ...previous, open: [] } : previous));
    }, []);

    const toggle = useCallback((id: FloatingWindowId) => {
        setState((previous) => (previous.open.includes(id)
            ? { ...previous, open: previous.open.filter((other) => other !== id) }
            : { ...previous, open: [...previous.open, id], order: raise(previous.order, id) }));
    }, []);

    const front = useCallback((id: FloatingWindowId) => {
        setState((previous) => {
            const order = raise(previous.order, id);
            return order === previous.order ? previous : { ...previous, order };
        });
    }, []);

    const currentRect = useCallback((previous: WindowsState, id: FloatingWindowId): Rect | null => {
        const m = metricsRef.current;
        if (!m) return null;
        return clampRect(previous.rects[id] ?? placement(id, m), m);
    }, [placement]);

    const place = useCallback((id: FloatingWindowId, change: Partial<Rect>) => {
        setState((previous) => {
            const base = currentRect(previous, id);
            const m = metricsRef.current;
            if (!base || !m) return previous;
            const next = clampRect({ ...base, ...change }, m);
            return sameRect(next, base) && previous.rects[id] ? previous : { ...previous, rects: { ...previous.rects, [id]: next } };
        });
    }, [currentRect]);

    const moveTo = useCallback((id: FloatingWindowId, x: number, y: number) => place(id, { x, y }), [place]);
    const resizeTo = useCallback((id: FloatingWindowId, w: number, h: number) => place(id, { w, h }), [place]);

    const isOpen = useCallback((id: FloatingWindowId) => state.open.includes(id), [state.open]);
    const rectOf = useCallback((id: FloatingWindowId) => (metrics ? clampRect(state.rects[id] ?? placement(id, metrics), metrics) : null), [metrics, state.rects, placement]);

    const openIds = useMemo(() => state.order.filter((id) => state.open.includes(id)), [state.order, state.open]);
    const frontId = openIds.at(-1) ?? null;

    return useMemo(
        () => ({ isOpen, open, close, closeAll, toggle, front, openIds, frontId, metrics, setMetrics, rectOf, moveTo, resizeTo }),
        [isOpen, open, close, closeAll, toggle, front, openIds, frontId, metrics, setMetrics, rectOf, moveTo, resizeTo],
    );
}
