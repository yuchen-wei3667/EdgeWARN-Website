'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Settings, X } from 'lucide-react';
import { detentOffsets, lockAxis, pickDetent, scrimShare, type Detent } from './sheet';
import { projectMomentum, releaseVelocity, rubberband } from './timeline';
import styles from './mapSheet.module.css';
import { prefersReducedMotion } from '../../../../utils/helpers/dom';

export type SheetPanel = 'layers' | 'models' | 'alerts' | 'archive';

const TABS: Array<{ id: SheetPanel; label: string }> = [
    { id: 'layers', label: 'Layers' },
    { id: 'models', label: 'Models' },
    { id: 'alerts', label: 'Alerts' },
    { id: 'archive', label: 'Archive' },
];
const SAMPLES = 5;

interface MapSheetProps {
    open: boolean;
    panel: SheetPanel;
    onPanelChange: (panel: SheetPanel) => void;
    onClose: () => void;
    /** The gear: closes the sheet and opens the Settings sheet. */
    onOpenSettings: () => void;
    /** The backend is unreachable: the gear carries an exclamation badge. */
    connectionAlert?: boolean;
    /** The active panel's content. */
    children: ReactNode;
}

interface Drag {
    pointer: number | null;
    startX: number;
    startY: number;
    startOffset: number;
    offset: number;
    moved: boolean;
    samples: Array<{ at: number; t: number }>;
}

/** True when anything between `target` and `root` is scrolled away from its top. */
function scrolledAboveTop(target: EventTarget | null, root: HTMLElement): boolean {
    for (let node = target instanceof Element ? target : null; node && node !== root.parentElement; node = node.parentElement) {
        if (node.scrollTop > 0) return true;
        if (node === root) break;
    }
    return false;
}

/**
 * The phone panels: a bottom sheet with half and full detents. At half there is no scrim and the map
 * above stays live; the scrim comes in toward full. The grabber and header drag the sheet 1:1; the body
 * scrolls, and pulling it down from its top moves the sheet. A release settles on the detent nearest
 * where the flick would stop. The sheet enters and leaves along the bottom edge.
 */
