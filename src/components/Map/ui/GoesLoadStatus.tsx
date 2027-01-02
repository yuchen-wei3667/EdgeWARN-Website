'use client';

import { useSyncExternalStore } from 'react';
import { goesLoadStore, goesStatusText, goesTilesText } from '../layers/goes/goesLoadStore';
import styles from './GoesLoadStatus.module.css';

/** Progress for the active GOES product, under its opacity slider and sector menu. */
export function GoesLoadStatus({ productId, composite }: { productId: string; composite: boolean }) {
    const state = useSyncExternalStore(goesLoadStore.subscribe, goesLoadStore.getSnapshot, goesLoadStore.getSnapshot);
    if (state.product !== productId || state.phase === 'idle') return null;
    const busy = state.phase !== 'ready' && state.phase !== 'error';
    const tiles = goesTilesText(state);
    return (
        <div className={styles.status} role="status" aria-live="polite" data-phase={state.phase}>
            <div className={styles.line}>
                <span className={styles.text}>{goesStatusText(state, composite)}</span>
                {tiles && <span className={styles.count}>{tiles}</span>}
            </div>
            {busy && (state.total > 0
                ? <progress className={styles.bar} value={state.done} max={state.total} />
                : <progress className={styles.bar} />)}
        </div>
    );
}
