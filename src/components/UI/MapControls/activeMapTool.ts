'use client';

import { useEffect, useRef } from 'react';

/**
 * The drawing tools all listen for presses on the map, so only one may be on at a time. A tool that
 * switches on announces itself; every other tool that is on switches itself off.
 */
const listeners = new Set<(id: string) => void>();
/** The tools on now, so a page's own click on the map can stand aside while one draws. */
const activeTools = new Set<string>();

/** Whether any drawing tool is on. */
export function mapToolActive(): boolean {
    return activeTools.size > 0;
}

export function useExclusiveMapTool(id: string, active: boolean, deactivate: () => void): void {
    const activeRef = useRef(active);
    const deactivateRef = useRef(deactivate);
    useEffect(() => {
        activeRef.current = active;
        deactivateRef.current = deactivate;
    });

    useEffect(() => {
        const onOther = (other: string) => {
            if (other !== id && activeRef.current) deactivateRef.current();
        };
        listeners.add(onOther);
        return () => { listeners.delete(onOther); };
    }, [id]);

    useEffect(() => {
        if (!active) return;
        for (const listener of [...listeners]) listener(id);
        activeTools.add(id);
        return () => { activeTools.delete(id); };
    }, [active, id]);
}