export function MapSheet({ open, panel, onPanelChange, onClose, onOpenSettings, connectionAlert = false, children }: MapSheetProps) {
    const sheetRef = useRef<HTMLElement>(null);
    const scrimRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<Drag | null>(null);
    const returnFocusRef = useRef<HTMLElement | null>(null);
    const [detent, setDetent] = useState<Detent>(() => (open ? 'half' : 'closed'));
    const detentRef = useRef<Detent>('closed');
    const placedRef = useRef(false);

    const offsets = useCallback(() => {
        const sheet = sheetRef.current;
        const area = sheet?.parentElement;
        return detentOffsets(sheet?.offsetHeight ?? 0, area?.clientHeight ?? 0, prefersReducedMotion());
    }, []);

    /** Put the sheet at `offset` (px) and draw the scrim for it. */
    const position = useCallback((offset: number, settle: boolean, closing = false) => {
        const sheet = sheetRef.current;
        const scrim = scrimRef.current;
        if (!sheet) return;
        sheet.classList.toggle(styles.settle, settle);
        sheet.classList.toggle(styles.closing, closing);
        sheet.style.transform = `translateY(${offset}px)`;
        if (scrim) {
            const share = scrimShare(offset, offsets());
            scrim.style.opacity = String(share);
            scrim.dataset.on = String(share > 0.5);
        }
    }, [offsets]);

    const settleOn = useCallback((next: Detent) => {
        position(offsets()[next], placedRef.current, next === 'closed');
        placedRef.current = true;
    }, [offsets, position]);

    // The parent opens and closes the sheet; opening lands on half.
    const [seenOpen, setSeenOpen] = useState(open);
    if (seenOpen !== open) {
        setSeenOpen(open);
        setDetent(open ? (detent === 'closed' ? 'half' : detent) : 'closed');
    }

    useLayoutEffect(() => {
        const opening = detentRef.current === 'closed' && detent !== 'closed';
        detentRef.current = detent;
        settleOn(detent);
        const sheet = sheetRef.current;
        if (opening) {
            returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            sheet?.querySelector<HTMLElement>('[aria-selected="true"], [aria-pressed="true"]')?.focus({ preventScroll: true });
        } else if (detent === 'closed' && sheet?.contains(document.activeElement)) {
            returnFocusRef.current?.focus({ preventScroll: true });
        }
    }, [detent, settleOn]);

    useEffect(() => {
        const sheet = sheetRef.current;
        if (!sheet || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => { if (!dragRef.current) position(offsets()[detentRef.current], false); });
        observer.observe(sheet.parentElement ?? sheet);
        return () => observer.disconnect();
    }, [offsets, position]);

    const close = useCallback(() => {
        setDetent('closed');
        onClose();
    }, [onClose]);

    // Escape closes the topmost layer only: an open dialog (the product browser) handles its own.
    useEffect(() => {
        if (detent === 'closed') return;
        const onKey = (event: globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
            close();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [detent, close]);

    // ---- drag: shared by the header (pointer events) and the body pull (touch events) ----

    const begin = (pointer: number | null, x: number, y: number, t: number) => {
        if (dragRef.current) return false;
        dragRef.current = { pointer, startX: x, startY: y, startOffset: 0, offset: 0, moved: false, samples: [{ at: y, t }] };
        return true;
    };

    /** Returns whether the sheet is now following the finger. */
    const move = (x: number, y: number, t: number, onlyDown = false) => {
        const drag = dragRef.current;
        const sheet = sheetRef.current;
        if (!drag || !sheet) return false;
        if (!drag.moved) {
            const axis = lockAxis(x - drag.startX, y - drag.startY);
            if (axis === null) return false;
            if (axis === 'x' || (onlyDown && y < drag.startY)) {
                dragRef.current = null;
                return false;
            }
            drag.moved = true;
            // Catch the sheet where it is, even mid-settle.
            drag.startOffset = new DOMMatrix(getComputedStyle(sheet).transform).m42;
            drag.startY = y;
            sheet.dataset.moving = 'true';
        }
        let offset = drag.startOffset + (y - drag.startY);
        if (offset < 0) offset = -rubberband(-offset, sheet.offsetHeight);
        drag.offset = offset;
        drag.samples.push({ at: y, t });
        if (drag.samples.length > SAMPLES) drag.samples.shift();
        position(offset, false);
        return true;
    };

    const end = (t: number, cancelled: boolean) => {
        const drag = dragRef.current;
        dragRef.current = null;
        const sheet = sheetRef.current;
        if (sheet) delete sheet.dataset.moving;
        if (!drag?.moved) return;
        const all = offsets();
        const next = cancelled ? detentRef.current : pickDetent(drag.offset + projectMomentum(releaseVelocity(drag.samples, t)), all);
        if (next === 'closed') close();
        else if (next === detentRef.current) settleOn(next);
        else setDetent(next);
    };

    const onGrabDown = (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        begin(event.pointerId, event.clientX, event.clientY, event.timeStamp);
    };
    const onGrabMove = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointer !== event.pointerId) return;
        const wasMoving = drag.moved;
        if (move(event.clientX, event.clientY, event.timeStamp) && !wasMoving) event.currentTarget.setPointerCapture(event.pointerId);
    };
    const onGrabEnd = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        if (dragRef.current?.pointer !== event.pointerId) return;
        end(event.timeStamp, cancelled);
    };

    // The body scrolls natively; a pull down from its top hands the gesture to the sheet.
    useEffect(() => {
        const body = bodyRef.current;
        if (!body) return;
        const onStart = (event: TouchEvent) => {
            if (event.touches.length !== 1 || scrolledAboveTop(event.target, body)) return;
            const touch = event.touches[0];
            begin(null, touch.clientX, touch.clientY, event.timeStamp);
        };
        const onMove = (event: TouchEvent) => {
            const drag = dragRef.current;
            if (!drag || drag.pointer !== null) return;
            if (event.touches.length !== 1) { end(event.timeStamp, true); return; }
            const touch = event.touches[0];
            if (move(touch.clientX, touch.clientY, event.timeStamp, true)) event.preventDefault();
        };
        const onEnd = (event: TouchEvent) => {
            if (dragRef.current?.pointer === null) end(event.timeStamp, event.type === 'touchcancel');
        };
        body.addEventListener('touchstart', onStart, { passive: true });
        body.addEventListener('touchmove', onMove, { passive: false });
        body.addEventListener('touchend', onEnd);
        body.addEventListener('touchcancel', onEnd);
        return () => {
            body.removeEventListener('touchstart', onStart);
            body.removeEventListener('touchmove', onMove);
            body.removeEventListener('touchend', onEnd);
            body.removeEventListener('touchcancel', onEnd);
        };
    });

    const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        const index = TABS.findIndex(tab => tab.id === panel);
        const next = TABS[(Math.max(0, index) + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
        event.preventDefault();
        onPanelChange(next.id);
        event.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
    };

    const closed = detent === 'closed';
    return (
        <>
            <div ref={scrimRef} className={styles.scrim} onClick={() => setDetent('half')} aria-hidden="true" />
            <section
                ref={sheetRef}
                className={styles.sheet}
                data-detent={detent}
                role="dialog"
                aria-modal={detent === 'full'}
                aria-label="Map panels"
                inert={closed}
            >
                <div
                    className={styles.grab}
                    onPointerDown={onGrabDown}
                    onPointerMove={onGrabMove}
                    onPointerUp={event => onGrabEnd(event, false)}
                    onPointerCancel={event => onGrabEnd(event, true)}
                >
                    <div className={styles.grabber} aria-hidden="true" />
                    <div className={styles.head}>
                        <div className={styles.tabs} role="tablist" aria-label="Panel" onKeyDown={onTabKey}>
                            {TABS.map(tab => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    data-tab={tab.id}
                                    id={`map-sheet-tab-${tab.id}`}
                                    aria-selected={panel === tab.id}
                                    aria-controls="map-sheet-panel"
                                    tabIndex={panel === tab.id ? 0 : -1}
                                    className={styles.tab}
                                    onClick={() => onPanelChange(tab.id)}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                        <button
                            type="button"
                            className={styles.iconButton}
                            aria-haspopup="dialog"
                            aria-label={connectionAlert ? 'Settings, connection lost' : 'Settings'}
                            onClick={onOpenSettings}
                        >
                            <Settings aria-hidden="true" />
                            {connectionAlert && <span className={styles.alertBadge} aria-hidden="true">!</span>}
                        </button>
                        <button type="button" className={styles.iconButton} aria-label="Close panels" onClick={close}>
                            <X aria-hidden="true" />
                        </button>
                    </div>
                </div>
                <div ref={bodyRef} className={styles.body}>
                    <div
                        id="map-sheet-panel"
                        className={styles.panel}
                        role="tabpanel"
                        aria-labelledby={`map-sheet-tab-${panel}`}
                    >
                        {children}
                    </div>
                </div>
            </section>
        </>
    );
}

interface OptionGroup {
    label: string;
    options: Array<{
        value: string;
        label: string;
        note?: string;
        /** Right-hand state ("Loaded", "Loading 40%"). */
        state?: string;
        loading?: boolean;
        checked: boolean;
        disabled?: boolean;
    }>;
    onSelect: (value: string) => void;
}

interface OptionSheetProps {
    title: string;
    /** Shown above the groups (the warning in force at the user's location). */
    lead?: ReactNode;
    groups: OptionGroup[];
    onClose: () => void;
}

/** A small modal sheet of choices (a station's product and tilt). Tapping outside or Escape closes it. */
export function OptionSheet({ title, lead, groups, onClose }: OptionSheetProps) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        ref.current?.querySelector<HTMLElement>('[aria-checked="true"], button')?.focus({ preventScroll: true });
        const onKey = (event: globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            previous?.focus({ preventScroll: true });
        };
    }, [onClose]);

    return (
        <>
            <div className={styles.catch} onClick={onClose} aria-hidden="true" />
            <div ref={ref} className={styles.options} role="dialog" aria-modal="true" aria-label={title}>
                <div className={styles.grabber} aria-hidden="true" />
                <div className={styles.optionsHead}>
                    <h2 className={styles.optionsTitle}>{title}</h2>
                    <button type="button" className={styles.iconButton} aria-label="Close" onClick={onClose}>
                        <X aria-hidden="true" />
                    </button>
                </div>
                {lead}
                {groups.map(group => (
                    <div key={group.label} role="radiogroup" aria-label={group.label}>
                        <h3 className={styles.group}>{group.label}</h3>
                        {group.options.map(option => (
                            <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={option.checked}
                                disabled={option.disabled}
                                className={styles.option}
                                onClick={() => group.onSelect(option.value)}
                            >
                                <span className={styles.radio} aria-hidden="true" />
                                <span className={styles.optionName}>
                                    {option.label}
                                    {option.note && <span className={styles.optionNote}>{option.note}</span>}
                                </span>
                                {option.state && <span className={styles.optionState} data-loading={option.loading ? 'true' : undefined}>{option.state}</span>}
                            </button>
                        ))}
                    </div>
                ))}
            </div>
        </>
    );
}

/** A row in the option sheet's lead that opens something (the warning at the user's location). */
export function OptionLink({ icon, color, note, children, onClick }: { icon: ReactNode; color?: string; note?: string; children: ReactNode; onClick: () => void }) {
    return (
        <button type="button" className={styles.option} style={color ? ({ '--mm-c': color } as CSSProperties) : undefined} onClick={onClick}>
            {icon}
            <span className={styles.optionName}>
                {children}
                {note && <span className={styles.optionNote}>{note}</span>}
            </span>
        </button>
    );
}
