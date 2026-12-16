'use client';

import React from 'react';
import { Toolbox, X } from 'lucide-react';
import styles from './MapToolbox.module.css';
import { escapeFocus, foldsOnEscape, readToolboxOpen, subscribeToolboxOpen, toolboxLabel, writeToolboxOpen, type ToolboxEntry } from './toolboxState';

interface ToolboxValue {
    upsert: (entry: ToolboxEntry) => void;
    remove: (id: string) => void;
    slots: Record<string, HTMLElement>;
}

export const ToolboxContext = React.createContext<ToolboxValue | null>(null);

interface ToolSlotProps {
    id: string;
    entry: ToolboxEntry;
    onReady: (id: string, element: HTMLElement) => void;
}

/**
 * One tool's place in the strip. The tool's button is portalled in. The tooltip (shown on hover and on
 * focus) gives the name, the key, and why the tool is unavailable.
 */
function ToolSlot({ id, entry, onReady }: ToolSlotProps) {
    // A stable callback per slot, so the element is reported once and not on every render.
    const ref = React.useCallback((element: HTMLDivElement | null) => {
        if (element) onReady(id, element);
    }, [id, onReady]);
    return (
        <div ref={ref} className={styles.slot}>
            <span className={styles.tip} aria-hidden="true">
                {entry.label}
                {entry.key && <kbd className={styles.key}>{entry.key}</kbd>}
                {entry.disabled && entry.reason && <span className={styles.reason}>{entry.reason}</span>}
            </span>
        </div>
    );
}

interface MapToolboxProps {
    /** The tools. In this layout their buttons portal into the strip. */
    children: React.ReactNode;
}

const sameEntry = (a: ToolboxEntry, b: ToolboxEntry) => a.label === b.label
    && a.active === b.active
    && a.disabled === b.disabled
    && a.reason === b.reason
    && a.key === b.key;

/** A row of the map tools, left of the toolbox button. The strip can be folded to the button alone. */
export function MapToolbox({ children }: MapToolboxProps) {
    const [entries, setEntries] = React.useState<ToolboxEntry[]>([]);
    const [slots, setSlots] = React.useState<Record<string, HTMLElement>>({});
    // The server and the first render read as open; the stored choice is read after that, so the markup agrees.
    const storedOpen = React.useSyncExternalStore(subscribeToolboxOpen, readToolboxOpen, () => true);
    // Escape folds for this visit only; the stored choice is left alone, so a reload starts with the tools visible.
    const [escapedOpen, setEscapedOpen] = React.useState(false);
    const open = storedOpen && !escapedOpen;
    const stripId = React.useId();
    const stripRef = React.useRef<HTMLDivElement>(null);
    const toggleRef = React.useRef<HTMLButtonElement>(null);

    const upsert = React.useCallback((entry: ToolboxEntry) => {
        setEntries(prev => {
            const index = prev.findIndex(item => item.id === entry.id);
            if (index < 0) return [...prev, entry];
            if (sameEntry(prev[index], entry)) return prev;
            const next = [...prev];
            next[index] = entry;
            return next;
        });
    }, []);

    const remove = React.useCallback((id: string) => {
        setEntries(prev => prev.filter(item => item.id !== id));
        setSlots(prev => {
            if (!(id in prev)) return prev;
            const rest = { ...prev };
            delete rest[id];
            return rest;
        });
    }, []);

    const setSlot = React.useCallback((id: string, element: HTMLElement) => {
        setSlots(prev => (prev[id] === element ? prev : { ...prev, [id]: element }));
    }, []);

    // Escape folds the strip back to its button only from the toggle or a tool button, never from a tool
    // popup (such as Locate's search field). The fold is for this visit only. It does not swallow the key:
    // the radar drag cancel and the front floating window still receive the same Escape, after this capture.
    React.useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            const active = document.activeElement as HTMLElement | null;
            const focus = escapeFocus(
                active === toggleRef.current,
                !!active && (stripRef.current?.contains(active) ?? false) && active.closest('button') !== null,
            );
            if (!foldsOnEscape(focus)) return;
            setEscapedOpen(true);
            toggleRef.current?.focus();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [open]);

    const value = React.useMemo<ToolboxValue>(() => ({ upsert, remove, slots }), [upsert, remove, slots]);
    const anyActive = entries.some(entry => entry.active);

    return (
        <ToolboxContext.Provider value={value}>
            <div className={styles.root} data-open={open} data-busy={anyActive}>
                <div className={styles.hosts}>{children}</div>
                <div ref={stripRef} id={stripId} className={styles.strip} role="group" aria-label="Map tools" inert={!open}>
                    {entries.map(entry => (
                        <ToolSlot key={entry.id} id={entry.id} entry={entry} onReady={setSlot} />
                    ))}
                </div>
                <button
                    ref={toggleRef}
                    type="button"
                    className={`ew-map-tool-button ${open ? 'ew-map-tool-button--active' : ''} ${styles.toggle}`}
                    aria-label={toolboxLabel(entries)}
                    aria-expanded={open}
                    aria-controls={stripId}
                    title={open ? 'Hide map tools' : 'Show map tools'}
                    onClick={() => {
                        setEscapedOpen(false);
                        writeToolboxOpen(!open);
                    }}
                >
                    <span className={styles.icons} aria-hidden="true">
                        <Toolbox size={20} className={styles.iconBox} />
                        <X size={20} className={styles.iconClose} />
                    </span>
                    <span className={styles.dot} aria-hidden="true" />
                </button>
            </div>
        </ToolboxContext.Provider>
    );
}
