'use client';

import { ArrowLeftRight, Crosshair, X } from 'lucide-react';
import styles from './SplitView.module.css';

interface SplitDividerProps {
    canSwap: boolean;
    /** Why Swap is off, when it is. */
    swapBlockedReason: string | null;
    onSwap: () => void;
    linkCursor: boolean;
    onToggleLinkCursor: () => void;
    onClose: () => void;
}

/** The fixed bar between the two maps, with Swap sides, Link cursor and Close split. */
export function SplitDivider({ canSwap, swapBlockedReason, onSwap, linkCursor, onToggleLinkCursor, onClose }: SplitDividerProps) {
    return (
        <div className={styles.divider} role="separator" aria-orientation="vertical">
            <div className={styles.hub} data-tour="split-hub" role="toolbar" aria-label="Split view" aria-orientation="vertical">
                <button type="button" className={styles.hubButton} onClick={onSwap} disabled={!canSwap} title={canSwap ? 'Swap sides' : swapBlockedReason ?? 'Swap sides'} aria-label="Swap sides">
                    <ArrowLeftRight aria-hidden="true" />
                </button>
                <button type="button" className={styles.hubButton} onClick={onToggleLinkCursor} aria-pressed={linkCursor} title="Link cursor" aria-label="Link cursor">
                    <Crosshair aria-hidden="true" />
                </button>
                <button type="button" className={styles.hubButton} onClick={onClose} title="Close split (S)" aria-label="Close split" aria-keyshortcuts="S">
                    <X aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}
