'use client';

import { useMemo, type CSSProperties } from 'react';
import type { Colormap } from '@/types';
import { getColormapGradientStyle } from '@/components/UI/DataDisplay/colormapLegendUtils';
import { formatLegendValue, getColormapTicks, tickText } from '@edgewarn/web-utils/colormap';
import styles from './mobileMap.module.css';

const TARGET_TICKS = 5;
const MAX_LABELS = 5;
/** Centred labels closer than this (percent) to an edge would be clipped, so they are skipped. */
const EDGE_CLEARANCE = 8;
const EDGE_EPSILON = 0.5;

interface ColorScaleKeyProps {
    colormap: Colormap;
}

type Rgb = [number, number, number];
const isRgb = (rgb: unknown): rgb is Rgb => Array.isArray(rgb) && rgb.length >= 3 && rgb.slice(0, 3).every(Number.isFinite);
const rgbString = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;

/**
 * The colour key under the rail: a thin stepped (or continuous) ramp with values under it and the
 * unit after the last one. The layer name is the key's accessible name, not visible text.
 */
export function ColorScaleKey({ colormap }: ColorScaleKeyProps) {
    const name = colormap.name.replace(/_/g, ' ');
    const [min, max] = colormap.range;
    const stepped = colormap.interpolate === false || Boolean(colormap.uniformBlocks);

    // One block per threshold. Uniform maps give every block the same width;
    // the others size each block by the value span it covers, so ticks line up.
    const blocks = useMemo(() => {
        if (!stepped) return [];
        const thresholds = colormap.thresholds.filter(t => isRgb(t.rgb));
        return thresholds.map((threshold, index) => {
            const start = index === 0 ? min : threshold.value;
            const end = index < thresholds.length - 1 ? thresholds[index + 1].value : max;
            return {
                key: `${threshold.value}-${index}`,
                color: rgbString(threshold.rgb as Rgb),
                weight: colormap.uniformBlocks ? 1 : Math.max(0, end - start),
            };
        });
    }, [colormap, stepped, min, max]);

    const gradient = useMemo(() => {
        if (stepped) return null;
        const background = getColormapGradientStyle(colormap).background;
        return typeof background === 'string' ? background : null;
    }, [colormap, stepped]);

    const ticks = useMemo(() => {
        const all = getColormapTicks(colormap, TARGET_TICKS);
        const every = Math.ceil(all.length / MAX_LABELS);
        const kept = all
            .filter((_, index) => index % every === 0 || index === all.length - 1)
            .map(tick => ({
                ...tick,
                edge: tick.percent <= EDGE_EPSILON ? 'start' as const : tick.percent >= 100 - EDGE_EPSILON ? 'end' as const : null,
            }))
            .filter(tick => tick.edge !== null || (tick.percent >= EDGE_CLEARANCE && tick.percent <= 100 - EDGE_CLEARANCE));
        // A narrow key keeps the ends and the value nearest the middle.
        const middle = kept.reduce((best, tick, index) => (Math.abs(tick.percent - 50) < Math.abs(kept[best].percent - 50) ? index : best), 0);
        // Segment names are the whole key, so none of them is dropped on a narrow screen.
        return kept.map((tick, index) => ({ ...tick, minor: tick.edge === null && index !== middle && tick.label === undefined }));
    }, [colormap]);

    const units = colormap.units ? ` ${colormap.units}` : '';
    const span = colormap.segments?.length
        ? colormap.segments.map(segment => segment.label).join(', ')
        : `${formatLegendValue(min)} to ${formatLegendValue(max)}`;
    const label = `${name} colour key, ${span}${units}`;

    return (
        <div className={styles.key} role="img" aria-label={label}>
            {gradient ? (
                <div className={`${styles.ramp} ${styles.rampGradient}`} style={{ '--mm-gradient': gradient } as CSSProperties} />
            ) : (
                <div className={styles.ramp}>
                    {blocks.map(block => (
                        <span key={block.key} className={styles.block} style={{ '--mm-c': block.color, '--mm-w': block.weight } as CSSProperties} />
                    ))}
                </div>
            )}
            <div className={styles.values} aria-hidden="true">
                {ticks.map((tick, index) => (
                    <span
                        key={`${tick.value}-${index}`}
                        className={[
                            styles.value,
                            tick.edge === 'start' ? styles.valueStart : '',
                            tick.edge === 'end' ? styles.valueEnd : '',
                            tick.minor ? styles.valueMinor : '',
                        ].join(' ')}
                        style={{ '--mm-x': `${tick.percent}%` } as CSSProperties}
                    >
                        {tickText(tick)}{tick.edge === 'end' ? units : ''}
                    </span>
                ))}
            </div>
        </div>
    );
}
