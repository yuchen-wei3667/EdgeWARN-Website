'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, GitCompareArrows } from 'lucide-react';
import type { useModelViewer } from '../useModelViewer';
import type { PresetKind } from './comparePanels';
import styles from './Compare.module.css';

const ENTRIES: ReadonlyArray<{ kind: PresetKind; name: string; detail: string; experimental?: boolean }> = [
    { kind: 'difference', name: 'Two models', detail: 'Side by side, with the difference' },
    { kind: 'run', name: 'Run to run', detail: 'This run against an earlier one' },
    { kind: 'blend', name: 'Blend', detail: 'A weighted mix of two models' },
    { kind: 'formula', name: 'Formula', detail: 'Your own calculation', experimental: true },
];

/** The layout bar's way in to a comparison. It starts from the active panel; the editor in the Models sidebar does the rest. */
export function CompareLauncher({ viewer }: { viewer: ReturnType<typeof useModelViewer> }) {
    const [open, setOpen] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const menuId = useId();

    const close = (returnFocus: boolean) => {
        setOpen(false);
        setProblem(null);
        if (returnFocus) trigger.current?.focus();
    };
    useEffect(() => {
        if (!open) return;
        const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(false); };
        const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close(true); } };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape, true);
        return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape, true); };
    }, [open]);

    const choose = (kind: PresetKind) => {
        const error = viewer.startComparison(kind);
        if (error) setProblem(error);
        else close(false);
    };

    return (
        <div className={styles.launcher} ref={root} data-tour="models-compare">
            <button ref={trigger} type="button" className={styles.launcherButton} aria-expanded={open} aria-controls={menuId} onClick={() => { setOpen(value => !value); setProblem(null); }}>
                <GitCompareArrows aria-hidden="true" />
                Compare
                <ChevronDown aria-hidden="true" className={styles.chevron} data-open={open} />
            </button>
            {open && (
                <div id={menuId} className={styles.launcherMenu}>
                    {ENTRIES.map(({ kind, name, detail, experimental }) => (
                        <button key={kind} type="button" className={styles.launcherItem} onClick={() => choose(kind)}>
                            <span className={styles.launcherName}>{name}{experimental && <span className={styles.experimental}>Experimental</span>}</span>
                            <span className={styles.launcherDetail}>{detail}</span>
                        </button>
                    ))}
                    {problem && <p className={styles.problem} role="alert">{problem}</p>}
                </div>
            )}
        </div>
    );
}
