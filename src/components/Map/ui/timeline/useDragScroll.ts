'use client';

import { useEffect, useRef, type PointerEvent, type WheelEvent } from 'react';

/** Pointer travel before a mouse press becomes a drag-scroll instead of a click. */
const DRAG_THRESHOLD = 4;

/**
 * Drag-to-scroll and wheel-to-scroll for a timeline's scroller. Only a mouse drags (touch scrolls natively),
 * and `moved()` tells a cell's click handler that the press was a drag, so it does not also select the cell.
 * `onGrab` runs the moment a person takes hold (press, touch or wheel), so a scroll the bar is running itself
 * can hand over at once instead of being finished first.
 */
export function useDragScroll(options: { onGrab?: () => void } = {}) {
    const dragRef = useRef<{ x: number; left: number; moved: boolean } | null>(null);
    const grabRef = useRef(options.onGrab);
    useEffect(() => { grabRef.current = options.onGrab; });

    const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
        grabRef.current?.();
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        dragRef.current = { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false };
    };
    const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        const delta = event.clientX - drag.x;
        if (!drag.moved && Math.abs(delta) < DRAG_THRESHOLD) return;
        if (!drag.moved) event.currentTarget.setPointerCapture(event.pointerId);
        drag.moved = true;
        event.currentTarget.scrollLeft = drag.left - delta;
    };
    const endDrag = () => {
        // Leave `moved` set until the click that follows the release has been swallowed.
        setTimeout(() => { dragRef.current = null; }, 0);
    };
    const onWheel = (event: WheelEvent<HTMLDivElement>) => {
        grabRef.current?.();
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
    };

    return {
        moved: () => dragRef.current?.moved ?? false,
        handlers: { onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onWheel },
    };
}
