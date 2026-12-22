'use client';

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useDismiss } from '@/hooks/useDismiss';
import { SECTION_FIELDS, sectionField, type SectionFieldId } from '@/utils/models/sectionFields';
import { typeAhead } from './typeAhead';
import styles from '../ModelViewer.module.css';

const GROUPS = [...new Set(SECTION_FIELDS.map((field) => field.group))];
const LABELS = SECTION_FIELDS.map((field) => field.label);
/** Letters typed closer together than this spell one word, ms. */
const TYPING_GAP_MS = 600;

interface Props {
    value: SectionFieldId;
    onChange: (id: SectionFieldId) => void;
}

/**
 * The cross section's field picker: the fields under their headings, opening upward over the map because the strip sits
 * at the bottom of the page. A listbox rather than a native select, whose headings the browser draws much like its
 * options; it keeps a select's keys (arrows, Home, End, type-ahead).
 */
export function SectionFieldMenu({ value, onChange }: Props) {
    const [open, setOpen] = useState(false);
    /** Height between the strip's button and the top of the map, CSS px: a taller list scrolls. */
    const [room, setRoom] = useState(0);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const typed = useRef({ text: '', at: 0 });
    const listId = useId();

    const show = () => {
        const column = root.current?.closest('section')?.parentElement;
        if (column && trigger.current) setRoom(trigger.current.getBoundingClientRect().top - column.getBoundingClientRect().top);
        typed.current = { text: '', at: 0 };
        setOpen(true);
    };
    const close = useCallback((reason: 'outside' | 'escape' | 'chosen') => {
        setOpen(false);
        if (reason !== 'outside') trigger.current?.focus();
    }, []);
    useDismiss(root, open, close);

    const options = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    useEffect(() => {
        if (open) root.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    }, [open]);

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const { key } = event;
        // A handled key is marked so: the page's own shortcuts (arrows step the hours, letters open windows) leave it alone.
        if (!open) {
            if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
            event.preventDefault();
            show();
            return;
        }
        if (key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close('escape');
            return;
        }
        const list = options(), at = list.indexOf(document.activeElement as HTMLElement);
        let next: number | null = key === 'ArrowDown' ? Math.min(at + 1, list.length - 1) : key === 'ArrowUp' ? Math.max(at - 1, 0)
            : key === 'Home' ? 0 : key === 'End' ? list.length - 1 : null;
        if (next === null) {
            const isTyping = typed.current.text !== '' && event.timeStamp - typed.current.at < TYPING_GAP_MS;
            // A space chooses the option in focus, unless it is inside a word being typed.
            if (key.length !== 1 || (key === ' ' && !isTyping)) return;
            typed.current = { text: (isTyping ? typed.current.text : '') + key, at: event.timeStamp };
            next = typeAhead(LABELS, typed.current.text, at);
        }
        event.preventDefault();
        list[next]?.focus();
    };

    return (
        <div className={styles.sectionPicker} ref={root} onKeyDown={onKeyDown}
            onBlur={(event) => { if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false); }}>
            <button ref={trigger} type="button" className={styles.sectionSelect} aria-label={`Section field: ${sectionField(value).label}`}
                aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => (open ? close('chosen') : show())}>
                {sectionField(value).label}
                <ChevronDown aria-hidden="true" />
            </button>
            {open && (
                <div className={styles.sectionMenu} id={listId} role="listbox" aria-label="Section field" style={{ '--mv-section-menu-room': `${room}px` } as CSSProperties}>
                    {GROUPS.map((group) => (
                        <div key={group} className={styles.sectionGroup} role="group" aria-labelledby={`${listId}-${group}`}>
                            <div className={styles.sectionGroupName} id={`${listId}-${group}`}>{group}</div>
                            {SECTION_FIELDS.filter((field) => field.group === group).map(({ id, label }) => (
                                <button key={id} type="button" role="option" tabIndex={-1} className={styles.sectionOption} aria-selected={id === value}
                                    onClick={() => { onChange(id); close('chosen'); }}>
                                    <Check aria-hidden="true" />
                                    {label}
                                </button>
                            ))}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
