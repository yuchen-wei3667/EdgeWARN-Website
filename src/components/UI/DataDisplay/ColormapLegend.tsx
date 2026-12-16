'use client';

import { Colormap } from '@/types';
import { useMemo, useRef, useState } from 'react';
import { getColormapGradientStyle } from './colormapLegendUtils';
import { getColormapTicks, thinColormapTicks, tickText } from '@edgewarn/web-utils/colormap';
import { useLegendTickCapacity } from './useLegendTickCapacity';

function Attribution() {
    return (
        <div className="ew-map-colormap__right">
            <span className="ew-map-colormap__attribution">
                EdgeWARN • OSM • Terrestris
            </span>
        </div>
    );
}

interface ColormapLegendProps {
    colormap: Colormap | null;
    availableColormaps?: Colormap[];
    selectedIndex?: number;
    onSelect?: (index: number) => void;
    hasPlayback?: boolean;
}

/**
 * ColormapLegend component displays a color gradient legend for the active map layer.
 * Designed as a solid, ultra-thin footer bar using a flex layout.
 */
export default function ColormapLegend({ colormap, availableColormaps, selectedIndex, onSelect }: ColormapLegendProps) {
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const barRef = useRef<HTMLDivElement>(null);
    const maxTicks = useLegendTickCapacity(barRef, colormap);

    // Derived state
    const canSwitch = availableColormaps && availableColormaps.length > 1;

    const gradientStyle = useMemo(() => {
        return getColormapGradientStyle(colormap);
    }, [colormap]);

    const displayTicks = useMemo(() => {
        const ticks = getColormapTicks(colormap);
        return maxTicks === null ? ticks : thinColormapTicks(ticks, maxTicks);
    }, [colormap, maxTicks]);

    // --- 1. Empty State ---
    if (!colormap) {
        return (
            <div className={`
                ew-map-colormap ew-map-colormap--empty ew-map-colormap--desktop-only
                md:relative md:w-full md:pb-0
            `}>

                {/* CENTER: Message */}
                <div className="ew-map-colormap__center">
                    <span className="ew-map-colormap__empty-label">
                        No Active Data Layer
                    </span>
                </div>

                {/* RIGHT: Attribution */}
                <Attribution />
            </div>
        );
    }

    const { units, name } = colormap;

    return (
        <div
            className={`
                ew-map-colormap ew-map-colormap--desktop-only
                md:relative md:w-full md:pb-0
                ${canSwitch ? 'md:cursor-pointer' : ''}
            `}
            onClick={() => {
                if (canSwitch && window.innerWidth >= 768) {
                    setIsMenuOpen(!isMenuOpen);
                }
            }}
            title={canSwitch ? "Click to switch active colormap" : undefined}
        >

            {/* LEFT: Product Name & Units */}
            <div className="ew-map-colormap__left">
                <span className="ew-map-colormap__name">
                    {name.replace(/_/g, ' ')}
                </span>
                <span className="ew-map-colormap__units">
                    {units}
                </span>
                {canSwitch && (
                    <div className="ew-map-colormap__caret-wrap hidden md:flex">
                        <svg className={`ew-map-colormap__caret ${isMenuOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                    </div>
                )}
            </div>

            {/* Dropdown Menu */}
            {isMenuOpen && availableColormaps && (
                <div
                    className="absolute left-0 mb-2 w-56 ew-map-colormap__menu"
                    style={{ bottom: '100%' }}
                >
                    <div className="ew-map-colormap__menu-header">
                        Select Layer Color
                    </div>
                    {availableColormaps.map((cm, idx) => (
                        <div
                            key={idx}
                            className={`ew-map-colormap__menu-item ${idx === selectedIndex ? 'ew-map-colormap__menu-item--active' : ''}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                onSelect?.(idx);
                                setIsMenuOpen(false);
                            }}
                        >
                            <span>{cm.name.replace(/_/g, ' ')}</span>
                            {idx === selectedIndex && (
                                <svg className="w-3 h-3 text-cyan-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* Backdrop for menu */}
            {isMenuOpen && (
                <div className="fixed inset-0 z-40" onClick={() => setIsMenuOpen(false)} />
            )}

            {/* CENTER: Gradient Bar */}
            <div ref={barRef} className="flex-1 relative overflow-hidden group min-w-0">
                {/* Gradient Background */}
                <div
                    className="absolute inset-0 w-full h-full opacity-90"
                    style={gradientStyle}
                />

                {/* Subtle Overlay for Contrast */}
                <div className="absolute inset-0 ew-map-colormap__overlay pointer-events-none" />

                {/* Tick Labels */}
                {displayTicks.map((tick, i) => {
                    let transformClass = '-translate-x-1/2';
                    const leftStyle = `${tick.percent}%`;

                    if (tick.percent < 2) {
                        // Align left for the very start
                        transformClass = 'translate-x-[2px]'; // Slight padding to not touch edge
                    } else if (tick.percent > 98) {
                        // Align right for the very end
                        transformClass = '-translate-x-[calc(100%+2px)]';
                    }

                    return (
                        <span
                            key={i}
                            className={`absolute top-1/2 -translate-y-1/2 ew-map-colormap__tick transform ${transformClass} z-10 transition-all duration-200 group-hover:scale-110`}
                            style={{ left: leftStyle }}
                        >
                            {tickText(tick)}
                        </span>
                    );
                })}
            </div>

            {/* RIGHT: Attribution */}
            <Attribution />

        </div>
    );
}
