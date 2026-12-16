'use client';

import { useEffect, useRef } from 'react';
import viewer from '../ModelViewer.module.css';

interface Props {
    /** Fields read for each frame, and roughly how many MB that is. */
    fields: number;
    megabytes: number;
    onAcknowledge: () => void;
    onDismiss: () => void;
}

/**
 * Shown the first time Play is pressed on a comparison that is cheap enough to animate. Both buttons start playback; Escape
 * or a click elsewhere closes it without. Focus moves in and returns to the control that opened it.
 */
export function PlaybackHeadsUp({ fields, megabytes, onAcknowledge, onDismiss }: Props) {
    const root = useRef<HTMLDivElement>(null);
    const first = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        first.current?.focus();
        const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onDismiss(); };
        const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onDismiss(); } };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape, true);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape, true);
            opener?.focus?.();
        };
        // Opened once per mount; the callbacks are fresh closures each render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <div ref={root} className={viewer.headsUp} role="dialog" aria-labelledby="compare-heads-up-title" aria-describedby="compare-heads-up-body">
            <p id="compare-heads-up-title" className={viewer.headsUpTitle}>Animating a comparison is heavy</p>
            <p id="compare-heads-up-body" className={viewer.headsUpBody}>
                Every frame reads {fields} fields, about {megabytes} MB. That is a lot to stream, unless you have NASA wifi.
            </p>
            <div className={viewer.headsUpActions}>
                <button ref={first} type="button" className={viewer.headsUpPrimary} onClick={onAcknowledge}>I understand</button>
                <button type="button" className={viewer.headsUpSecondary} onClick={onAcknowledge}>I work at NASA</button>
            </div>
        </div>
    );
}
