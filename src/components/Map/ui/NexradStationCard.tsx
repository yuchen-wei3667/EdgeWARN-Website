'use client';

import type { NexradCardState } from '@/types';
import { Radio, X } from 'lucide-react';
import { getNexradProductLabel } from '../layers/nexrad/nexradProducts';
import { LiveAnnouncer } from '../a11y/LiveAnnouncer';
import { NexradElevationPicker } from './NexradElevationPicker';

interface NexradStationCardProps {
    cardState: NexradCardState | null;
    /** Why nothing new is arriving (waiting for the next scan, station offline, NOAA unreachable); null when all is well. */
    receivingText?: string | null;
    /** The Receiving state in words, announced when it changes (see receivingAnnouncement). */
    announcement?: string;
    /** The full-width colour scale strip is showing along the bottom edge (no timeline bar), so the card sits above it. */
    aboveScaleStrip?: boolean;
}

export function NexradStationCard({ cardState, receivingText = null, announcement = '', aboveScaleStrip = false }: NexradStationCardProps) {
    if (!cardState) return null;

    const { site, selection, productOptions, elevationOptions, acquisition } = cardState;
    const title = `${site.id} - ${getNexradProductLabel(selection.product)}`;
    const subtext = acquisition
        ? `Scan ${acquisition.time}${acquisition.repeat ? ` · ${acquisition.repeat}` : ''}${acquisition.arriving ? ' · arriving' : ''}${acquisition.provisional ? ', waiting for the Doppler cut' : ''}`
        : 'Loading scan';

    return (
        <div className={`pointer-events-auto absolute left-[0.3rem] right-3 z-[540] md:right-auto ${aboveScaleStrip ? 'bottom-[var(--ew-map-strip-clearance)]' : 'bottom-[0.3rem] md:left-[var(--ew-map-legend-clearance)]'}`}>
            <div className="max-w-[min(100%,46rem)] rounded-2xl border border-slate-700/70 bg-slate-950/88 px-3 py-2 shadow-[0_18px_40px_rgba(2,6,23,0.55)] backdrop-blur-xl">
                <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
                    <div className="flex min-w-0 items-center gap-2 pr-1 text-slate-100">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300">
                            <Radio size={16} />
                        </span>
                        <div className="min-w-0" title={site.name}>
                            <div className="truncate text-sm font-semibold tracking-wide text-slate-50">{title}</div>
                            <div className="truncate text-[11px] text-slate-400">{subtext}</div>
                            {receivingText && <div className="truncate text-[11px] text-amber-300">{receivingText}</div>}
                            <LiveAnnouncer text={announcement} />
                        </div>
                    </div>

                    <label className="min-w-[10.5rem] flex-1 text-[11px] font-medium text-slate-400 md:max-w-[13rem] md:flex-none">
                        <select
                            value={selection.product}
                            onChange={(event) => cardState.onProductChange(event.target.value as typeof selection.product)}
                            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 shadow-sm shadow-black/20"
                        >
                            {productOptions.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                    </label>

                    <NexradElevationPicker
                        options={elevationOptions}
                        value={selection.elevation ?? ''}
                        onChange={cardState.onElevationChange}
                    />

                    <button
                        type="button"
                        onClick={cardState.onClose}
                        className="ml-auto shrink-0 rounded-xl p-2 text-slate-500 transition hover:bg-slate-900 hover:text-slate-200"
                        aria-label={`Close station ${site.id}`}
                    >
                        <X size={16} />
                    </button>
                </div>
            </div>
        </div>
    );
}
