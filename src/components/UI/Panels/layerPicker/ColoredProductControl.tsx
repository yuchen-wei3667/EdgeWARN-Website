'use client';

import { useId, type CSSProperties } from 'react';
import type { LayerProduct } from './buildLayerFamilies';
import styles from './layerPicker.module.css';

export function ColoredProductControl({ products, index, valueText, label, color, gradient, onSelect }: {
    products: LayerProduct[];
    index: number;
    valueText: string;
    label: string;
    color: string;
    gradient: string;
    onSelect: (id: string) => void;
}) {
    const id = useId();
    const palette = { '--slider-selected': color, '--slider-gradient': gradient } as CSSProperties;
    return (
        <div className={`${styles.opacity} ${styles.coloredSlider}`} style={palette}>
            <input
                id={id}
                type="range"
                className={`${styles.opacityRange} ${styles.coloredRange}`}
                min={0}
                max={products.length - 1}
                step={1}
                value={index}
                aria-label={label}
                aria-valuetext={valueText}
                onChange={(event) => onSelect(products[Number(event.target.value)].id)}
            />
            <output htmlFor={id} className={styles.opacityValue}>{valueText}</output>
        </div>
    );
}
