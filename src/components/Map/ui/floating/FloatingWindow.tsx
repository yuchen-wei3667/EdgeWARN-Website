'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { clampPosition, clampRect, type FloatMetrics, type Rect } from './floatingGeometry';
import styles from './FloatingWindow.module.css';
import { rootFontSizePx } from '../../../../utils/helpers/dom';

interface FloatingWindowProps {
    label: string;
    title: string;
    subtitle?: ReactNode;
    icon: ReactNode;
    /** Controls in the title bar before the close button (they never start a drag). */
    actions?: ReactNode;
    fitContent?: boolean;
    rect: Rect;
    metrics: FloatMetrics;
    /** Stacking position within the layer; higher is nearer the front. */
    order: number;
    isFront: boolean;
    onClose: () => void;
    onFront: () => void;
    onMove: (x: number, y: number) => void;
    onResize: (w: number, h: number) => void;
    children: ReactNode;
}

/**
 * A panel that floats over the map. Drag it by the title bar (the bar's buttons don't start a drag) and
 * resize it from the bottom-right corner. Placement goes in as CSS custom properties, set on the
 * element directly so a drag never re-renders the panel's contents.
 */
export function FloatingWindow({ label, title, subtitle, icon, actions, fitContent = false, rect, metrics, order, isFront, onClose, onFront, onMove, onResize, children }: FloatingWindowProps) {
    const ref = useRef<HTMLElement | null>(null);
    const drag = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number; rem: number; x: number; y: number } | null>(null);
    const resizeDrag = useRef<{ pointerId: number; startX: number; startY: number; originW: number; originH: number; rem: number; w: number; h: number } | null>(null);
    const resizeRef = useRef({ rect, onResize });
    const resizeHintId = useId();

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        element.style.setProperty('--ew-float-x', `${rect.x}rem`);
        element.style.setProperty('--ew-float-y', `${rect.y}rem`);
        element.style.setProperty('--ew-float-w', `${rect.w}rem`);
        element.style.setProperty('--ew-float-h', `${rect.h}rem`);
    }, [rect.x, rect.y, rect.w, rect.h]);

    useLayoutEffect(() => {
        ref.current?.style.setProperty('--ew-float-z-order', String(order));
    }, [order]);

    const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || (event.target as HTMLElement).closest('button, select, input, label')) return;
        const element = ref.current;
        if (!element) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: rect.x, originY: rect.y, rem: rootFontSizePx(), x: rect.x, y: rect.y };
        element.dataset.dragging = 'true';
    };

    const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        const element = ref.current;
        if (!current || !element || current.pointerId !== event.pointerId) return;
        const widthRem = element.offsetWidth / current.rem;
        const next = clampPosition(
            current.originX + (event.clientX - current.startX) / current.rem,
            current.originY + (event.clientY - current.startY) / current.rem,
            widthRem,
            metrics,
        );
        current.x = next.x;
        current.y = next.y;
        element.style.setProperty('--ew-float-x', `${next.x}rem`);
        element.style.setProperty('--ew-float-y', `${next.y}rem`);
    };

    const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        drag.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        delete ref.current?.dataset.dragging;
        onMove(current.x, current.y);
    };

    useEffect(() => {
        resizeRef.current = { rect, onResize };
    });

    const applyResize = (w: number, h: number) => {
        const next = clampRect({ ...resizeRef.current.rect, w, h }, metrics);
        resizeRef.current.onResize(next.w, next.h);
    };

    const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        resizeDrag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originW: rect.w,
            originH: rect.h,
            rem: rootFontSizePx(),
            w: rect.w,
            h: rect.h,
        };
    };

    const moveResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const current = resizeDrag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        event.stopPropagation();
        current.w = current.originW + (event.clientX - current.startX) / current.rem;
        current.h = current.originH + (event.clientY - current.startY) / current.rem;
        applyResize(current.w, current.h);
    };

    const endResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const current = resizeDrag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        event.stopPropagation();
        resizeDrag.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        applyResize(current.w, current.h);
    };

    const resizeByKeyboard = (event: React.KeyboardEvent<HTMLButtonElement>) => {
        const deltas: Record<string, [number, number]> = {
            ArrowRight: [metrics.resizeStep, 0],
            ArrowLeft: [-metrics.resizeStep, 0],
            ArrowDown: [0, metrics.resizeStep],
            ArrowUp: [0, -metrics.resizeStep],
        };
        const delta = deltas[event.key];
        if (!delta) return;
        event.preventDefault();
        event.stopPropagation();
        applyResize(rect.w + delta[0], rect.h + delta[1]);
    };

    const raise = useCallback(() => {
        if (!isFront) onFront();
    }, [isFront, onFront]);

    return (
        <section ref={ref} className={styles.window} aria-label={label} data-floating-window="" data-fit-content={fitContent || undefined} data-front={isFront} onPointerDownCapture={raise} onFocusCapture={raise}>
            <div className={styles.bar} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
                <h2 className={styles.title}>
                    {icon}
                    <span className={styles.titleText}>{title}</span>
                    {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
                    {isFront && <kbd className={styles.escapeHint} aria-hidden="true">Esc</kbd>}
                </h2>
                {actions && <div className={styles.actions}>{actions}</div>}
                <button type="button" className={styles.close} onClick={onClose} aria-label={`Close ${label}`}>
                    <X size={16} aria-hidden="true" />
                </button>
            </div>
            <div className={styles.body}>{children}</div>
            <button
                type="button"
                className={styles.resizeHandle}
                aria-label={`Resize ${label}`}
                aria-describedby={resizeHintId}
                onPointerDown={startResize}
                onPointerMove={moveResize}
                onPointerUp={endResize}
                onPointerCancel={endResize}
                onKeyDown={resizeByKeyboard}
            >
                <span className={styles.grip} aria-hidden="true" />
            </button>
            <span id={resizeHintId} className={styles.resizeHint}>Use arrow keys to resize</span>
        </section>
    );
}
