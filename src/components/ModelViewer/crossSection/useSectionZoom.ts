'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { prefersReducedMotion } from '@/utils/helpers/dom';
import { plotArea } from './sectionDraw';
import { between, FULL_WINDOW, isFull, panBy, wheelFactor, zoneAt, zoomAbout, type ZoomWindow } from './sectionZoom';

/** One press of a button or key, and one double-click, zooms this much. */
const STEP = 2;
const STEP_MS = 180;
const RESET_MS = 240;
/** Arrow keys move the view this much of itself (Shift: four times). */
const KEY_PAN = 0.1;
/** A press moves this far before it drags, CSS px, so a click or a tap stays one. */
const DRAG_START = { mouse: 4, touch: 10 };

type Zone = ReturnType<typeof zoneAt>;
interface Point { x: number; y: number }
/** Where the fingers and the view were when the current set of fingers came down. */
interface Gesture { from: ZoomWindow; middle: Point; spread: number; isDragging: boolean }

interface Args {
    canvasRef: RefObject<HTMLCanvasElement | null>;
    size: { width: number; height: number } | null;
    /** False while there is nothing to zoom. */
    enabled: boolean;
    /** The first time a zoom or a move is made. */
    onUsed: () => void;
}

/**
 * The cross section's zoom, held as it is on the map: scroll or pinch about the pointer, drag to move, double-click to
 * step in; over an axis's labels, scroll zooms that axis alone. The view follows a gesture exactly and stops at the
 * section's edges. Buttons and double-clicks glide there and can be pressed again or grabbed on the way; keys, which
 * repeat, and reduced motion go at once.
 */
