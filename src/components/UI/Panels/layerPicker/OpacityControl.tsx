'use client';

import { useId } from 'react';
import styles from './layerPicker.module.css';
import type { OpacityBinding } from './layerBindings';

export function OpacityControl({ opacity, label }: { opacity: OpacityBinding; label: string }) {
    const id = useId();
    return (
        <div className={styles.opacity}>
            <label htmlFor={id} className={styles.opacityLabel}>Opacity</label>
            <input
                id={id}
                type="range"
                className={styles.opacityRange}
                min={0}
                max={1}
                step={0.05}
                value={opacity.value}
                aria-label={`${label} opacity`}
                onChange={(event) => opacity.set(parseFloat(event.target.value))}
            />
            <output htmlFor={id} className={styles.opacityValue}>{Math.round(opacity.value * 100)}%</output>
        </div>
    );
}
