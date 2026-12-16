'use client';

import type { ReactNode } from 'react';
import { Pause, Play, X } from 'lucide-react';
import { dayHourLabel } from './soundingModel';
import styles from './Sounding.module.css';

export type PhoneTab = 'skewt' | 'hodograph' | 'parameters';
const PHONE_TABS: readonly { id: PhoneTab; label: string }[] = [
    { id: 'skewt', label: 'Skew-T' }, { id: 'hodograph', label: 'Hodograph' },
    { id: 'parameters', label: 'Parameters' },
];

interface TabsProps { tab: PhoneTab; onTab: (tab: PhoneTab) => void }

/** One chart or table at a time on a phone. */
export function PhoneTabs({ tab, onTab }: TabsProps) {
    return (
        <div className={styles.phoneTabs} role="tablist" aria-label="Sounding view">
            {PHONE_TABS.map((t) => (
                <button key={t.id} type="button" role="tab" className={styles.tab} aria-selected={tab === t.id} onClick={() => onTab(t.id)}>{t.label}</button>
            ))}
        </div>
    );
}

interface DockProps {
    times: readonly number[];
    index: number;
    playing: boolean;
    onSeek: (index: number) => void;
    onTogglePlay: () => void;
    lead: string;
}

/** Play and the valid-time slider, docked at the bottom of a phone. */
export function PlaybackDock({ times, index, playing, onSeek, onTogglePlay, lead }: DockProps) {
    const empty = times.length === 0 || index < 0;
    return (
        <section className={styles.dock} aria-label="Valid time">
            <button type="button" className={styles.dockPlay} onClick={onTogglePlay} disabled={times.length < 2} aria-label={playing ? 'Pause' : 'Play the valid times'}>
                {playing ? <Pause aria-hidden fill="currentColor" strokeWidth={0} /> : <Play aria-hidden fill="currentColor" strokeWidth={0} />}
            </button>
            <div className={styles.dockReadout}>
                <span className={styles.dockTime}>{empty ? '--' : dayHourLabel(times[index])}</span>
                <span className={styles.dockLead}>{empty ? 'No run yet' : lead}</span>
            </div>
            <input
                className={styles.dockSlider}
                type="range"
                min={0}
                max={Math.max(0, times.length - 1)}
                step={1}
                value={Math.max(0, index)}
                disabled={times.length < 2}
                aria-label="Valid time"
                aria-valuetext={empty ? 'No run yet' : `${dayHourLabel(times[index])}, ${lead}`}
                onChange={(event) => onSeek(Number(event.target.value))}
            />
        </section>
    );
}

export type SheetId = 'location' | 'compare' | 'parcels' | 'source';
const SHEET_TABS: readonly { id: SheetId; label: string }[] = [
    { id: 'location', label: 'Location' }, { id: 'compare', label: 'Compare' },
    { id: 'parcels', label: 'Parcels' }, { id: 'source', label: 'Data source' },
];

interface SheetProps {
    open: SheetId | null;
    onSelect: (id: SheetId) => void;
    onClose: () => void;
    children: ReactNode;
}

/** The phone's menu: a bottom sheet with the Location, Compare, Parcels and Data source windows as tabs. */
export function PhoneSheet({ open, onSelect, onClose, children }: SheetProps) {
    const shown = open ?? 'location';
    return (
        <>
            <button type="button" className={styles.scrim} data-open={open !== null} aria-label="Close menu" tabIndex={-1} onClick={onClose} />
            <section className={styles.sheet} data-open={open !== null} role="dialog" aria-label={SHEET_TABS.find((t) => t.id === shown)?.label} aria-hidden={open === null}>
                <span className={styles.grip} aria-hidden="true" />
                <div className={styles.sheetHead}>
                    <div className={styles.sheetTabs} role="tablist" aria-label="Menu">
                        {SHEET_TABS.map((t) => (
                            <button key={t.id} type="button" role="tab" className={styles.tab} aria-selected={shown === t.id} onClick={() => onSelect(t.id)}>{t.label}</button>
                        ))}
                    </div>
                    <button type="button" className={styles.iconButton} aria-label="Close menu" onClick={onClose}><X aria-hidden="true" /></button>
                </div>
                <div className={styles.sheetBody}>{children}</div>
            </section>
        </>
    );
}
