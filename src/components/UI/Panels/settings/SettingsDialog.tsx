'use client';

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { X } from 'lucide-react';
import { setModalOpen } from '@/components/Map/keyboard/modalState';
import { prefersReducedMotion } from '@/utils/helpers/dom';
import type { SettingsCatalog } from './settingsCatalog';
import type { PageEnv } from './SettingsRows';
import { project, rubber, spring, type SpringHandle } from './springs';
import { useSettingsPanes } from './useSettingsPanes';
import styles from './settings.module.css';

interface SettingsDialogProps<E extends PageEnv> {
    open: boolean;
    onClose: () => void;
    /** Phones: a sheet from the bottom with touch-sized rows; desktop: a modal over the dimmed map. */
    phone: boolean;
    /** The page's sections and rows. */
    catalog: SettingsCatalog<E>;
    env: E;
}

/** The phone sheet. */
const SHEET_RESPONSE = 0.38;
const MODAL_IN: Keyframe[] = [
    { opacity: 0, transform: 'scale(0.96) translateY(0.5rem)', filter: 'blur(0.375rem)' },
    { opacity: 1, transform: 'none', filter: 'blur(0)' },
];
const MODAL_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

export function SettingsDialog<E extends PageEnv>({ open, onClose, phone, catalog, env }: SettingsDialogProps<E>) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const windowRef = useRef<HTMLDivElement>(null);
    const [mounted, setMounted] = useState(open);
    const tourQueued = useRef(false);

    // The window stays mounted through its exit, then unmounts.
    if (open && !mounted) setMounted(true);

    /* ─── open and close: materialize on desktop, a sheet on phones ─── */
    const sheetY = useRef(0);
    const sheetSpring = useRef<SpringHandle | null>(null);
    const modalAnimation = useRef<Animation | null>(null);
    const closing = useRef(false);
    /** The scrim fades with this; set on the element so the exit can start it before the parent hears of it. */
    const setShown = (on: boolean) => { if (dialogRef.current) dialogRef.current.dataset.open = String(on); };

    const placeSheet = (y: number) => {
        sheetY.current = y;
        if (windowRef.current) windowRef.current.style.transform = y ? `translateY(${y}px)` : '';
    };
    const runSheet = (to: number, v0: number, done?: () => void) => {
        if (sheetSpring.current) cancelAnimationFrame(sheetSpring.current.raf);
        const height = windowRef.current?.offsetHeight || 1;
        sheetSpring.current = spring(sheetY.current / height, to / height, v0 / height, SHEET_RESPONSE, (v) => placeSheet(v * height), done, 0.0005);
    };

    const finishClose = () => {
        closing.current = false;
        modalAnimation.current?.cancel();
        dialogRef.current?.close();
        setMounted(false);
        panes.reset();
        setModalOpen(false);
        if (tourQueued.current) {
            tourQueued.current = false;
            env.onReplayTour?.();
        }
    };

    /** The exit: the sheet falls along the bottom edge carrying the finger's velocity, the modal dissolves the way it came. */
    const runExit = (v0: number, after: () => void) => {
        closing.current = true;
        setShown(false);
        const win = windowRef.current;
        if (!win || prefersReducedMotion()) { after(); return; }
        if (phone) {
            const height = win.offsetHeight || 1;
            if (sheetSpring.current) cancelAnimationFrame(sheetSpring.current.raf);
            sheetSpring.current = spring(sheetY.current / height, 1.05, v0 / height, SHEET_RESPONSE, (v) => placeSheet(v * height), after, 0.0005);
            return;
        }
        modalAnimation.current?.cancel();
        const exit = win.animate([...MODAL_IN].reverse(), { duration: 200, easing: MODAL_EASE, fill: 'forwards' });
        modalAnimation.current = exit;
        exit.onfinish = after;
    };

    const requestClose = (v0 = 0) => {
        if (closing.current) return;
        runExit(v0, () => { finishClose(); onClose(); });
    };

    const panes = useSettingsPanes({ catalog, env, phone, live: mounted, queueTour: () => { tourQueued.current = true; }, onEscape: () => requestClose() });

    // The parent's `open` drives the dialog; closing from outside (the rail button) runs the same exit.
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        const win = windowRef.current;
        if (!mounted || !dialog || !win) return;
        if (open && !dialog.open) {
            dialog.showModal();
            setModalOpen(true);
            // The scrim's transition needs a frame at 0 first.
            requestAnimationFrame(() => setShown(true));
            if (!prefersReducedMotion()) {
                if (phone) {
                    placeSheet(win.offsetHeight * 1.05);
                    runSheet(0, 0);
                } else {
                    modalAnimation.current?.cancel();
                    modalAnimation.current = win.animate(MODAL_IN, { duration: 280, easing: MODAL_EASE });
                }
            }
            dialog.querySelector<HTMLElement>('[data-close]')?.focus({ preventScroll: true });
        } else if (!open && dialog.open && !closing.current) {
            runExit(0, finishClose);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens or closes on `open` only; a phone rotation mid-dialog must not replay the entrance.
    }, [open, mounted]);
    useEffect(() => () => setModalOpen(false), []);

    /* ─── phone sheet: drag the grabber or the title bar down to close ─── */
    const drag = useRef<{ y0: number; start: number; samples: Array<[number, number]>; id: number } | null>(null);
    const onSheetDown = (event: ReactPointerEvent<HTMLElement>) => {
        if (!phone || (event.target as Element).closest('button')) return;
        if (sheetSpring.current) cancelAnimationFrame(sheetSpring.current.raf);
        drag.current = { y0: event.clientY, start: sheetY.current, samples: [[event.clientY, event.timeStamp]], id: event.pointerId };
        event.currentTarget.setPointerCapture(event.pointerId);
    };
    const onSheetMove = (event: ReactPointerEvent<HTMLElement>) => {
        const g = drag.current;
        if (!g || event.pointerId !== g.id) return;
        g.samples.push([event.clientY, event.timeStamp]);
        if (g.samples.length > 5) g.samples.shift();
        let y = g.start + event.clientY - g.y0;
        if (y < 0) y = -rubber(-y, windowRef.current?.offsetHeight ?? 1);
        placeSheet(y);
    };
    const onSheetUp = () => {
        const g = drag.current;
        drag.current = null;
        if (!g) return;
        const [a, b] = [g.samples[0], g.samples[g.samples.length - 1]];
        const velocity = ((b[0] - a[0]) / Math.max(1, b[1] - a[1])) * 1000;
        if (sheetY.current + project(velocity) > (windowRef.current?.offsetHeight ?? 0) * 0.35) requestClose(velocity);
        else runSheet(0, velocity);
    };

    if (!mounted) return null;

    return (
        <dialog
            ref={dialogRef}
            className={styles.root}
            data-phone={phone}
            aria-label="Settings"
            onKeyDown={panes.onKeyDown}
            onCancel={(event) => { event.preventDefault(); requestClose(); }}
        >
            <div className={styles.scrim} onClick={() => requestClose()} aria-hidden="true" />
            <div ref={windowRef} className={styles.window}>
                {phone && <div className={styles.grabber} onPointerDown={onSheetDown} onPointerMove={onSheetMove} onPointerUp={onSheetUp} onPointerCancel={onSheetUp} aria-hidden="true" />}
                <div className={styles.bar} onPointerDown={onSheetDown} onPointerMove={onSheetMove} onPointerUp={onSheetUp} onPointerCancel={onSheetUp}>
                    <h2 className={styles.title}>Settings</h2>
                    <button type="button" className={styles.iconButton} data-close aria-label="Close settings" onClick={() => requestClose()}><X aria-hidden="true" /></button>
                </div>
                {panes.body}
            </div>
        </dialog>
    );
}
