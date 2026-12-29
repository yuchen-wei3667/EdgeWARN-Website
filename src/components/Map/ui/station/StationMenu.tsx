'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useDismiss } from './useDismiss';
import styles from './stationCard.module.css';

interface StationMenuOption {
    value: string;
    label: string;
    disabled?: boolean;
    /** Shown at the end of the row, and beside the label on the button while chosen. */
    detail?: ReactNode;
}

interface StationMenuProps {
    label: string;
    options: readonly StationMenuOption[];
    value: string;
    /** What the button says while there is nothing to choose from. */
    emptyText: string;
    onChange: (value: string) => void;
}

/**
 * A pop-up menu that opens on press, above its button. A row can be clicked, or pressed for, dragged to and released on.
 * The list stays mounted, so opening and closing can turn round at any point.
 */
export function StationMenu({ label, options, value, emptyText, onChange }: StationMenuProps) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    /** The last press on the button was a mouse's, which acts on the way down. */
    const pressedRef = useRef(false);
    const close = useCallback(() => setOpen(false), []);
    useDismiss(open, rootRef, close);
    const selected = options.find((option) => option.value === value);

    useEffect(() => {
        if (!open) return;
        const list = listRef.current;
        (list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]'))?.focus();
    }, [open]);

    const choose = (option: StationMenuOption) => {
        if (option.disabled) return;
        setOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
        if (option.value !== value) onChange(option.value);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLElement>, option: StationMenuOption) => {
        const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])') ?? []);
        const at = rows.indexOf(event.currentTarget);
        const next = event.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1)
            : event.key === 'ArrowUp' ? Math.max(0, at - 1)
                : event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : null;
        if (next !== null) rows[next]?.focus();
        else if (event.key === 'Enter' || event.key === ' ') choose(option);
        else if (event.key === 'Tab') { setOpen(false); return; } else return;
        event.preventDefault();
        event.stopPropagation();
    };

    return (
        <div ref={rootRef} className={styles.menu}>
            <button
                ref={buttonRef}
                type="button"
                className={styles.control}
                disabled={options.length === 0}
                aria-label={`${label}: ${selected?.label ?? emptyText}`}
                aria-haspopup="listbox"
                aria-expanded={open}
                onPointerDown={(event) => {
                    pressedRef.current = event.button === 0 && event.pointerType === 'mouse';
                    if (pressedRef.current) setOpen((was) => !was);
                }}
                onClick={(event) => {
                    // A mouse press has already opened or closed it. A tap has not, nor has a key press (`detail` 0).
                    if (event.detail === 0 || !pressedRef.current) setOpen((was) => !was);
                }}
            >
                <span className={styles.controlText}>{selected?.label ?? emptyText}</span>
                {selected?.detail}
                <ChevronsUpDown className={styles.chevron} aria-hidden="true" />
            </button>
            <div ref={listRef} className={`${styles.popover} ${styles.list}`} role="listbox" aria-label={label} data-open={open} inert={!open}>
                {options.map((option) => (
                    <div
                        key={option.value}
                        role="option"
                        className={styles.option}
                        tabIndex={-1}
                        aria-selected={option.value === value}
                        aria-disabled={option.disabled}
                        onPointerUp={(event) => { if (event.button === 0) choose(option); }}
                        onPointerEnter={(event) => { if (event.pointerType === 'mouse' && !option.disabled) event.currentTarget.focus({ preventScroll: true }); }}
                        onKeyDown={(event) => onKeyDown(event, option)}
                    >
                        <Check className={styles.check} aria-hidden="true" />
                        <span className={styles.optionText}>{option.label}</span>
                        {option.detail}
                    </div>
                ))}
            </div>
        </div>
    );
}
