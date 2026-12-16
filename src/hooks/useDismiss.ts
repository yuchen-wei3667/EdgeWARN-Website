'use client';

import { useEffect, type RefObject } from 'react';

/**
 * While `open`, a press outside `ref` or Escape calls `onClose` (a menu or popover that floats over the page).
 * The reason lets a popover send focus back to its button after Escape, but not after a press elsewhere.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: (reason: 'outside' | 'escape') => void): void {
    useEffect(() => {
        if (!open) return;
        const onPointerDown = (event: PointerEvent) => {
            if (!ref.current?.contains(event.target as Node)) onClose('outside');
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            onClose('escape');
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [ref, open, onClose]);
}
