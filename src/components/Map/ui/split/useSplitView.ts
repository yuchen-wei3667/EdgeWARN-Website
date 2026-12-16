'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { applyMainChoice, defaultRightChoice, sameChoice, type MainSetters, type SplitLayerChoice } from './splitLayers';
import { useShortcuts } from '../../keyboard/useShortcuts';

interface Props {
    /** Desktop only: phones never split. */
    enabled: boolean;
    /** Every raster the main map draws, top first. */
    rasters: readonly SplitLayerChoice[];
    /** The main map's leading raster is a NEXRAD station product (radar mode); swapping is off. */
    radarMode: boolean;
    /** Layers a split that opens empty puts on the right, in order of preference. */
    preferred: readonly SplitLayerChoice[];
    setMain: MainSetters;
}

/**
 * The split view: whether it is open, the right map's layer and the linked cursor. `S` toggles it.
 *
 * One product never shows on both maps. The tile pipelines are shared by both maps and drop a tile's
 * CPU copy once one map uploads it, so a second map asking for the same product would find tiles it
 * cannot draw. The Right map layers window disables the main map's layers, a right layer the main map takes over is
 * cleared, and Swap clears the right map first and fills it once the main map has let its layer go.
 */
export function useSplitView({ enabled, rasters, radarMode, preferred, setMain }: Props) {
    const [open, setOpen] = useState(false);
    const [right, setRight] = useState<SplitLayerChoice | null>(null);
    const [linkCursor, setLinkCursor] = useState(true);
    const [pendingRight, setPendingRight] = useState<SplitLayerChoice | null>(null);

    // The main map took the right map's layer (from Map layers or Models): the right map lets it go.
    // Set during render, so the right map never asks for it in the same commit.
    const conflict = right !== null && rasters.some((raster) => sameChoice(raster, right));
    if (conflict) setRight(null);

    // Swap, second step: the commit that took the right layer off has run its effects (the main map
    // released its old layer there too), so the right map may now load it fresh.
    useEffect(() => {
        if (!pendingRight) return;
        let second = 0;
        const first = window.requestAnimationFrame(() => {
            second = window.requestAnimationFrame(() => {
                setRight(pendingRight);
                setPendingRight(null);
            });
        });
        return () => {
            window.cancelAnimationFrame(first);
            window.cancelAnimationFrame(second);
        };
    }, [pendingRight]);

    const toggle = useCallback(() => {
        if (!open) setRight((current) => current ?? defaultRightChoice(rasters, preferred));
        setOpen(!open);
    }, [open, rasters, preferred]);
    const close = useCallback(() => setOpen(false), []);

    const canSwap = open && !radarMode && right !== null && rasters.length > 0 && pendingRight === null;
    const swap = useCallback(() => {
        if (!canSwap || !right) return;
        const oldMain = rasters[0];
        setRight(null);
        applyMainChoice(right, setMain);
        setPendingRight(oldMain);
    }, [canSwap, right, rasters, setMain]);

    // Desktop only: without `enabled` the key does nothing, and the browser keeps it.
    useShortcuts({ 'map.split': enabled ? () => { toggle(); } : undefined });

    const isOpen = open && enabled;
    return useMemo(() => ({
        open: isOpen,
        /** The right map's layer, or null while it has none (never one the main map draws). */
        right: isOpen && !conflict ? right : null,
        setRight,
        swap,
        canSwap,
        toggle,
        close,
        linkCursor,
        setLinkCursor,
    }), [isOpen, conflict, right, swap, canSwap, toggle, close, linkCursor]);
}
