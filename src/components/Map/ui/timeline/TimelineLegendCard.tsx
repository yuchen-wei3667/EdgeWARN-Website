'use client';

import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useDismiss } from '@/hooks/useDismiss';
import { Check, ChevronUp } from 'lucide-react';
import type { Colormap } from '@/types';
import { getColormapGradientStyle } from '@/components/UI/DataDisplay/colormapLegendUtils';
import { getColormapTicks, thinColormapTicks, tickText } from '@edgewarn/web-utils/colormap';
import { useLegendTickCapacity } from '@/components/UI/DataDisplay/useLegendTickCapacity';
import styles from './TimelineBar.module.css';

const EDGE_PERCENT = 2;
const ATTRIBUTION = 'EdgeWARN, OSM, Terrestris';

interface TimelineLegendCardProps {
    colormap: Colormap | null;
    availableColormaps: Colormap[];
    selectedIndex: number;
    onSelect: (index: number) => void;
    /** Contour lines on the map, which have no colour scale: each listed under the scale with its colour and spacing. */
    lines?: readonly LegendLine[];
}

export interface LegendLine {
    name: string;
    /** The spacing, as in "every 6 dam". */
    detail: string;
    color: string;
}

function LineRows({ lines }: { lines: readonly LegendLine[] }) {
    return (
        <ul className={styles.lineRows} aria-label="Contour lines">
            {lines.map(line => (
                <li key={line.name} className={styles.lineRow}>
                    <i className={styles.lineGlyph} style={{ '--tl-line-color': line.color } as CSSProperties} aria-hidden />
                    <span className={styles.lineName}>{line.name}</span>
                    <span className={styles.lineDetail}>{line.detail}</span>
                </li>
            ))}
        </ul>
    );
}

const displayName = (colormap: Colormap) => colormap.name.replace(/_/g, ' ');

/** The colour scale for the top layer, floating above the timeline's left end. */
export function TimelineLegendCard({ colormap, availableColormaps, selectedIndex, onSelect, lines = [] }: TimelineLegendCardProps) {
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const cardRef = useRef<HTMLDivElement>(null);
    const gradientRef = useRef<HTMLDivElement>(null);
    const maxTicks = useLegendTickCapacity(gradientRef, colormap);
    const canSwitch = availableColormaps.length > 1;

    // Close the menu on an outside click or Escape.
    const closeMenu = useCallback(() => setIsMenuOpen(false), []);
    useDismiss(cardRef, isMenuOpen, closeMenu);

    const gradientStyle = useMemo(() => getColormapGradientStyle(colormap), [colormap]);
    const ticks = useMemo(() => {
        const all = getColormapTicks(colormap);
        return maxTicks === null ? all : thinColormapTicks(all, maxTicks);
    }, [colormap, maxTicks]);

    if (!colormap && lines.length > 0) {
        return <div className={styles.card}><LineRows lines={lines} /></div>;
    }

    if (!colormap) {
        return (
            <div className={styles.card}>
                <div className={styles.cardHead}>
                    <span className={styles.empty}>No color scale</span>
                    <span className={styles.attribution} title={ATTRIBUTION}>{ATTRIBUTION}</span>
                </div>
            </div>
        );
    }

    const label = (
        <>
            <span className={styles.name} title={colormap.description}>{displayName(colormap)}</span>
            <span className={styles.units}>{colormap.units}</span>
        </>
    );

    return (
        <div ref={cardRef} className={styles.card}>
            <div className={styles.cardHead}>
                {canSwitch ? (
                    <button
                        type="button"
                        className={styles.switcher}
                        aria-haspopup="listbox"
                        aria-expanded={isMenuOpen}
                        title="Switch color scale"
                        onClick={() => setIsMenuOpen((open) => !open)}
                    >
                        {label}
                        <ChevronUp className={styles.caret} data-open={isMenuOpen} aria-hidden />
                    </button>
                ) : (
                    <span className={styles.switcher}>{label}</span>
                )}
                <span className={styles.attribution} title={ATTRIBUTION}>{ATTRIBUTION}</span>
            </div>

            <div ref={gradientRef} className={styles.gradient} style={gradientStyle} />
            <div className={styles.ticks} aria-hidden>
                {ticks.map((tick, i) => (
                    <span
                        key={i}
                        className={styles.tick}
                        style={{ left: `${tick.percent}%` }}
                        data-edge={tick.percent < EDGE_PERCENT ? 'start' : tick.percent > 100 - EDGE_PERCENT ? 'end' : undefined}
                    >
                        {tickText(tick)}
                    </span>
                ))}
            </div>

            {lines.length > 0 && <LineRows lines={lines} />}

            {isMenuOpen && (
                <div className={`${styles.menu} ew-map-colormap__menu`} role="listbox" aria-label="Color scale">
                    {availableColormaps.map((cm, idx) => (
                        <button
                            key={idx}
                            type="button"
                            role="option"
                            aria-selected={idx === selectedIndex}
                            className={`ew-map-colormap__menu-item ${idx === selectedIndex ? 'ew-map-colormap__menu-item--active' : ''}`}
                            onClick={() => {
                                onSelect(idx);
                                setIsMenuOpen(false);
                            }}
                        >
                            <span>{displayName(cm)}</span>
                            {idx === selectedIndex && <Check size={12} aria-hidden />}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