export function useSectionZoom({ canvasRef, size, enabled, onUsed }: Args) {
    const [view, setView] = useState<ZoomWindow>(FULL_WINDOW);
    const [isDragging, setDragging] = useState(false);
    const [zone, setZone] = useState<Zone>(null);
    const viewRef = useRef(view), targetRef = useRef(view), frameRef = useRef(0);
    const fingers = useRef(new Map<number, Point>()), gesture = useRef<Gesture | null>(null);

    const show = useCallback((next: ZoomWindow) => { viewRef.current = next; setView(next); }, []);
    /** Stops a glide where it is and shows `next`. */
    const jump = useCallback((next: ZoomWindow) => {
        cancelAnimationFrame(frameRef.current);
        targetRef.current = next;
        show(next);
    }, [show]);
    const glide = useCallback((next: ZoomWindow, ms: number) => {
        if (prefersReducedMotion()) { jump(next); return; }
        cancelAnimationFrame(frameRef.current);
        targetRef.current = next;
        const from = viewRef.current, start = performance.now();
        const step = (now: number) => {
            const t = Math.min(1, Math.max(0, now - start) / ms);
            show(between(from, next, 1 - (1 - t) ** 3));
            if (t < 1) frameRef.current = requestAnimationFrame(step);
        };
        frameRef.current = requestAnimationFrame(step);
    }, [jump, show]);
    useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

    /** A step in or out about the middle of the view's lower edge: about its centre, the ground would leave first. */
    const stepped = (factor: number) => zoomAbout(targetRef.current, factor, factor, 0.5, 0);
    const zoomIn = () => { onUsed(); glide(stepped(STEP), STEP_MS); };
    const zoomOut = () => { onUsed(); glide(stepped(1 / STEP), STEP_MS); };
    const reset = () => glide(FULL_WINDOW, RESET_MS);
    const clear = useCallback(() => jump(FULL_WINDOW), [jump]);

    const area = size && plotArea(size.width, size.height);
    /** A point of the canvas as fractions of the plot from its bottom left. */
    const fractions = (at: Point) => ({ ax: (at.x - area!.x0) / (area!.x1 - area!.x0), ay: (area!.y1 - at.y) / (area!.y1 - area!.y0) });
    const pointOf = (event: { clientX: number; clientY: number }): Point => {
        const box = canvasRef.current!.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    };

    // React's wheel listener is passive, and the page must not scroll or zoom while the plot does.
    const onWheel = (event: WheelEvent) => {
        if (!enabled || !area) return;
        const at = pointOf(event), over = zoneAt(at.x, at.y, area);
        if (!over) return;
        event.preventDefault();
        const factor = wheelFactor(event, area.y1 - area.y0), { ax, ay } = fractions(at);
        onUsed();
        jump(zoomAbout(viewRef.current, over === 'pressure' ? 1 : factor, over === 'distance' ? 1 : factor, ax, ay));
    };
    const onWheelRef = useRef(onWheel);
    useEffect(() => { onWheelRef.current = onWheel; });
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const listen = (event: WheelEvent) => onWheelRef.current(event);
        canvas.addEventListener('wheel', listen, { passive: false });
        return () => canvas.removeEventListener('wheel', listen);
    }, [canvasRef]);

    /** Starts the gesture over from here with the fingers now down, so lifting or adding one never jumps the view. */
    const rebase = (isDraggingAlready: boolean) => {
        const points = [...fingers.current.values()];
        if (!points.length) { gesture.current = null; setDragging(false); return; }
        const [a, b = a] = points;
        gesture.current = { from: viewRef.current, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.hypot(a.x - b.x, a.y - b.y), isDragging: isDraggingAlready };
    };
    const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
        const at = pointOf(event);
        if (!enabled || !area || event.button !== 0 || zoneAt(at.x, at.y, area) !== 'plot') return;
        event.currentTarget.setPointerCapture(event.pointerId);
        jump(viewRef.current);
        fingers.current.set(event.pointerId, at);
        rebase(fingers.current.size > 1);
    };
    const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (!area) return;
        const at = pointOf(event);
        setZone(enabled ? zoneAt(at.x, at.y, area) : null);
        const held = gesture.current;
        if (!held || !fingers.current.has(event.pointerId)) return;
        fingers.current.set(event.pointerId, at);
        const [a, b = a] = [...fingers.current.values()];
        const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const threshold = event.pointerType === 'mouse' ? DRAG_START.mouse : DRAG_START.touch;
        if (!held.isDragging && Math.hypot(middle.x - held.middle.x, middle.y - held.middle.y) < threshold) return;
        const factor = held.spread > 0 ? Math.hypot(a.x - b.x, a.y - b.y) / held.spread : 1;
        const start = fractions(held.middle), now = fractions(middle);
        const next = panBy(zoomAbout(held.from, factor, factor, start.ax, start.ay), start.ax - now.ax, start.ay - now.ay);
        held.isDragging = true;
        if (isFull(held.from) && isFull(next)) return;
        setDragging(true);
        onUsed();
        jump(next);
    };
    const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (!fingers.current.delete(event.pointerId)) return;
        rebase(true);
    };
    const onDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
        const at = pointOf(event);
        if (!enabled || !area || zoneAt(at.x, at.y, area) !== 'plot') return;
        const { ax, ay } = fractions(at);
        onUsed();
        glide(zoomAbout(targetRef.current, STEP, STEP, ax, ay), STEP_MS);
    };
    /** Keys go to the page's own shortcuts (arrows step the hours) whenever they would do nothing here. */
    const onKeyDown = (event: React.KeyboardEvent) => {
        if (!enabled || event.ctrlKey || event.metaKey || event.altKey) return;
        const pan = KEY_PAN * (event.shiftKey ? 4 : 1), from = targetRef.current;
        const next = event.key === '+' || event.key === '=' ? stepped(STEP) : event.key === '-' || event.key === '_' ? stepped(1 / STEP)
            : event.key === '0' ? FULL_WINDOW : isFull(from) ? null
                : event.key === 'ArrowLeft' ? panBy(from, -pan, 0) : event.key === 'ArrowRight' ? panBy(from, pan, 0)
                    : event.key === 'ArrowUp' ? panBy(from, 0, pan) : event.key === 'ArrowDown' ? panBy(from, 0, -pan) : null;
        if (!next) return;
        event.preventDefault();
        onUsed();
        jump(next);
    };

    return {
        view, isDragging, zone, zoomIn, zoomOut, reset, clear, onKeyDown,
        canvasHandlers: { onPointerDown, onPointerUp, onPointerCancel: onPointerUp, onDoubleClick },
        onPointerMove, onPointerLeave: () => setZone(null),
    };
}
