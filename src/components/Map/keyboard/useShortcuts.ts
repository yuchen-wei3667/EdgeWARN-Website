'use client';

import { useEffect, useRef } from 'react';
import { MAP_COMPACT_QUERY } from '../breakpoints';
import { bindingFor, mayRun, SHORTCUTS, type ShortcutId } from './shortcutRegistry';
import { pointerHeld } from './pointerHeld';
import { modalOpen } from './modalState';

/** Phone layout, read from the media query. Without a window (tests, server) it reads as not a phone. */
const isPhoneViewport = (): boolean => typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(MAP_COMPACT_QUERY).matches;

/**
 * A handler returning `false` did not act (for example, the timeline is not connected), so the key
 * is left to the browser. Anything else counts as handled.
 */
type ShortcutHandlers =Partial<Record<ShortcutId, () => boolean | void>>;

/**
 * Runs the handlers for the registry bindings on one document keydown listener. The listener is
 * attached once; handlers are read from the latest render, so callers can pass new closures freely.
 */
export function useShortcuts(handlers: ShortcutHandlers, defs: typeof SHORTCUTS = SHORTCUTS): void {
    const latest = useRef(handlers);
    const defsRef = useRef(defs);
    useEffect(() => { latest.current = handlers; defsRef.current = defs; });

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented) return;
            const def = bindingFor(event, defsRef.current);
            if (!def) return;
            // A modal sheet owns the keys: only the row that opens or closes it still acts.
            if (modalOpen() && def.id !== 'general.help') return;
            const run = latest.current[def.id];
            if (!run || !mayRun(def, event, event.target)) return;
            // Desktop-only rows are inert on phones; tool keys wait while a drag is in progress.
            if (def.desktopOnly && isPhoneViewport()) return;
            if (def.scope === 'tool' && pointerHeld()) return;
            if (run() === false) return;
            event.preventDefault();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, []);
}
