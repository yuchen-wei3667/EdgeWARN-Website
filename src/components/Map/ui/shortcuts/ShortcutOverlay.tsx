'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { overlayGroups } from '../../keyboard/shortcutOverlayModel';
import type { ShortcutId } from '../../keyboard/shortcutRegistry';
import { setModalOpen } from '../../keyboard/modalState';
import styles from './shortcutOverlay.module.css';

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

interface ShortcutOverlayProps {
    onClose: () => void;
    /** Rows that do nothing right now, with the reason shown beside them. */
    reasons?: Partial<Record<ShortcutId, string>>;
    /** Desktop layout: rows that only work there carry a scope note when the reason is not set. */
    phone?: boolean;
}

/**
 * The key list, opened by `?`. A modal sheet: focus starts on its close button, Tab stays inside it,
 * Escape closes it, and the element that had focus before it opened gets focus back.
 */
export function ShortcutOverlay({ onClose, reasons, phone = false }: ShortcutOverlayProps) {
    const sheetRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const groups = overlayGroups(reasons, phone);

    useEffect(() => {
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setModalOpen(true);
        closeRef.current?.focus();
        return () => {
            setModalOpen(false);
            previous?.focus();
        };
    }, []);

    // Captured on window so Escape closes the sheet before the window layer sees it, and Tab cannot leave it.
    const closeRefLatest = useRef(onClose);
    useEffect(() => { closeRefLatest.current = onClose; });
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                closeRefLatest.current();
                return;
            }
            if (event.key !== 'Tab' || !sheetRef.current) return;
            const items = [...sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || !sheetRef.current.contains(active))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (active === last || !sheetRef.current.contains(active))) {
                event.preventDefault();
                first.focus();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, []);

    return (
        <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
            {/* Clicks on text keep focus on the sheet rather than dropping it to the page. */}
            <div
                ref={sheetRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="shortcut-overlay-title"
                tabIndex={-1}
                className={styles.sheet}
                onMouseDown={(event) => { if (!(event.target as HTMLElement).closest('button')) sheetRef.current?.focus(); }}
            >
                <header className={styles.head}>
                    <h2 id="shortcut-overlay-title" className={styles.title}>Keyboard shortcuts</h2>
                    <button ref={closeRef} type="button" className={styles.close} onClick={onClose} aria-label="Close keyboard shortcuts">
                        <X aria-hidden="true" />
                    </button>
                </header>
                <div className={styles.groups}>
                    {groups.map(group => (
                        <section key={group.name} className={styles.group} aria-labelledby={`shortcut-group-${group.name}`}>
                            <h3 id={`shortcut-group-${group.name}`} className={styles.groupTitle}>{group.name}</h3>
                            <ul className={styles.rows}>
                                {group.rows.map(row => (
                                    <li key={row.id} className={styles.row} data-unavailable={row.reason ? 'true' : undefined}>
                                        <span className={styles.label}>
                                            {row.label}
                                            {row.reason && (
                                                <span className={styles.reason}>
                                                    <span aria-hidden="true">· </span>
                                                    {row.reason}
                                                </span>
                                            )}
                                        </span>
                                        <span className={styles.keys}>
                                            {row.keys.map(key => <kbd key={key} className={styles.key}>{key}</kbd>)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );
}
