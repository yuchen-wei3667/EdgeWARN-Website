'use client';

import { useEffect, useState, type RefObject } from 'react';
import { rootFontSizePx } from '../../../utils/helpers/dom';

/** Minimum room per tick label, in root ems so it grows with the reader's text size. */
const TICK_MIN_SPACING_REM = 2.25;

/**
 * How many tick labels fit across `barRef`'s width, so labels never overlap on
 * a narrow map. Null until measured (and where ResizeObserver is missing).
 */
export function useLegendTickCapacity(barRef: RefObject<HTMLElement | null>, remeasureKey: unknown): number | null {
    const [maxTicks, setMaxTicks] = useState<number | null>(null);
    useEffect(() => {
        const bar = barRef.current;
        if (!bar || typeof ResizeObserver === 'undefined') return;
        const update = () => {
            const rootFontPx = rootFontSizePx();
            setMaxTicks(Math.max(2, Math.floor(bar.clientWidth / (TICK_MIN_SPACING_REM * rootFontPx))));
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(bar);
        return () => observer.disconnect();
    }, [barRef, remeasureKey]);
    return maxTicks;
}
