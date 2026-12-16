/**
 * Which pointers are down. A map-tool drag is in progress while any is, so the tool keys wait rather
 * than switching a tool off under the pointer. A second finger keeps the drag going when the first lifts.
 */
export function createPointerTracker() {
    const ids = new Set<number>();
    return {
        down: (id: number) => { ids.add(id); },
        up: (id: number) => { ids.delete(id); },
        reset: () => { ids.clear(); },
        held: () => ids.size > 0,
    };
}

const tracker = createPointerTracker();

/** Listeners attach once, in the browser only. Blur and a context menu clear the set, since their pointer-up never arrives. */
if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', event => tracker.down(event.pointerId), true);
    window.addEventListener('pointerup', event => tracker.up(event.pointerId), true);
    window.addEventListener('pointercancel', event => tracker.up(event.pointerId), true);
    window.addEventListener('blur', () => tracker.reset());
    window.addEventListener('contextmenu', () => tracker.reset(), true);
}

export const pointerHeld = (): boolean => tracker.held();
