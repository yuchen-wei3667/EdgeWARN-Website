'use client';

import { useEffect, useState } from 'react';
import { advanceAnnouncement, announcementKey, type ModeChipResult } from './modeChip';
import styles from './ModeChip.module.css';

/** The age on the chip is refreshed on this interval. It re-renders the timeline clock only, never the map. */
const NOW_TICK_MS = 30_000;

/** Current time for the chip's age. Null until mounted, so the server and first client render match. */
export function useNowMs(): number | null {
    const [now, setNow] = useState<number | null>(null);
    useEffect(() => {
        const update = () => setNow(Date.now());
        update();
        const timer = window.setInterval(update, NOW_TICK_MS);
        return () => window.clearInterval(timer);
    }, []);
    return now;
}

interface ModeChipProps {
    chip: ModeChipResult;
}

/**
 * The map mode beside the frame time. The live region is always mounted and is set when the chip's
 * state key changes (for example live to stale, or radar loading to live), never for the age or frame time.
 */
export function ModeChip({ chip }: ModeChipProps) {
    const kind = chip.mode.kind;
    const stale = chip.mode.kind === 'live' && chip.mode.stale;
    const radarState = chip.mode.kind === 'radar' && chip.mode.state !== 'live' && chip.mode.state !== 'replay' ? chip.mode.state : undefined;
    const [seen, setSeen] = useState<string | null>(null);
    const [announcement, setAnnouncement] = useState('');
    // Adjusting state while rendering, the React pattern for "reset when a prop changes". The first key is silent.
    const step = advanceAnnouncement(seen, announcementKey(chip.mode), chip.ariaText);
    if (step.seen !== seen) setSeen(step.seen);
    if (step.announce !== null) setAnnouncement(step.announce);

    return (
        <span className={styles.root}>
            <span className={styles.chip} data-mode={kind} data-stale={stale ? 'true' : undefined} data-state={radarState}
                data-archive={chip.mode.kind === 'replay' && chip.mode.archive ? 'true' : undefined}
                data-loading={chip.mode.kind === 'replay' && chip.mode.loading ? 'true' : undefined}>
                <span className={styles.dot} aria-hidden="true" />
                {chip.text}
            </span>
            {chip.secondary && <span className={styles.secondary}>{chip.secondary}</span>}
            <span role="status" aria-atomic="true" className="sr-only">{announcement}</span>
        </span>
    );
}
