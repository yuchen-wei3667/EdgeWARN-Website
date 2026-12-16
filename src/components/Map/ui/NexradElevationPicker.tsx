'use client';

import { useEffect, useRef, useState } from 'react';
import type { NexradElevationOption } from '@/types';
import { ChevronUp } from 'lucide-react';
import { receivedLabel } from './receivedLabel';

function Received({ value }: { value: number | null }) {
    if (value === null) return <span className="text-slate-600">-</span>;
    const { text, loading } = receivedLabel(value);
    const tone = text === 'Loaded' ? 'text-emerald-400' : loading ? 'text-amber-300' : 'text-slate-500';
    return <span className={`tabular-nums ${tone}`}>{text}</span>;
}

interface NexradElevationPickerProps {
    options: NexradElevationOption[];
    value: string;
    onChange: (value: string) => void;
}

/** The elevation list with how much of each cut has arrived beside it. */
export function NexradElevationPicker({ options, value, onChange }: NexradElevationPickerProps) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const selected = options.find((option) => option.value === value);

    useEffect(() => {
        if (!open) return;
        const close = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', close);
        return () => document.removeEventListener('pointerdown', close);
    }, [open]);

    const move = (from: HTMLElement, step: 1 | -1) => {
        const rows = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])') ?? []);
        rows[rows.indexOf(from) + step]?.focus();
    };

    return (
        <div
            ref={rootRef}
            className="relative min-w-[7.25rem] flex-1 md:max-w-[9.5rem] md:flex-none"
            onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); } }}
        >
            <button
                type="button"
                disabled={options.length === 0}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 shadow-sm shadow-black/20 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900/70 disabled:text-slate-500"
            >
                <span>{options.length === 0 ? 'Reading scan' : selected?.label ?? 'Elevation'}</span>
                <span className="flex items-center gap-1.5">
                    {selected && <Received value={selected.received} />}
                    <ChevronUp size={12} className={`text-slate-500 transition-transform ${open ? '' : 'rotate-180'}`} />
                </span>
            </button>

            {open && (
                <ul
                    role="listbox"
                    aria-label="Elevation"
                    className="absolute bottom-full left-0 mb-2 max-h-[min(20rem,50vh)] min-w-full overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/95 p-1 text-xs shadow-[0_18px_40px_rgba(2,6,23,0.55)] backdrop-blur-xl"
                >
                    {options.map((option) => (
                        <li
                            key={option.value}
                            role="option"
                            tabIndex={option.disabled ? -1 : 0}
                            aria-selected={option.value === value}
                            aria-disabled={option.disabled}
                            onClick={() => { if (!option.disabled) { onChange(option.value); setOpen(false); } }}
                            onKeyDown={(event) => {
                                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); move(event.currentTarget, event.key === 'ArrowDown' ? 1 : -1); }
                                else if ((event.key === 'Enter' || event.key === ' ') && !option.disabled) { event.preventDefault(); onChange(option.value); setOpen(false); }
                            }}
                            className={`flex items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 outline-none ${
                                option.disabled ? 'cursor-not-allowed text-slate-600'
                                    : option.value === value ? 'cursor-pointer bg-cyan-500/15 text-cyan-100'
                                        : 'cursor-pointer text-slate-200 hover:bg-slate-800 focus-visible:bg-slate-800'
                            }`}
                        >
                            <span>{option.label}</span>
                            <Received value={option.received} />
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
