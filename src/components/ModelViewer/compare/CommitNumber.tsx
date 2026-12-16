'use client';

import { useState } from 'react';
import styles from './Compare.module.css';

interface Props {
    label: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    /** Called with a finite number inside the limits, when the person leaves the field or presses Enter. */
    onCommit: (value: number) => void;
}

/**
 * A number the worker has to recompute for, so typing does not start a read per keystroke: the text is held here and
 * applied on blur or Enter. An entry that is not a number inside the limits goes back to the last good value.
 */
export function CommitNumber({ label, value, min, max, step, onCommit }: Props) {
    const [text, setText] = useState<string | null>(null);
    const commit = () => {
        if (text === null) return;
        const next = Number(text);
        setText(null);
        if (text.trim() !== '' && Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max) && next !== value) onCommit(next);
    };
    return (
        <input
            className={styles.number}
            type="number"
            inputMode="decimal"
            aria-label={label}
            min={min} max={max} step={step}
            value={text ?? String(value)}
            onChange={event => setText(event.target.value)}
            onBlur={commit}
            onKeyDown={event => { if (event.key === 'Enter') commit(); else if (event.key === 'Escape') setText(null); }}
        />
    );
}
