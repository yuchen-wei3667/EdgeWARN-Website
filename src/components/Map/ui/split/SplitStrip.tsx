'use client';

import { useMemo, type CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Colormap } from '@/types';
import { colormapGradient, formatReading } from './splitLayers';
import styles from './SplitView.module.css';

interface SplitStripProps {
    side: 'left' | 'right';
    /** Where the layer comes from: MRMS, GOES or the model dataset. */
    source: string | null;
    /** The layer's name, or null when the side shows none. */
    name: string | null;
    colormap: Colormap | null;
    /** Opens this side's layer window: Map layers for the left, Right map layers for the right. */
    onOpenPicker: () => void;
    pickerOpen: boolean;
}

/** The band across the top of one side of the split: its layer, a button to its layer window, and its scale. */
export function SplitStrip({ side, source, name, colormap, onOpenPicker, pickerOpen }: SplitStripProps) {
    const ramp = useMemo(() => (colormap ? colormapGradient(colormap) : null), [colormap]);

    return (
        <div className={styles.strip}>
            <button
                type="button"
                className={styles.stripButton}
                data-tour={side === 'right' ? 'split-picker' : undefined}
                aria-label={`${side === 'left' ? 'Left' : 'Right'} map layer: ${name ?? 'none'}. ${side === 'left' ? 'Open Map layers' : 'Open Right map layers'}`}
                aria-haspopup="dialog"
                aria-expanded={pickerOpen}
                onClick={onOpenPicker}
            >
                {source && <span className={styles.stripSource}>{source}</span>}
                <span className={styles.stripName} title={name ?? undefined}>{name ?? 'Pick a layer'}</span>
                <ChevronDown aria-hidden="true" className={styles.stripChevron} />
            </button>
            {colormap && ramp && (
                <span className={styles.scale} aria-label={`Scale ${formatReading(colormap.range[0], '')} to ${formatReading(colormap.range[1], colormap.units)}`}>
                    <span aria-hidden="true">{formatReading(colormap.range[0], '')}</span>
                    <span className={styles.ramp} aria-hidden="true" style={{ '--split-ramp': ramp } as CSSProperties} />
                    <span aria-hidden="true">{formatReading(colormap.range[1], colormap.units)}</span>
                </span>
            )}
        </div>
    );
}
