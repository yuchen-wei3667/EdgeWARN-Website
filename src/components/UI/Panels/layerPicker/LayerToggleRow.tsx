'use client';

import { useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import styles from './layerPicker.module.css';
import type { OpacityBinding } from './layerBindings';
import { OpacityControl } from './OpacityControl';

interface LayerToggleRowProps {
    label: string;
    on: boolean;
    loading?: boolean;
    onToggle: () => void;
    opacity?: OpacityBinding;
    /** Shown under the row while it is on. */
    extras?: ReactNode;
    /** The row cannot be switched on; this says why. */
    disabledReason?: string;
}

/** One independent layer. The whole row is the switch; the opacity button sits beside it. */
export function LayerToggleRow({ label, on, loading, onToggle, opacity, extras, disabledReason }: LayerToggleRowProps) {
    const [showOpacity, setShowOpacity] = useState(false);
    return (
        <div className={styles.singleWrap} data-on={on}>
            <div className={styles.singleLine}>
                <button type="button" role="switch" aria-checked={on} className={styles.single} disabled={!!disabledReason} onClick={onToggle}>
                    <span className={styles.track} data-on={on} data-loading={loading ? 'true' : undefined} aria-hidden="true" />
                    <span className={styles.singleLabel}>{label}</span>
                </button>
                {on && opacity && (
                    <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={`${label} opacity`}
                        aria-expanded={showOpacity}
                        title="Adjust opacity"
                        onClick={() => setShowOpacity((open) => !open)}
                    >
                        <SlidersHorizontal size={14} aria-hidden="true" />
                    </button>
                )}
            </div>
            {disabledReason && <p className={styles.disabledNote} role="note">{disabledReason}</p>}
            {on && opacity && showOpacity && <div className={styles.indent}><OpacityControl opacity={opacity} label={label} /></div>}
            {on && extras && <div className={styles.indent}>{extras}</div>}
        </div>
    );
}
