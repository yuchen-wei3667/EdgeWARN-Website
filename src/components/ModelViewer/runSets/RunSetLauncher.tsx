'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, LayoutGrid } from 'lucide-react';
import type { useModelViewer } from '../useModelViewer';
import { DPROGDT_DEFAULT, RUN_SET_TITLES, dprogdtLimit, runSetUnavailable, type RunSetKind } from './runSets';
import compareStyles from '../compare/Compare.module.css';
import styles from './RunSets.module.css';

const ENTRIES: ReadonlyArray<{ kind: RunSetKind; detail: string }> = [
    { kind: 'dprogdt', detail: 'The last runs valid at this time, newest first' },
    { kind: 'stamps', detail: 'Every ensemble member at this time' },
];

/** The layout bar's way in to dprog/dt and postage stamps, beside Compare. Both start from the active panel. */
export function RunSetLauncher({ viewer }: { viewer: ReturnType<typeof useModelViewer> }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const menuId = useId();

    useEffect(() => {
        if (!open) return;
        const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
        const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape, true);
        return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape, true); };
    }, [open]);

    const { dataset, product } = viewer;
    const comparison = viewer.activeCompare !== null;
    const choose = (kind: RunSetKind) => {
        setOpen(false);
        viewer.setRunSet(kind === 'stamps' ? { kind } : { kind, count: Math.min(DPROGDT_DEFAULT, dprogdtLimit(dataset, product)) });
    };

    return (
        <div className={compareStyles.launcher} ref={root}>
            <button ref={trigger} type="button" className={compareStyles.launcherButton} aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(value => !value)}>
                <LayoutGrid aria-hidden="true" />
                Run sets
                <ChevronDown aria-hidden="true" className={compareStyles.chevron} data-open={open} />
            </button>
            {open && (
                <div id={menuId} className={compareStyles.launcherMenu}>
                    {ENTRIES.map(({ kind, detail }) => {
                        const reason = runSetUnavailable(kind, dataset, product, comparison);
                        return (
                            <button key={kind} type="button" className={`${compareStyles.launcherItem} ${reason ? styles.unavailable : ''}`} disabled={reason !== null} onClick={() => choose(kind)}>
                                <span className={`${compareStyles.launcherName} ${styles.name}`}>{RUN_SET_TITLES[kind]}</span>
                                <span className={compareStyles.launcherDetail}>{reason ?? detail}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
