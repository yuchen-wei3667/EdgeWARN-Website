'use client';

import { useId } from 'react';
import {
    RELIEF_MAX_SCALE, RELIEF_MIN_SCALE, RELIEF_SCALE_STEP, reliefScaleLabel, type ReliefView,
} from '@/components/Map/layers/models/modelRelief';
import styles from './ReliefControl.module.css';

interface Props {
    view: ReliefView;
    /** The field on screen has a height: only geopotential height, snowfall, snow depth, SWE, snow cover, 1-h precipitation, precipitation rate and wind do. Any other field still tilts, drawn flat. */
    supported: boolean;
    onChange: (patch: Partial<ReliefView>) => void;
    /** `bar`: one line in a header row. `row`: a labelled row in a window or sheet. */
    layout?: 'bar' | 'row';
}

/**
 * Switches a model field between the bird's-eye map (2D) and the 3D height view, where the field stands as a surface
 * coloured by its scale. In 3D a slider sets how tall the surface stands. The press answers at once: the thumb slides
 * and the camera starts to tilt on the same frame.
 */
export function ReliefControl({ view, supported, onChange, layout = 'bar' }: Props) {
    const sliderId = useId();
    const on = view.on;
    return (
        <div className={styles.root} role="group" aria-label="Map view" data-layout={layout}>
            {layout === 'row' && <span className={styles.label}>View</span>}
            <div className={styles.switch} data-on={on}>
                <span className={styles.thumb} aria-hidden="true" />
                <button
                    type="button" className={styles.option} aria-pressed={!on}
                    title="Bird's-eye map" aria-label="2D, bird's-eye map"
                    onClick={() => onChange({ on: false })}
                >2D</button>
                <button
                    type="button" className={styles.option} aria-pressed={on}
                    title={supported ? 'Show the field as heights' : 'Tilt the map'}
                    aria-label={supported ? '3D, show the field as heights' : '3D, tilt the map'}
                    onClick={() => onChange({ on: true })}
                >3D</button>
            </div>
            {on && supported && (
                <span className={styles.height}>
                    <label htmlFor={sliderId} className={styles.label}>Height</label>
                    <input
                        id={sliderId} type="range" className={styles.slider}
                        min={RELIEF_MIN_SCALE} max={RELIEF_MAX_SCALE} step={RELIEF_SCALE_STEP} value={view.scale}
                        aria-valuetext={reliefScaleLabel(view.scale)}
                        onChange={(event) => onChange({ scale: Number(event.target.value) })}
                    />
                    <output htmlFor={sliderId} className={styles.value}>{reliefScaleLabel(view.scale)}</output>
                </span>
            )}
        </div>
    );
}
