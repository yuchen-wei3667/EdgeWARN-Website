'use client';

import { useEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import type { ClickPopupAnchor } from '../utils/alertPopup';
import { POPUP_ICONS, type PopupIconName } from './popupIcons';
import { attachSheetDrag } from './sheetDrag';
import './popup.css';

export function PopupIcon({ name, className = '' }: { name: PopupIconName; className?: string }) {
    return <svg className={`ew-pop__glyph ${className}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: POPUP_ICONS[name] }} />;
}

interface PopupFrameProps extends HTMLAttributes<HTMLDivElement> {
    /** Phones: a sheet along the bottom, dragged down to dismiss. */
    docked: boolean;
    anchor: ClickPopupAnchor;
    /** The user's drag away from the anchor, desktop only. */
    offset?: { x: number; y: number };
    onDismiss: () => void;
    /** A sideways swipe on the sheet pages. */
    onPage?: (direction: 1 | -1, velocity: number) => void;
    children: ReactNode;
}

/** Where a React popup sits: at the tapped point, or docked on the compact map. */
export function PopupFrame({ docked, anchor, offset, onDismiss, onPage, children, ...rest }: PopupFrameProps) {
    const ref = useRef<HTMLDivElement>(null);
    const callbacks = useRef({ onDismiss, onPage });
    useEffect(() => { callbacks.current = { onDismiss, onPage }; });

    useEffect(() => {
        const sheet = ref.current;
        if (!docked || !sheet) return;
        return attachSheetDrag(sheet, {
            onDismiss: () => callbacks.current.onDismiss(),
            onPage: () => callbacks.current.onPage,
            pageTarget: () => sheet.querySelector<HTMLElement>('.ew-pop'),
        });
    }, [docked]);

    return (
        <div
            {...rest}
            ref={ref}
            className={docked ? 'ew-pop-dock' : 'ew-pop-anchor'}
            style={docked ? undefined : {
                '--pp-x': `${anchor.x + (offset?.x ?? 0)}px`,
                '--pp-y': `${anchor.y + (offset?.y ?? 0)}px`,
                '--pp-shift': anchor.placement === 'above' ? '-100%' : '0%',
            } as CSSProperties}
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
        >
            {docked && <div className="ew-pop-dock__grab" aria-hidden="true" />}
            {children}
        </div>
    );
}
